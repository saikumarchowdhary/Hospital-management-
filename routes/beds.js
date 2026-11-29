import express from 'express';
import { body } from 'express-validator';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { requirePermission } from '../middleware/roles.js';
import { validateRequest } from '../middleware/validation.js';
import { buildRoomControlPayload, executeRoomControlAction } from '../services/roomControl.js';

const ALLOWED_BED_STATUSES = ['Available', 'Occupied', 'Cleaning', 'Maintenance'];

export function createBedsRouter(db, authenticate, broker = null) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/', requirePermission('admissions.manage', 'housekeeping.manage', 'patients.read_all'), asyncHandler(async (_req, res) => {
    const rows = db.all(
      `SELECT b.*, r.room_number, r.room_type, r.daily_rate, r.ward_id, r.hardware_supported,
              w.name as ward_name, w.ward_type, w.floor,
              a.id as active_admission_id, a.admission_ref, a.department_id,
              d.name as department_name, pu.full_name as patient_name, p.patient_code,
              rcs.light_on, rcs.janitorial_requested, rcs.last_action as last_control_action, rcs.last_action_at as last_control_at,
              (SELECT ht.id FROM housekeeping_tasks ht WHERE ht.bed_id = b.id AND ht.status != 'Completed' ORDER BY ht.id DESC LIMIT 1) as active_janitorial_task_id
       FROM beds b
       JOIN rooms r ON r.id = b.room_id
       JOIN wards w ON w.id = r.ward_id
       LEFT JOIN room_control_states rcs ON rcs.bed_id = b.id
       LEFT JOIN bed_allocations ba ON ba.bed_id = b.id AND ba.status = 'Active'
       LEFT JOIN admissions a ON a.id = ba.admission_id
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN patient_profiles p ON p.id = a.patient_id
       LEFT JOIN users pu ON pu.id = p.user_id
       ORDER BY w.id, r.room_number, b.bed_code`
    );
    const beds = rows.map((row) => ({
      ...row,
      room_control: buildRoomControlPayload(row),
    }));
    const wards = db.all('SELECT * FROM wards ORDER BY id');
    res.json({ beds, wards });
  }));

  router.get('/:id/history', requirePermission('admissions.manage', 'housekeeping.manage', 'patients.read_all'), asyncHandler(async (req, res) => {
    const bedId = Number(req.params.id);
    const bed = db.get(
      `SELECT b.*, r.room_number, w.name as ward_name
       FROM beds b
       JOIN rooms r ON r.id = b.room_id
       JOIN wards w ON w.id = r.ward_id
       WHERE b.id = ?`,
      [bedId]
    );
    if (!bed) throw new AppError(404, 'Bed not found.');

    const workflowRows = db.all(
      `SELECT wh.id, wh.from_status, wh.to_status as status, wh.notes, wh.created_at as timestamp,
              u.full_name as actor_name, ro.name as actor_role
       FROM workflow_history wh
       LEFT JOIN users u ON u.id = wh.actor_id
       LEFT JOIN roles ro ON ro.id = u.role_id
       WHERE wh.entity_type = 'bed' AND wh.entity_id = ?
       ORDER BY wh.created_at DESC, wh.id DESC
       LIMIT 50`,
      [bedId]
    );

    const allocRows = db.all(
      `SELECT ba.id, ba.status as alloc_status, ba.allocated_at, ba.released_at,
              pu.full_name as patient_name, p.patient_code, au.full_name as actor_name,
              a.admission_ref
       FROM bed_allocations ba
       JOIN admissions a ON a.id = ba.admission_id
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN users pu ON pu.id = p.user_id
       LEFT JOIN users au ON au.id = ba.allocated_by
       WHERE ba.bed_id = ?
       ORDER BY ba.id DESC
       LIMIT 25`,
      [bedId]
    );

    const housekeepingRows = db.all(
      `SELECT ht.id, ht.task_ref, ht.status as task_status, ht.notes, ht.updated_at, ht.completed_at, ht.created_at,
              u.full_name as assigned_name
       FROM housekeeping_tasks ht
       LEFT JOIN users u ON u.id = ht.assigned_to
       WHERE ht.bed_id = ?
       ORDER BY ht.id DESC
       LIMIT 25`,
      [bedId]
    );

    const history = workflowRows.map((r) => ({
      id: `wf-${r.id}`,
      status: r.status,
      from_status: r.from_status,
      assignee: r.actor_name ? `${r.actor_name}${r.actor_role ? ` (${r.actor_role})` : ''}` : 'Ward Staff',
      notes: r.notes || null,
      timestamp: r.timestamp,
    }));

    if (history.length === 0) {
      for (const a of allocRows) {
        if (a.released_at) {
          history.push({
            id: `alloc-rel-${a.id}`,
            status: 'Cleaning',
            from_status: 'Occupied',
            assignee: a.patient_name ? `${a.patient_name} (${a.patient_code})` : a.actor_name || 'Ward Staff',
            notes: `Bed released from ${a.admission_ref}`,
            timestamp: a.released_at,
          });
        }
        history.push({
          id: `alloc-occ-${a.id}`,
          status: 'Occupied',
          from_status: 'Available',
          assignee: a.patient_name ? `${a.patient_name} (${a.patient_code})` : a.actor_name || 'Ward Staff',
          notes: `Allocated for ${a.admission_ref}`,
          timestamp: a.allocated_at,
        });
      }
      for (const h of housekeepingRows) {
        history.push({
          id: `hsk-${h.id}`,
          status: h.task_status === 'Completed' ? 'Available' : 'Cleaning',
          from_status: null,
          assignee: h.assigned_name || 'Housekeeping Staff',
          notes: `${h.task_ref}${h.notes ? ` · ${h.notes}` : ''}`,
          timestamp: h.completed_at || h.updated_at || h.created_at,
        });
      }
      if (history.length === 0) {
        history.push({
          id: `current-${bed.id}`,
          status: bed.status,
          from_status: null,
          assignee: 'Ward Operations',
          notes: 'Current recorded bed status',
          timestamp: bed.updated_at || bed.created_at,
        });
      }
      history.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    }

    const pushAlertRows = db.all(
      `SELECT * FROM integration_deliveries
       WHERE message LIKE ? OR message LIKE ?
       ORDER BY id DESC LIMIT 20`,
      [`%${bed.bed_code}%`, `%Room ${bed.room}%`]
    );
    const pushAlerts = pushAlertRows.map((d) => ({
      id: `push-${d.id}`,
      channel: d.channel,
      recipient: d.recipient,
      message: d.message,
      status: d.status,
      timestamp: d.created_at,
    }));

    res.json({ bedId, bedCode: bed.bed_code, currentStatus: bed.status, history, pushAlerts });
  }));

  router.post('/bulk-status', requirePermission('admissions.manage', 'housekeeping.manage'), [
    body('bed_ids').isArray({ min: 1 }).withMessage('Bed IDs array is required.'),
    body('status').isIn(ALLOWED_BED_STATUSES).withMessage('Valid status is required.'),
  ], validateRequest, asyncHandler(async (req, res) => {
    const { bed_ids, status, notes } = req.body;
    db.transaction(() => {
      for (const bedId of bed_ids) {
        const bed = db.get('SELECT * FROM beds WHERE id = ?', [Number(bedId)]);
        if (bed && bed.status !== status) {
          db.run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', [status, Number(bedId)]);
          db.run(
            `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
             VALUES ('bed', ?, ?, ?, ?, ?)`,
            [Number(bedId), bed.status, status, req.user.id, notes ? String(notes).trim() : `Bulk status updated from ${bed.status} to ${status}`]
          );
        }
      }
    })();
    res.json({ success: true, updatedCount: bed_ids.length });
  }));

  router.patch('/:id/status', requirePermission('admissions.manage', 'housekeeping.manage'), asyncHandler(async (req, res) => {
    const bedId = Number(req.params.id);
    const { status, notes } = req.body;
    if (!ALLOWED_BED_STATUSES.includes(status)) {
      throw new AppError(400, `Invalid bed status. Allowed values: ${ALLOWED_BED_STATUSES.join(', ')}.`);
    }
    const bed = db.get('SELECT * FROM beds WHERE id = ?', [bedId]);
    if (!bed) throw new AppError(404, 'Bed not found.');

    if (bed.status === 'Cleaning' && status === 'Available') {
      const pendingInsp = db.get(
        `SELECT id FROM housekeeping_tasks WHERE bed_id = ? AND status != 'Completed'`,
        [bedId]
      );
      if (pendingInsp) {
        throw new AppError(409, 'Bed cannot be marked Available until housekeeping cleaning and inspection pass.');
      }
    }

    const previousStatus = bed.status;
    db.transaction(() => {
      db.run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', [status, bedId]);
      if (previousStatus !== status) {
        db.run(
          `INSERT INTO workflow_history (entity_type, entity_id, from_status, to_status, actor_id, notes)
           VALUES ('bed', ?, ?, ?, ?, ?)`,
          [bedId, previousStatus, status, req.user.id, notes ? String(notes).trim() : `Status changed from ${previousStatus} to ${status}`]
        );
      }
    })();

    const updatedRow = db.get(
      `SELECT b.*, r.room_number, r.room_type, r.ward_id, r.hardware_supported, w.name as ward_name,
              rcs.light_on, rcs.janitorial_requested, rcs.last_action as last_control_action, rcs.last_action_at as last_control_at,
              (SELECT ht.id FROM housekeeping_tasks ht WHERE ht.bed_id = b.id AND ht.status != 'Completed' ORDER BY ht.id DESC LIMIT 1) as active_janitorial_task_id
       FROM beds b
       JOIN rooms r ON r.id = b.room_id
       JOIN wards w ON w.id = r.ward_id
       LEFT JOIN room_control_states rcs ON rcs.bed_id = b.id
       WHERE b.id = ?`,
      [bedId]
    );
    const updatedBed = updatedRow ? { ...updatedRow, room_control: buildRoomControlPayload(updatedRow) } : null;

    if (broker && previousStatus !== status) {
      broker.publish(
        status === 'Available' ? 'bed:released' : 'bed:status_changed',
        {
          bedId,
          bedCode: updatedBed?.bed_code || bed.bed_code,
          wardId: updatedBed?.ward_id || null,
          wardName: updatedBed?.ward_name || '',
          roomNumber: updatedBed?.room_number || '',
          previousStatus,
          status,
          batched: true,
          link: '/#/beds',
        },
        {
          roles: ['admin', 'department_admin', 'doctor', 'nurse', 'receptionist', 'case_manager', 'housekeeping', 'housekeeping_supervisor']
        }
      );

      if (broker.bedBatcher) {
        broker.bedBatcher.enqueue({
          bedId,
          bedCode: updatedBed?.bed_code || bed.bed_code,
          wardId: updatedBed?.ward_id || null,
          wardName: updatedBed?.ward_name || '',
          roomNumber: updatedBed?.room_number || '',
          previousStatus,
          status,
          actorName: req.user?.full_name || null,
        });
      }
    }

    res.json({
      bed: updatedBed,
      bedBatchStatus: broker?.bedBatcher ? broker.bedBatcher.getStatus() : null,
    });
  }));

  router.post(
    '/:id/room-control',
    requirePermission('admissions.manage', 'housekeeping.manage', 'patients.read_all'),
    [body('action').trim().notEmpty().withMessage('Room control action is required.')],
    validateRequest,
    asyncHandler(async (req, res) => {
      const result = executeRoomControlAction(db, broker, {
        bedId: Number(req.params.id),
        action: String(req.body.action || '').trim(),
        actor: req.user,
      });
      res.json(result);
    })
  );

  router.get('/:id/maintenance', requirePermission('admissions.manage', 'housekeeping.manage', 'patients.read_all'), asyncHandler(async (req, res) => {
    const bedId = Number(req.params.id);
    const maintenance = db.all(
      `SELECT mr.*, u.full_name as reported_by_name
       FROM maintenance_requests mr
       LEFT JOIN users u ON u.id = mr.reported_by
       WHERE mr.bed_id = ?
       ORDER BY mr.id DESC`,
      [bedId]
    );
    res.json({ maintenance });
  }));

  router.post('/:id/maintenance', requirePermission('admissions.manage', 'housekeeping.manage'), [
    body('issue').trim().notEmpty().withMessage('Repair issue description is required.'),
  ], validateRequest, asyncHandler(async (req, res) => {
    const bedId = Number(req.params.id);
    const { issue, parts_used = '', resolution_time = '', priority = 'Normal', status = 'Open' } = req.body;
    const bed = db.get('SELECT * FROM beds WHERE id = ?', [bedId]);
    if (!bed) throw new AppError(404, 'Bed not found.');

    const info = db.run(
      `INSERT INTO maintenance_requests (room_id, bed_id, issue, parts_used, resolution_time, priority, status, reported_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [bed.room_id, bedId, String(issue).trim(), String(parts_used).trim(), String(resolution_time).trim(), priority, status, req.user.id]
    );
    const newReq = db.get('SELECT * FROM maintenance_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ maintenance: newReq });
  }));

  return router;
}

