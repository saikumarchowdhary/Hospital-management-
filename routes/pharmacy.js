import express from 'express';
import { body } from 'express-validator';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { requirePermission } from '../middleware/roles.js';
import { validateRequest } from '../middleware/validation.js';
import { dispensePrescriptionTx, receiveMedicineBatchTx, adjustStockTx } from '../services/pharmacy.js';

export function createPharmacyRouter(db, broker, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/inventory', asyncHandler(async (req, res) => {
    if (!['admin', 'pharmacist', 'doctor', 'nurse', 'receptionist', 'case_manager', 'patient'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to pharmacy inventory.');
    }
    const medicines = db.all(
      `SELECT m.*, mc.name as category_name, COALESCE(pi.total_quantity, 0) as total_quantity
       FROM medicines m
       LEFT JOIN medicine_categories mc ON mc.id = m.category_id
       LEFT JOIN pharmacy_inventory pi ON pi.medicine_id = m.id
       ORDER BY m.name ASC`
    );
    for (const m of medicines) {
      m.is_low_stock = m.total_quantity <= m.reorder_level;
      m.is_critical = m.total_quantity <= 5 || m.total_quantity === 0;
      m.is_out_of_stock = m.total_quantity === 0;
    }

    const batches = db.all(
      `SELECT mb.*, m.name as medicine_name, m.sku, m.unit FROM medicine_batches mb
       JOIN medicines m ON m.id = mb.medicine_id ORDER BY mb.expiry_date ASC`
    );
    const categories = db.all('SELECT * FROM medicine_categories ORDER BY name');
    const expiringSoon = db.all(
      `SELECT mb.*, m.name as medicine_name, m.sku, m.unit FROM medicine_batches mb
       JOIN medicines m ON m.id = mb.medicine_id
       WHERE mb.quantity_available > 0 AND mb.expiry_date <= date('now', '+60 days')
       ORDER BY mb.expiry_date ASC`
    );

    const summary = {
      totalMedicines: medicines.length,
      lowStockCount: medicines.filter((m) => m.is_low_stock).length,
      criticalCount: medicines.filter((m) => m.is_critical).length,
      outOfStockCount: medicines.filter((m) => m.is_out_of_stock).length,
      totalUnits: medicines.reduce((sum, m) => sum + Number(m.total_quantity || 0), 0),
      expiringCount: expiringSoon.length,
    };

    res.json({ medicines, batches, categories, expiringSoon, summary });
  }));

  router.post(
    '/medicines',
    requirePermission('pharmacy.dispense'),
    [
      body('sku').trim().notEmpty().withMessage('SKU is required.'),
      body('name').trim().notEmpty().withMessage('Medicine name is required.'),
      body('unit_price').isFloat({ min: 0.1 }).withMessage('Valid unit price is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { sku, name, generic_name = '', category_id = null, unit = 'Tablet', unit_price, reorder_level = 20 } = req.body;
      const existing = db.get('SELECT id FROM medicines WHERE sku = ?', [sku]);
      if (existing) {
        throw new AppError(409, `Medicine with SKU "${sku}" already exists.`);
      }

      const info = db.run(
        `INSERT INTO medicines (sku, name, generic_name, category_id, unit, unit_price, reorder_level)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [sku, name, generic_name, category_id ? Number(category_id) : null, unit, Number(unit_price), Number(reorder_level)]
      );
      db.run('INSERT INTO pharmacy_inventory (medicine_id, total_quantity) VALUES (?, 0)', [info.lastInsertRowid]);
      const createdMed = db.get('SELECT * FROM medicines WHERE id = ?', [info.lastInsertRowid]);

      if (broker) {
        broker.publish('pharmacy:medicine_created', {
          medicine: createdMed,
          title: 'New Medicine Added',
          message: `${name} (${sku}) added to pharmacy catalogue.`
        }, { roles: ['pharmacist', 'admin'] });
      }

      res.status(201).json({ medicine: createdMed });
    })
  );

  router.patch(
    '/medicines/:id',
    requirePermission('pharmacy.dispense'),
    asyncHandler(async (req, res) => {
      const medId = Number(req.params.id);
      const med = db.get('SELECT * FROM medicines WHERE id = ?', [medId]);
      if (!med) throw new AppError(404, 'Medicine not found.');

      const { name, generic_name, category_id, unit, unit_price, reorder_level } = req.body;
      db.run(
        `UPDATE medicines SET
          name = COALESCE(?, name),
          generic_name = COALESCE(?, generic_name),
          category_id = COALESCE(?, category_id),
          unit = COALESCE(?, unit),
          unit_price = COALESCE(?, unit_price),
          reorder_level = COALESCE(?, reorder_level),
          updated_at = datetime('now')
         WHERE id = ?`,
        [
          name !== undefined ? name : null,
          generic_name !== undefined ? generic_name : null,
          category_id !== undefined ? (category_id ? Number(category_id) : null) : null,
          unit !== undefined ? unit : null,
          unit_price !== undefined ? Number(unit_price) : null,
          reorder_level !== undefined ? Number(reorder_level) : null,
          medId
        ]
      );

      const updated = db.get('SELECT * FROM medicines WHERE id = ?', [medId]);
      const inv = db.get('SELECT total_quantity FROM pharmacy_inventory WHERE medicine_id = ?', [medId]);
      const totalQuantity = inv ? inv.total_quantity : 0;
      const isLowStock = totalQuantity <= updated.reorder_level;

      if (broker) {
        broker.publish('pharmacy:stock_updated', {
          medicineId: updated.id,
          medicineName: updated.name,
          sku: updated.sku,
          totalQuantity,
          reorderLevel: updated.reorder_level,
          unit: updated.unit,
          isLowStock,
          isCritical: totalQuantity <= 5 || totalQuantity === 0,
          action: 'threshold_updated',
          title: 'Medicine Threshold Updated',
          message: `${updated.name} reorder threshold updated to ${updated.reorder_level} ${updated.unit}.`
        }, { roles: ['pharmacist', 'admin'] });

        if (isLowStock) {
          const alertData = {
            medicineId: updated.id,
            medicine_id: updated.id,
            medicineName: updated.name,
            name: updated.name,
            sku: updated.sku,
            totalQuantity,
            stock_qty: totalQuantity,
            quantity: totalQuantity,
            reorderLevel: updated.reorder_level,
            reorder_level: updated.reorder_level,
            unit: updated.unit,
            isCritical: totalQuantity <= 5 || totalQuantity === 0,
            alertLevel: (totalQuantity <= 5 || totalQuantity === 0) ? 'red' : 'amber',
            title: (totalQuantity <= 5 || totalQuantity === 0) ? 'Critical Low Stock Alert' : 'Low Stock Alert',
            message: `${updated.name} (${updated.sku}) is at/below safety threshold: ${totalQuantity} ${updated.unit} remaining (Reorder threshold: ${updated.reorder_level}).`,
            ts: new Date().toISOString()
          };
          broker.publish('low-stock', alertData, { roles: ['pharmacist', 'admin'] });
          broker.publish('pharmacy:low_stock', alertData, { roles: ['pharmacist', 'admin'] });
        }
      }

      res.json({ medicine: updated });
    })
  );

  router.post('/batches', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
    const batch = receiveMedicineBatchTx(db, broker, {
      medicineId: Number(req.body.medicine_id),
      batchNumber: req.body.batch_number,
      expiryDate: req.body.expiry_date,
      quantity: Number(req.body.quantity),
      costPrice: Number(req.body.cost_price || 0),
      actor: req.user
    });
    res.status(201).json({ batch });
  }));

  router.post('/adjust-stock', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
    const { medicine_id, batch_id, quantity_delta, reason, notes } = req.body;
    const result = adjustStockTx(db, broker, {
      medicineId: Number(medicine_id),
      batchId: batch_id ? Number(batch_id) : null,
      quantityDelta: Number(quantity_delta),
      reason: reason || 'Adjustment',
      notes,
      actor: req.user
    });
    res.json(result);
  }));

  router.get('/movements', requirePermission('pharmacy.dispense', 'reports.view'), asyncHandler(async (req, res) => {
    if (!['admin', 'pharmacist', 'doctor'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to pharmacy stock movements.');
    }
    const movements = db.all(
      `SELECT sm.*, m.name as medicine_name, m.sku, m.unit, mb.batch_number, u.full_name as actor_name
       FROM stock_movements sm
       JOIN medicines m ON m.id = sm.medicine_id
       LEFT JOIN medicine_batches mb ON mb.id = sm.batch_id
       LEFT JOIN users u ON u.id = sm.performed_by
       ORDER BY sm.id DESC LIMIT 100`
    );
    res.json({ movements });
  }));

  router.get('/prescriptions', asyncHandler(async (req, res) => {
    if (!['patient', 'admin', 'pharmacist', 'doctor', 'nurse'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to patient prescriptions.');
    }
    const where = req.user.role === 'patient' ? 'r.patient_id = ?' : '1=1';
    const params = req.user.role === 'patient' ? [req.user.patient_id] : [];
    const prescriptions = db.all(
      `SELECT r.*, pu.full_name as patient_name, p.patient_code, du.full_name as doctor_name
       FROM prescriptions r
       JOIN patient_profiles p ON p.id = r.patient_id JOIN users pu ON pu.id = p.user_id
       JOIN doctor_profiles doc ON doc.id = r.doctor_id JOIN users du ON du.id = doc.user_id
       WHERE ${where} ORDER BY r.id DESC LIMIT 100`,
      params
    );
    for (const rx of prescriptions) {
      rx.items = db.all('SELECT * FROM prescription_items WHERE prescription_id = ?', [rx.id]);
    }
    const refills = db.all(
      `SELECT rr.*, r.prescription_ref, pu.full_name as patient_name
       FROM refill_requests rr
       JOIN prescriptions r ON r.id = rr.prescription_id
       JOIN patient_profiles p ON p.id = rr.patient_id JOIN users pu ON pu.id = p.user_id
       ${req.user.role === 'patient' ? 'WHERE rr.patient_id = ?' : ''}
       ORDER BY rr.id DESC`,
      req.user.role === 'patient' ? [req.user.patient_id] : []
    );
    res.json({ prescriptions, refills });
  }));

  // Pharmacy cannot edit clinical prescriptions, only dispense them!
  router.post('/prescriptions/:id/dispense', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
    const result = dispensePrescriptionTx(db, broker, {
      prescriptionId: Number(req.params.id),
      actor: req.user
    });
    res.json(result);
  }));

  router.get('/refills', asyncHandler(async (req, res) => {
    if (!['patient', 'admin', 'pharmacist', 'doctor', 'nurse'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to refill requests.');
    }
    const where = req.user.role === 'patient' ? 'rr.patient_id = ?' : '1=1';
    const params = req.user.role === 'patient' ? [req.user.patient_id] : [];
    const refills = db.all(
      `SELECT rr.*, r.prescription_ref, r.status as prescription_status, pu.full_name as patient_name, p.patient_code,
              du.full_name as doctor_name, ru.full_name as reviewed_by_name
       FROM refill_requests rr
       JOIN prescriptions r ON r.id = rr.prescription_id
       JOIN patient_profiles p ON p.id = rr.patient_id JOIN users pu ON pu.id = p.user_id
       JOIN doctor_profiles doc ON doc.id = r.doctor_id JOIN users du ON du.id = doc.user_id
       LEFT JOIN users ru ON ru.id = rr.reviewed_by
       WHERE ${where}
       ORDER BY rr.id DESC`,
      params
    );
    for (const ref of refills) {
      ref.items = db.all('SELECT medicine_name, dosage, frequency, duration, quantity FROM prescription_items WHERE prescription_id = ?', [ref.prescription_id]);
    }
    res.json({ refills });
  }));

  router.post('/refills', asyncHandler(async (req, res) => {
    if (req.user.role !== 'patient' || !req.user.patient_id) throw new AppError(403, 'Only patients can request prescription refills.');
    const rx = db.get('SELECT * FROM prescriptions WHERE id = ? AND patient_id = ?', [Number(req.body.prescription_id), req.user.patient_id]);
    if (!rx) throw new AppError(404, 'Prescription not found.');

    const items = db.all('SELECT * FROM prescription_items WHERE prescription_id = ?', [rx.id]);
    const patientAllergies = db.all('SELECT allergen, severity, reaction FROM allergies WHERE patient_id = ?', [req.user.patient_id]);
    const conflicts = [];
    for (const item of items) {
      const medName = String(item.medicine_name || '').toLowerCase();
      for (const a of patientAllergies) {
        const allergen = String(a.allergen || '').trim().toLowerCase();
        if (allergen.length >= 3 && (medName.includes(allergen) || allergen.includes(medName))) {
          conflicts.push({ medicine: item.medicine_name, allergen: a.allergen, severity: a.severity, reaction: a.reaction });
        }
      }
    }

    const acknowledged = Boolean(req.body.acknowledge_allergy);
    const allergyWarning = conflicts.length
      ? `Allergy conflict warning: ${conflicts.map((c) => `${c.medicine} vs ${c.allergen} (${c.severity || 'Recorded'})`).join('; ')}`
      : null;

    if (conflicts.length > 0 && !acknowledged) {
      return res.status(400).json({
        error: `${allergyWarning}. Please review with your clinician or acknowledge to submit for pharmacist safety review.`,
        allergyWarning,
        conflicts,
        requiresAcknowledgment: true
      });
    }

    const info = db.run(
      `INSERT INTO refill_requests (prescription_id, patient_id, notes, status, allergy_warning, allergy_acknowledged)
       VALUES (?, ?, ?, 'Submitted', ?, ?)`,
      [rx.id, req.user.patient_id, String(req.body.notes || 'Patient requested refill').trim(), allergyWarning, acknowledged ? 1 : 0]
    );
    const created = db.get('SELECT * FROM refill_requests WHERE id = ?', [info.lastInsertRowid]);
    db.run(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details)
       VALUES (?, ?, 'pharmacy.refill_requested', 'refill_request', ?, ?)`,
      [req.user.id, req.user.role, created.id, JSON.stringify({ prescription_id: rx.id, allergyWarning })]
    );
    if (broker) {
      broker.publish('pharmacy:refill_requested', {
        refillId: created.id,
        prescriptionRef: rx.prescription_ref,
        allergyWarning,
        title: 'Prescription Refill Requested',
        message: `${rx.prescription_ref} refill submitted${allergyWarning ? ' (Allergy Warning!)' : ''}.`
      }, { roles: ['pharmacist', 'admin'] });
    }
    res.status(201).json({ refill: created, allergyWarning });
  }));

  router.patch('/refills/:id', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.get('SELECT * FROM refill_requests WHERE id = ?', [id]);
    if (!existing) throw new AppError(404, 'Refill request not found.');
    const nextStatus = String(req.body.status || '').trim();
    if (!['Submitted', 'Pending', 'Approved', 'Rejected', 'Requested', 'Dispensed'].includes(nextStatus)) {
      throw new AppError(400, 'Invalid refill status.');
    }
    const pharmacistNotes = req.body.pharmacist_notes !== undefined ? String(req.body.pharmacist_notes).trim() : (existing.pharmacist_notes || null);
    db.run(
      `UPDATE refill_requests
       SET status = ?, pharmacist_notes = ?, reviewed_by = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [nextStatus, pharmacistNotes, req.user.id, id]
    );
    const updated = db.get('SELECT * FROM refill_requests WHERE id = ?', [id]);
    const pat = db.get('SELECT user_id FROM patient_profiles WHERE id = ?', [existing.patient_id]);
    if (pat && broker) {
      broker.publish('pharmacy:refill_updated', {
        refillId: id,
        status: nextStatus,
        title: `Refill Request ${nextStatus}`,
        message: `Your refill request #${id} is now ${nextStatus}${pharmacistNotes ? `: ${pharmacistNotes}` : '.'}`
      }, { userId: pat.user_id });
    }
    db.run(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details)
       VALUES (?, ?, 'pharmacy.refill_reviewed', 'refill_request', ?, ?)`,
      [req.user.id, req.user.role, id, JSON.stringify({ before: existing.status, after: nextStatus, pharmacist_notes: pharmacistNotes })]
    );
    res.json({ refill: updated });
  }));

  return router;
}
