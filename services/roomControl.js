import { AppError } from '../middleware/errors.js';
import { logAudit } from './audit.js';
import { createNotification } from './notifications.js';

export const ALLOWED_ROOM_CONTROL_ACTIONS = ['toggle_light', 'request_janitorial'];

export function isRoomHardwareApiEnabled() {
  return String(process.env.ROOM_HARDWARE_API_ENABLED || 'true').toLowerCase() !== 'false';
}

export function buildRoomControlPayload(row) {
  const apiEnabled = isRoomHardwareApiEnabled();
  const roomSupportsHardware = row.hardware_supported === undefined || row.hardware_supported === null
    ? true
    : Boolean(Number(row.hardware_supported));
  const bedOperational = row.status !== 'Maintenance';
  const supported = apiEnabled && roomSupportsHardware && bedOperational;

  let unsupportedReason = null;
  if (!apiEnabled) {
    unsupportedReason = 'Room hardware API is disabled by hospital configuration.';
  } else if (!roomSupportsHardware) {
    unsupportedReason = 'Room hardware bridge is not installed for this bed.';
  } else if (!bedOperational) {
    unsupportedReason = 'Remote room controls are disabled while bed is in Maintenance.';
  }

  return {
    supported,
    unsupported_reason: unsupportedReason,
    provider: process.env.ROOM_HARDWARE_API_URL ? 'External SmartWard Bridge' : 'CareLine SmartWard Controller',
    capabilities: supported ? ['toggle_light', 'request_janitorial'] : [],
    light_on: Boolean(Number(row.light_on || 0)),
    janitorial_requested: Boolean(Number(row.janitorial_requested || 0)) || Boolean(row.active_janitorial_task_id),
    active_janitorial_task_id: row.active_janitorial_task_id || null,
    last_action: row.last_control_action || null,
    last_action_at: row.last_control_at || null,
  };
}

export function executeRoomControlAction(db, broker, { bedId, action, actor }) {
  if (!ALLOWED_ROOM_CONTROL_ACTIONS.includes(action)) {
    throw new AppError(400, `Unsupported room control action. Allowed: ${ALLOWED_ROOM_CONTROL_ACTIONS.join(', ')}.`);
  }

  const bed = db.get(
    `SELECT b.*, r.room_number, r.ward_id, r.hardware_supported, w.name as ward_name,
            rcs.light_on, rcs.janitorial_requested, rcs.janitorial_task_id,
            (SELECT ht.id FROM housekeeping_tasks ht WHERE ht.bed_id = b.id AND ht.status != 'Completed' ORDER BY ht.id DESC LIMIT 1) as active_janitorial_task_id
     FROM beds b
     JOIN rooms r ON r.id = b.room_id
     JOIN wards w ON w.id = r.ward_id
     LEFT JOIN room_control_states rcs ON rcs.bed_id = b.id
     WHERE b.id = ?`,
    [Number(bedId)]
  );
  if (!bed) throw new AppError(404, 'Bed not found.');

  const capability = buildRoomControlPayload(bed);
  if (!capability.supported) {
    throw new AppError(409, capability.unsupported_reason || 'Underlying room hardware API does not support remote actions for this bed.');
  }

  return db.transaction(() => {
    db.run(
      `INSERT OR IGNORE INTO room_control_states (bed_id, room_id, light_on, janitorial_requested)
       VALUES (?, ?, 0, 0)`,
      [bed.id, bed.room_id]
    );

    let resultMessage = '';
    let housekeepingTask = null;

    if (action === 'toggle_light') {
      const nextLight = bed.light_on ? 0 : 1;
      db.run(
        `UPDATE room_control_states
         SET light_on = ?, last_action = ?, last_actor_id = ?, last_action_at = datetime('now'), updated_at = datetime('now')
         WHERE bed_id = ?`,
        [nextLight, nextLight ? 'light_on' : 'light_off', actor.id, bed.id]
      );
      logAudit(db, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'bed.room_control_light',
        entityType: 'bed',
        entityId: bed.id,
        details: { bedCode: bed.bed_code, roomNumber: bed.room_number, lightOn: Boolean(nextLight) },
      });
      resultMessage = `Room ${bed.room_number} (${bed.bed_code}) light turned ${nextLight ? 'ON' : 'OFF'}.`;
    } else if (action === 'request_janitorial') {
      const existingTask = db.get(
        `SELECT * FROM housekeeping_tasks WHERE bed_id = ? AND status != 'Completed' ORDER BY id DESC LIMIT 1`,
        [bed.id]
      );
      if (existingTask) {
        housekeepingTask = existingTask;
        db.run(
          `UPDATE room_control_states
           SET janitorial_requested = 1, janitorial_task_id = ?, last_action = 'request_janitorial', last_actor_id = ?, last_action_at = datetime('now'), updated_at = datetime('now')
           WHERE bed_id = ?`,
          [existingTask.id, actor.id, bed.id]
        );
        resultMessage = `Janitorial service is already active (${existingTask.task_ref}) for ${bed.bed_code}.`;
      } else {
        const ref = `HSK-${Date.now().toString().slice(-6)}`;
        const info = db.run(
          `INSERT INTO housekeeping_tasks (task_ref, ward_id, room_id, bed_id, priority, status, task_type, notes, created_by)
           VALUES (?, ?, ?, ?, 'High', 'Assigned', 'Janitorial Service', ?, ?)`,
          [ref, bed.ward_id, bed.room_id, bed.id, `Room Control janitorial request for ${bed.bed_code} (Room ${bed.room_number})`, actor.id]
        );
        housekeepingTask = db.get('SELECT * FROM housekeeping_tasks WHERE id = ?', [info.lastInsertRowid]);
        db.run(
          `UPDATE room_control_states
           SET janitorial_requested = 1, janitorial_task_id = ?, last_action = 'request_janitorial', last_actor_id = ?, last_action_at = datetime('now'), updated_at = datetime('now')
           WHERE bed_id = ?`,
          [housekeepingTask.id, actor.id, bed.id]
        );
        createNotification(db, broker, {
          roles: ['housekeeping', 'housekeeping_supervisor'],
          title: `Janitorial Service Requested: ${bed.bed_code}`,
          message: `${actor.full_name} requested janitorial service for Room ${bed.room_number} (${bed.ward_name}) via Room Control (${ref}).`,
          category: 'info',
          link: '/#/beds',
          eventType: 'housekeeping:updated',
        });
        logAudit(db, {
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'bed.room_control_janitorial',
          entityType: 'bed',
          entityId: bed.id,
          details: { bedCode: bed.bed_code, roomNumber: bed.room_number, taskRef: ref },
        });
        resultMessage = `Janitorial service requested (${ref}) for Room ${bed.room_number} (${bed.bed_code}).`;
      }
    }

    const updatedRow = db.get(
      `SELECT b.*, r.room_number, r.room_type, r.ward_id, r.hardware_supported, w.name as ward_name,
              rcs.light_on, rcs.janitorial_requested, rcs.last_action as last_control_action, rcs.last_action_at as last_control_at,
              (SELECT ht.id FROM housekeeping_tasks ht WHERE ht.bed_id = b.id AND ht.status != 'Completed' ORDER BY ht.id DESC LIMIT 1) as active_janitorial_task_id
       FROM beds b
       JOIN rooms r ON r.id = b.room_id
       JOIN wards w ON w.id = r.ward_id
       LEFT JOIN room_control_states rcs ON rcs.bed_id = b.id
       WHERE b.id = ?`,
      [bed.id]
    );
    const room_control = buildRoomControlPayload(updatedRow);

    if (broker) {
      broker.publish(
        'bed:room_control_updated',
        {
          bedId: bed.id,
          bedCode: bed.bed_code,
          action,
          room_control,
        },
        { roles: ['admin', 'department_admin', 'doctor', 'nurse', 'receptionist', 'case_manager', 'housekeeping', 'housekeeping_supervisor'] }
      );
    }

    return {
      bed: { ...updatedRow, room_control },
      room_control,
      housekeepingTask,
      message: resultMessage,
    };
  })();
}
