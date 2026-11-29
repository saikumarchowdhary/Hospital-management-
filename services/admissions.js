import { AppError } from '../middleware/errors.js';
import { validateAndRecordTransition } from './workflow.js';

export function createAdmissionTx(db, broker, { patientId, departmentId, doctorId, admissionType = 'Elective', reason, actor }) {
  return db.transaction(() => {
    const active = db.get(
      `SELECT id FROM admissions WHERE patient_id = ? AND status IN ('Requested','Approved','Admitted','Active Care','Discharge Pending')`,
      [patientId]
    );
    if (active) {
      throw new AppError(409, 'Patient already has an open admission.');
    }
    const ref = `ADM-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
    const info = db.run(
      `INSERT INTO admissions (admission_ref, patient_id, department_id, doctor_id, case_manager_id, admission_type, reason, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Requested', ?)`,
      [ref, patientId, departmentId, doctorId, actor.role === 'case_manager' ? actor.id : null, admissionType, reason, actor.id]
    );
    db.run(
      `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
       VALUES ('admission', ?, NULL, 'Requested', ?, ?)`,
      [info.lastInsertRowid, actor.id, reason]
    );
    if (broker) {
      broker.publish('admission:created', {
        admissionId: info.lastInsertRowid,
        ref,
        title: 'New Admission Request',
        message: `Admission ${ref} requested.`
      }, { roles: ['case_manager', 'doctor', 'nurse', 'admin'] });
    }
    return db.get('SELECT * FROM admissions WHERE id = ?', [info.lastInsertRowid]);
  })();
}

export function allocateBedTx(db, broker, { admissionId, bedId, actor }) {
  return db.transaction(() => {
    const adm = db.get('SELECT * FROM admissions WHERE id = ?', [admissionId]);
    if (!adm) throw new AppError(404, 'Admission not found.');
    if (['Discharged', 'Cancelled'].includes(adm.status)) {
      throw new AppError(409, 'Cannot allocate a bed to a closed admission.');
    }

    const bed = db.get('SELECT * FROM beds WHERE id = ?', [bedId]);
    if (!bed) throw new AppError(404, 'Bed not found.');
    if (bed.status !== 'Available') {
      throw new AppError(409, `Bed ${bed.bed_code} is currently ${bed.status} and cannot be allocated.`);
    }

    const activeAlloc = db.get('SELECT id FROM bed_allocations WHERE bed_id = ? AND status = ?', [bedId, 'Active']);
    if (activeAlloc) {
      throw new AppError(409, `Bed ${bed.bed_code} already has an active allocation.`);
    }

    if (adm.bed_id) {
      const prevAllocated = db.get('SELECT status FROM beds WHERE id = ?', [adm.bed_id]);
      db.run('UPDATE bed_allocations SET status = ?, released_at = datetime(\'now\') WHERE admission_id = ? AND status = ?', ['Released', adm.id, 'Active']);
      db.run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', ['Cleaning', adm.bed_id]);
      db.run(
        `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
         VALUES ('bed', ?, ?, 'Cleaning', ?, ?)`,
        [adm.bed_id, prevAllocated?.status || 'Occupied', actor.id, `Released on bed reallocation (${adm.admission_ref})`]
      );
    }

    db.run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', ['Occupied', bedId]);
    db.run(
      `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
       VALUES ('bed', ?, ?, 'Occupied', ?, ?)`,
      [bedId, bed.status, actor.id, `Allocated for admission ${adm.admission_ref}`]
    );
    db.run('INSERT INTO bed_allocations (admission_id, bed_id, allocated_by, status) VALUES (?, ?, ?, ?)', [adm.id, bedId, actor.id, 'Active']);

    const nextStatus = adm.status === 'Requested' || adm.status === 'Approved' ? 'Admitted' : adm.status;
    db.run(
      `UPDATE admissions SET bed_id = ?, status = ?, admitted_at = COALESCE(admitted_at, datetime('now')), updated_at = datetime('now') WHERE id = ?`,
      [bedId, nextStatus, adm.id]
    );

    if (nextStatus !== adm.status) {
      validateAndRecordTransition(db, broker, {
        entityType: 'admission',
        entityId: adm.id,
        fromStatus: adm.status,
        toStatus: nextStatus,
        actor,
        notes: `Allocated bed ${bed.bed_code}`
      });
    }

    if (broker) {
      broker.publish('bed:allocated', {
        admissionId: adm.id,
        bedId,
        bedCode: bed.bed_code,
        batched: true,
        link: '/#/beds',
      }, { roles: ['nurse', 'case_manager', 'doctor', 'housekeeping', 'admin'] });
      if (broker.bedBatcher) {
        const meta = db.get('SELECT r.room_number, r.ward_id, w.name as ward_name FROM beds b JOIN rooms r ON r.id = b.room_id JOIN wards w ON w.id = r.ward_id WHERE b.id = ?', [bedId]);
        broker.bedBatcher.enqueue({
          bedId,
          bedCode: bed.bed_code,
          wardId: meta?.ward_id,
          wardName: meta?.ward_name || '',
          roomNumber: meta?.room_number || '',
          previousStatus: bed.status,
          status: 'Occupied',
          actorName: actor?.full_name || null,
        });
      }
    }

    return db.get('SELECT * FROM admissions WHERE id = ?', [adm.id]);
  })();
}

export function dischargePatientTx(db, broker, { admissionId, summary, followUpInstructions = '', checklist = {}, actor }) {
  return db.transaction(() => {
    const adm = db.get(
      `SELECT a.*, p.user_id as patient_user_id FROM admissions a
       JOIN patient_profiles p ON p.id = a.patient_id WHERE a.id = ?`,
      [admissionId]
    );
    if (!adm) throw new AppError(404, 'Admission not found.');
    if (!['Admitted', 'Active Care', 'Discharge Pending'].includes(adm.status)) {
      throw new AppError(409, `Cannot discharge admission from status ${adm.status}.`);
    }

    db.run(
      `UPDATE admissions SET status = 'Discharged', discharged_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      [adm.id]
    );
    db.run(
      `INSERT INTO discharge_records (admission_id, patient_id, summary, follow_up_instructions, checklist_json, discharged_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [adm.id, adm.patient_id, summary, followUpInstructions, JSON.stringify(checklist), actor.id]
    );
    db.run(
      `INSERT INTO medical_records (patient_id, record_type, title, source_module, reference_id, summary, status, is_released, created_by)
       VALUES (?, 'Discharge Summary', ?, 'Admissions', ?, ?, 'Released', 1, ?)`,
      [adm.patient_id, `Discharge Summary (${adm.admission_ref})`, adm.id, summary, actor.id]
    );

    let housekeepingTask = null;
    if (adm.bed_id) {
      db.run('UPDATE bed_allocations SET status = ?, released_at = datetime(\'now\') WHERE admission_id = ? AND status = ?', ['Released', adm.id, 'Active']);
      const prevBed = db.get('SELECT status FROM beds WHERE id = ?', [adm.bed_id]);
      db.run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', ['Cleaning', adm.bed_id]);
      db.run(
        `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
         VALUES ('bed', ?, ?, 'Cleaning', ?, ?)`,
        [adm.bed_id, prevBed?.status || 'Occupied', actor.id, `Discharged ${adm.admission_ref}; housekeeping queued`]
      );
      const bedInfo = db.get('SELECT b.id, b.bed_code, b.room_id, r.room_number, r.ward_id, w.name as ward_name FROM beds b JOIN rooms r ON r.id = b.room_id JOIN wards w ON w.id = r.ward_id WHERE b.id = ?', [adm.bed_id]);
      const tRef = `HSK-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
      const hInfo = db.run(
        `INSERT INTO housekeeping_tasks (task_ref, ward_id, room_id, bed_id, priority, status, notes, created_by)
         VALUES (?, ?, ?, ?, 'High', 'Assigned', ?, ?)`,
        [tRef, bedInfo.ward_id, bedInfo.room_id, bedInfo.id, `Post-discharge sanitization for ${adm.admission_ref}`, actor.id]
      );
      housekeepingTask = db.get('SELECT * FROM housekeeping_tasks WHERE id = ?', [hInfo.lastInsertRowid]);
      if (broker?.bedBatcher && bedInfo) {
        broker.bedBatcher.enqueue({
          bedId: bedInfo.id,
          bedCode: bedInfo.bed_code,
          wardId: bedInfo.ward_id,
          wardName: bedInfo.ward_name,
          roomNumber: bedInfo.room_number,
          previousStatus: prevBed?.status || 'Occupied',
          status: 'Cleaning',
          actorName: actor?.full_name || null,
        });
      }
    }

    validateAndRecordTransition(db, broker, {
      entityType: 'admission',
      entityId: adm.id,
      fromStatus: adm.status,
      toStatus: 'Discharged',
      actor,
      notes: 'Patient discharged & housekeeping scheduled',
      notify: {
        userId: adm.patient_user_id,
        roles: ['nurse', 'case_manager', 'housekeeping', 'accountant'],
        title: 'Patient Discharged',
        message: `${adm.admission_ref} discharged. Bed queued for cleaning & inspection.`,
        eventType: 'admission:discharged'
      }
    });

    return { admission: db.get('SELECT * FROM admissions WHERE id = ?', [adm.id]), housekeepingTask };
  })();
}

export function transferBedTx(db, broker, { fromBedId, toBedId, reason, patientId = null, releaseStatus = 'Cleaning', actor }) {
  return db.transaction(() => {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw new AppError(400, 'Transfer reason is required for clinical compliance.');
    }
    if (!fromBedId || !toBedId) {
      throw new AppError(400, 'Both origin bed and destination bed are required.');
    }
    if (Number(fromBedId) === Number(toBedId)) {
      throw new AppError(400, 'Origin bed and destination bed cannot be the same.');
    }
    const allowedRelease = ['Cleaning', 'Available'].includes(releaseStatus) ? releaseStatus : 'Cleaning';

    const fromBed = db.get('SELECT * FROM beds WHERE id = ?', [Number(fromBedId)]);
    if (!fromBed) throw new AppError(404, 'Origin bed not found.');

    const toBed = db.get('SELECT * FROM beds WHERE id = ?', [Number(toBedId)]);
    if (!toBed) throw new AppError(404, 'Destination bed not found.');

    if (toBed.status !== 'Available') {
      throw new AppError(409, `Destination bed ${toBed.bed_code} is ${toBed.status} and cannot accept transfers.`);
    }
    const existingTargetAlloc = db.get('SELECT id FROM bed_allocations WHERE bed_id = ? AND status = ?', [toBed.id, 'Active']);
    if (existingTargetAlloc) {
      throw new AppError(409, `Destination bed ${toBed.bed_code} already has an active allocation.`);
    }

    const activeOriginAlloc = db.get(
      `SELECT ba.*, a.id as adm_id, a.admission_ref, a.patient_id, a.status as adm_status,
              p.user_id as patient_user_id, u.full_name as patient_name
       FROM bed_allocations ba
       JOIN admissions a ON a.id = ba.admission_id
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN users u ON u.id = p.user_id
       WHERE ba.bed_id = ? AND ba.status = 'Active'`,
      [fromBed.id]
    );
    if (!activeOriginAlloc) {
      throw new AppError(409, `Origin bed ${fromBed.bed_code} has no active patient admission to transfer.`);
    }
    if (patientId && Number(patientId) !== activeOriginAlloc.patient_id) {
      throw new AppError(409, `Origin bed ${fromBed.bed_code} is assigned to a different patient.`);
    }

    // Optimistic atomic lock on destination bed inside transaction
    const lockRes = db.run(
      `UPDATE beds SET status = 'Occupied', updated_at = datetime('now') WHERE id = ? AND status = 'Available'`,
      [toBed.id]
    );
    if (lockRes.changes !== 1) {
      throw new AppError(409, `Concurrent conflict: Bed ${toBed.bed_code} is no longer available.`);
    }

    db.run(
      `UPDATE bed_allocations SET status = 'Released', released_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      [activeOriginAlloc.id]
    );
    db.run(
      `UPDATE beds SET status = ?, updated_at = datetime('now') WHERE id = ?`,
      [allowedRelease, fromBed.id]
    );
    db.run(
      `INSERT INTO bed_allocations (admission_id, bed_id, allocated_by, status) VALUES (?, ?, ?, 'Active')`,
      [activeOriginAlloc.adm_id, toBed.id, actor.id]
    );
    db.run(
      `UPDATE admissions SET bed_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [toBed.id, activeOriginAlloc.adm_id]
    );

    const transferRef = `TRF-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
    const trfInfo = db.run(
      `INSERT INTO bed_transfers (transfer_ref, admission_id, patient_id, from_bed_id, to_bed_id, reason, transferred_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [transferRef, activeOriginAlloc.adm_id, activeOriginAlloc.patient_id, fromBed.id, toBed.id, cleanReason, actor.id]
    );

    db.run(
      `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
       VALUES ('admission', ?, ?, ?, ?, ?)`,
      [activeOriginAlloc.adm_id, activeOriginAlloc.adm_status, activeOriginAlloc.adm_status, actor.id, `Bed transfer ${fromBed.bed_code} -> ${toBed.bed_code}: ${cleanReason}`]
    );
    db.run(
      `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
       VALUES ('bed', ?, ?, ?, ?, ?)`,
      [fromBed.id, fromBed.status, allowedRelease, actor.id, `Transfer out to ${toBed.bed_code} (${transferRef}): ${cleanReason}`]
    );
    db.run(
      `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
       VALUES ('bed', ?, ?, 'Occupied', ?, ?)`,
      [toBed.id, toBed.status, actor.id, `Transfer in from ${fromBed.bed_code} (${transferRef}): ${activeOriginAlloc.patient_name}`]
    );

    const beforeState = { bed_id: fromBed.id, bed_code: fromBed.bed_code, status: fromBed.status, patient: activeOriginAlloc.patient_name };
    const afterState = { bed_id: toBed.id, bed_code: toBed.bed_code, status: 'Occupied', origin_status: allowedRelease, patient: activeOriginAlloc.patient_name, reason: cleanReason };

    db.run(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details)
       VALUES (?, ?, 'bed.transferred', 'bed_transfer', ?, ?)`,
      [actor.id, actor.role, String(trfInfo.lastInsertRowid), JSON.stringify({ transferRef, before: beforeState, after: afterState })]
    );

    if (broker) {
      broker.publish('bed:transferred', {
        transferId: trfInfo.lastInsertRowid,
        transferRef,
        admissionId: activeOriginAlloc.adm_id,
        patientName: activeOriginAlloc.patient_name,
        fromBedId: fromBed.id,
        fromBedCode: fromBed.bed_code,
        toBedId: toBed.id,
        toBedCode: toBed.bed_code,
        reason: cleanReason,
        batched: true,
        link: '/#/beds',
      }, { userId: activeOriginAlloc.patient_user_id, roles: ['nurse', 'doctor', 'case_manager', 'housekeeping', 'admin'] });
      if (broker.bedBatcher) {
        const fromMeta = db.get('SELECT r.room_number, r.ward_id, w.name as ward_name FROM beds b JOIN rooms r ON r.id = b.room_id JOIN wards w ON w.id = r.ward_id WHERE b.id = ?', [fromBed.id]);
        const toMeta = db.get('SELECT r.room_number, r.ward_id, w.name as ward_name FROM beds b JOIN rooms r ON r.id = b.room_id JOIN wards w ON w.id = r.ward_id WHERE b.id = ?', [toBed.id]);
        broker.bedBatcher.enqueue({
          bedId: fromBed.id,
          bedCode: fromBed.bed_code,
          wardId: fromMeta?.ward_id,
          wardName: fromMeta?.ward_name || '',
          roomNumber: fromMeta?.room_number || '',
          previousStatus: fromBed.status,
          status: allowedRelease,
          actorName: actor?.full_name || null,
        });
        broker.bedBatcher.enqueue({
          bedId: toBed.id,
          bedCode: toBed.bed_code,
          wardId: toMeta?.ward_id,
          wardName: toMeta?.ward_name || '',
          roomNumber: toMeta?.room_number || '',
          previousStatus: toBed.status,
          status: 'Occupied',
          actorName: actor?.full_name || null,
        });
      }
    }

    return {
      transfer: db.get('SELECT * FROM bed_transfers WHERE id = ?', [trfInfo.lastInsertRowid]),
      admission: db.get('SELECT * FROM admissions WHERE id = ?', [activeOriginAlloc.adm_id]),
      fromBed: db.get('SELECT * FROM beds WHERE id = ?', [fromBed.id]),
      toBed: db.get('SELECT * FROM beds WHERE id = ?', [toBed.id])
    };
  })();
}
