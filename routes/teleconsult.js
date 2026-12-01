import crypto from 'node:crypto';
import express from 'express';
import { body } from 'express-validator';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { validateRequest } from '../middleware/validation.js';
import { createNotification } from '../services/notifications.js';

const TELECONSULT_TYPES = ['in_person', 'audio', 'video'];
const TELECONSULT_ACTIVE_STATUSES = ['pending', 'pending_payment', 'confirmed', 'in_progress'];

function getPolicyHours(db, key, fallback = 2) {
  const row = db.get('SELECT value FROM settings WHERE key = ?', [key]);
  const parsed = Number(row?.value ?? (process.env[key] || fallback));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function expireStaleSlotHolds(db, broker = null) {
  const nowIso = new Date().toISOString();
  const stale = db.all(
    `SELECT sh.*, p.user_id as patient_user_id
     FROM slot_holds sh
     JOIN patient_profiles p ON p.id = sh.patient_id
     WHERE sh.status = 'Active' AND datetime(sh.expires_at) <= datetime(?)`,
    [nowIso]
  );
  if (!stale.length) return { expiredCount: 0, holdRefs: [] };

  const releasedRefs = [];
  db.transaction(() => {
    for (const hold of stale) {
      const upd = db.run(
        `UPDATE slot_holds SET status = 'Expired', released_at = datetime('now') WHERE id = ? AND status = 'Active'`,
        [hold.id]
      );
      if (upd.changes > 0) {
        releasedRefs.push(hold.hold_ref);
        if (hold.appointment_id) {
          db.run(`DELETE FROM appointments WHERE id = ? AND lower(status) = 'pending_payment'`, [hold.appointment_id]);
        }
      }
    }
  })();

  for (const hold of stale) {
    if (!releasedRefs.includes(hold.hold_ref)) continue;
    createNotification(db, broker, {
      userId: hold.patient_user_id,
      title: 'Slot Hold Expired',
      message: `Your temporary slot hold (${hold.hold_ref}) expired after non-payment and the slot was released.`,
      category: 'warning',
      link: '/appointments',
      eventType: 'slot_hold:expired',
    });
  }
  return { expiredCount: releasedRefs.length, holdRefs: releasedRefs };
}

function deriveRoomName(roomId, appointmentId, secret) {
  const digest = crypto
    .createHmac('sha256', String(secret))
    .update(`${roomId}:${appointmentId}`)
    .digest('hex');
  return `careline-tc-${digest.slice(0, 28)}`;
}

function computeAgeFromDob(dob) {
  if (!dob) return null;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function normalizeIsoSlot(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function extractDateTimeParts(isoString) {
  const d = new Date(isoString);
  const dateStr = d.toISOString().slice(0, 10);
  const timeStr = d.toISOString().slice(11, 16);
  return { dateStr, timeStr };
}

function buildAppointmentSelectFields(includeNotes = false) {
  return `
    a.id, a.appointment_ref, a.patient_id, a.doctor_id, a.branch_id, a.department_id,
    a.appointment_date, a.appointment_time, a.visit_type, a.reason, a.fee, a.status,
    a.consultation_type, a.health_issue, a.slot_start, a.slot_end,
    a.started_at, a.ended_at, a.duration_seconds, a.consent_given, a.created_at, a.updated_at,
    a.attachments_json, a.record_session, a.last_reminder_sent_at,
    pu.id as patient_user_id, pu.full_name as patient_name, p.patient_code,
    du.id as doctor_user_id, du.full_name as doctor_name, s.name as specialty_name,
    d.name as department_name, b.name as branch_name,
    CASE WHEN cn.id IS NOT NULL THEN 1 ELSE 0 END as has_notes
    ${includeNotes ? ', cn.diagnosis as note_diagnosis, cn.notes as note_body, cn.prescription as note_prescription, cn.follow_up_date as note_follow_up_date, cn.updated_at as note_updated_at' : ''}
  `;
}

export function markTeleconsultNoShows(db, broker = null, nowMs = Date.now()) {
  const cutoffIso = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const overdue = db.all(
    `SELECT a.id, a.appointment_ref, a.patient_id, a.doctor_id, a.slot_start, a.consultation_type,
            pu.id as patient_user_id, du.id as doctor_user_id
     FROM appointments a
     JOIN patient_profiles p ON p.id = a.patient_id
     JOIN users pu ON pu.id = p.user_id
     JOIN doctor_profiles doc ON doc.id = a.doctor_id
     JOIN users du ON du.id = doc.user_id
     WHERE a.slot_start IS NOT NULL
       AND lower(a.status) IN ('pending', 'confirmed')
       AND a.started_at IS NULL
       AND datetime(a.slot_start) <= datetime(?)`,
    [cutoffIso]
  );

  if (!overdue.length) {
    return { markedCount: 0, appointmentIds: [] };
  }

  const markedIds = [];
  db.transaction(() => {
    for (const apt of overdue) {
      const res = db.run(
        `UPDATE appointments
         SET status = 'no_show', updated_at = datetime('now')
         WHERE id = ? AND lower(status) IN ('pending', 'confirmed') AND started_at IS NULL`,
        [apt.id]
      );
      if (res.changes > 0) {
        markedIds.push(apt.id);
      }
    }
  })();

  for (const apt of overdue) {
    if (!markedIds.includes(apt.id)) continue;
    createNotification(db, broker, {
      userId: apt.patient_user_id,
      title: 'Appointment Marked No-Show',
      message: `Consultation ${apt.appointment_ref} was marked no-show after 15 minutes with no join.`,
      category: 'warning',
      link: '/appointments',
      eventType: 'appointment:no_show',
    });
    createNotification(db, broker, {
      userId: apt.doctor_user_id,
      title: 'Consultation No-Show',
      message: `Consultation ${apt.appointment_ref} was marked no-show after 15 minutes with no join.`,
      category: 'warning',
      link: '/doctor/queue',
      eventType: 'appointment:no_show',
    });
  }

  return { markedCount: markedIds.length, appointmentIds: markedIds };
}

export function processAppointmentReminders(db, broker = null, options = {}) {
  const nowMs = Number(options.nowMs || Date.now());
  const intervalMinutes = Number(options.intervalMinutes || process.env.REMINDER_INTERVAL_MINUTES || 30);
  const intervalMs = intervalMinutes * 60 * 1000;
  const nowIso = new Date(nowMs).toISOString();

  // Find all active upcoming appointments that have a scheduled start time
  const upcoming = db.all(
    `SELECT a.id, a.appointment_ref, a.patient_id, a.doctor_id, a.slot_start, a.slot_end,
            a.consultation_type, a.health_issue, a.last_reminder_sent_at,
            pu.id as patient_user_id, pu.full_name as patient_name,
            du.id as doctor_user_id, du.full_name as doctor_name
     FROM appointments a
     JOIN patient_profiles p ON p.id = a.patient_id
     JOIN users pu ON pu.id = p.user_id
     JOIN doctor_profiles doc ON doc.id = a.doctor_id
     JOIN users du ON du.id = doc.user_id
     WHERE a.slot_start IS NOT NULL
       AND lower(a.status) IN ('pending', 'confirmed')
       AND a.started_at IS NULL
       AND datetime(a.slot_start) > datetime(?)`,
    [nowIso]
  );

  let sentCount = 0;
  for (const apt of upcoming) {
    const slotStartMs = new Date(apt.slot_start).getTime();
    const diffMs = slotStartMs - nowMs;
    const timeFormatted =
      new Date(apt.slot_start).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      }) + ' UTC';
    const dateFormatted = new Date(apt.slot_start).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    const fullTimeStr = `${dateFormatted}, ${timeFormatted}`;

    const checkAndSendReminder = (type, triggerCondition, title, patientMsg, doctorMsg, link = '/appointments') => {
      if (!triggerCondition) return false;
      const alreadySent = db.get(
        'SELECT id FROM reminders_sent WHERE appointment_id = ? AND reminder_type = ? LIMIT 1',
        [apt.id, type]
      );
      if (alreadySent) return false;

      // Unique tracking per user and type
      db.run(
        'INSERT OR IGNORE INTO reminders_sent (appointment_id, user_id, reminder_type) VALUES (?, ?, ?)',
        [apt.id, apt.patient_user_id, type]
      );
      db.run(
        'INSERT OR IGNORE INTO reminders_sent (appointment_id, user_id, reminder_type) VALUES (?, ?, ?)',
        [apt.id, apt.doctor_user_id, type]
      );

      createNotification(db, broker, {
        userId: apt.patient_user_id,
        title,
        message: patientMsg,
        category: 'info',
        link,
        eventType: 'appointment:reminder',
      });
      createNotification(db, broker, {
        userId: apt.doctor_user_id,
        title,
        message: doctorMsg,
        category: 'info',
        link: '/doctor/queue',
        eventType: 'appointment:reminder',
      });

      db.run(`UPDATE appointments SET last_reminder_sent_at = datetime('now') WHERE id = ?`, [apt.id]);
      sentCount += 2;
      return true;
    };

    // Tier 1: 24 hours before
    checkAndSendReminder(
      '24h',
      diffMs <= 24 * 60 * 60 * 1000 && diffMs > 60 * 60 * 1000,
      'Appointment Reminder (24h)',
      `Reminder: Your appointment with Dr. ${apt.doctor_name} is on ${fullTimeStr}.`,
      `Reminder: Appointment with ${apt.patient_name} on ${fullTimeStr}. Issue: ${apt.health_issue || 'Consultation'}.`
    );

    // Tier 2: 1 hour before
    checkAndSendReminder(
      '1h',
      diffMs <= 60 * 60 * 1000 && diffMs > 10 * 60 * 1000,
      'Appointment Reminder (1h)',
      `Reminder: Your appointment with Dr. ${apt.doctor_name} is in 1 hour (${fullTimeStr}).`,
      `Reminder: Appointment with ${apt.patient_name} in 1 hour (${fullTimeStr}). Issue: ${apt.health_issue || 'Consultation'}.`
    );

    // Tier 3: 10 minutes before (includes Join Call link for audio/video)
    const isOnline = ['audio', 'video'].includes(apt.consultation_type);
    checkAndSendReminder(
      '10m',
      diffMs <= 10 * 60 * 1000 && diffMs > 0,
      'Appointment Starting Soon (10 min)',
      `Reminder: Your ${apt.consultation_type} consultation with Dr. ${apt.doctor_name} starts in 10 minutes. Click to join call room.`,
      `Reminder: Teleconsultation with ${apt.patient_name} starts in 10 minutes. Click to enter room.`,
      isOnline ? `/appointments/${apt.id}/precall` : '/appointments'
    );

    // Tier 4: Recurring 30-minute interval reminder from booking until appointment time
    if (diffMs > 0) {
      const lastSentMs = apt.last_reminder_sent_at ? new Date(apt.last_reminder_sent_at).getTime() : 0;
      if (!lastSentMs || nowMs - lastSentMs >= intervalMs) {
        const windowKey = `window_30m_${Math.floor(nowMs / intervalMs)}`;
        checkAndSendReminder(
          windowKey,
          true,
          'Appointment Reminder',
          `Reminder: Your appointment with Dr. ${apt.doctor_name} is at ${timeFormatted} today.`,
          `Reminder: Appointment with ${apt.patient_name} at ${timeFormatted}. Issue: ${apt.health_issue || 'Consultation'}.`
        );
      }
    }
  }

  return { processed: upcoming.length, sentCount };
}

export function createTeleconsultRouter(db, broker, authenticate, hmacSecret) {
  const router = express.Router();
  const roomSecret = process.env.TELECONSULT_ROOM_HMAC_SECRET || hmacSecret;

  // Scheduled/webhook mark-no-shows endpoint (supports CRON_SECRET or authenticated admin)
  router.post('/mark-no-shows', asyncHandler(async (req, res, next) => {
    const cronSecret = process.env.CRON_SECRET || '';
    const headerSecret = String(req.headers['x-cron-secret'] || '');
    if (cronSecret && headerSecret) {
      const a = Buffer.from(cronSecret);
      const b = Buffer.from(headerSecret);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const result = markTeleconsultNoShows(db, broker);
        return res.json({ ok: true, ...result });
      }
      throw new AppError(401, 'Invalid cron secret.');
    }
    return authenticate(req, res, (err) => {
      if (err) return next(err);
      if (!['admin', 'department_admin'].includes(req.user.role)) {
        return next(new AppError(403, 'Admin role required to trigger no-show sweep.'));
      }
      const result = markTeleconsultNoShows(db, broker);
      return res.json({ ok: true, ...result });
    });
  }));

  router.use(authenticate);

  router.get('/server-time', asyncHandler(async (_req, res) => {
    res.json({ serverNow: new Date().toISOString() });
  }));

  router.get('/policy', asyncHandler(async (_req, res) => {
    res.json({
      cancelWindowHours: getPolicyHours(db, 'APPOINTMENT_CANCEL_WINDOW_HOURS', 2),
      rescheduleWindowHours: getPolicyHours(db, 'APPOINTMENT_RESCHEDULE_WINDOW_HOURS', 2),
      slotHoldMinutes: getPolicyHours(db, 'SLOT_HOLD_MINUTES', 10),
    });
  }));

  router.get('/departments', asyncHandler(async (_req, res) => {
    const departments = db.all(
      `SELECT id, code, name, branch_id
       FROM departments
       WHERE is_active = 1 AND category = 'clinical'
       ORDER BY name ASC`
    );
    res.json({ departments });
  }));

  router.get('/doctors', asyncHandler(async (req, res) => {
    const { department_id } = req.query;
    const where = ['dp.is_active = 1'];
    const params = [];
    if (department_id) {
      where.push('dp.department_id = ?');
      params.push(Number(department_id));
    }
    const doctors = db.all(
      `SELECT dp.id, dp.doctor_code, dp.department_id, dp.branch_id, dp.specialty_id,
              dp.qualification, dp.experience_years, dp.consultation_fee, dp.availability_status,
              dp.slot_minutes, u.id as user_id, u.full_name,
              d.name as department_name, s.name as specialty_name, b.name as branch_name,
              COALESCE(dcs.offers_audio, 1) as offers_audio,
              COALESCE(dcs.offers_video, 1) as offers_video,
              COALESCE(dcs.fee_audio, MAX(25, ROUND(dp.consultation_fee * 0.8))) as fee_audio,
              COALESCE(dcs.fee_video, MAX(35, ROUND(dp.consultation_fee * 1.1))) as fee_video,
              COALESCE(dcs.fee_in_person, dp.consultation_fee) as fee_in_person
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       JOIN departments d ON d.id = dp.department_id
       JOIN specialties s ON s.id = dp.specialty_id
       JOIN branches b ON b.id = dp.branch_id
       LEFT JOIN doctor_consultation_settings dcs ON dcs.doctor_id = dp.id
       WHERE ${where.join(' AND ')}
       ORDER BY u.full_name ASC`,
      params
    );
    res.json({ doctors });
  }));

  router.put('/doctor-settings', asyncHandler(async (req, res) => {
    const doctorId = req.user.role === 'doctor'
      ? req.user.doctor_id
      : Number(req.body.doctor_id);
    if (!doctorId) throw new AppError(400, 'Doctor profile is required.');
    if (!['doctor', 'admin', 'department_admin'].includes(req.user.role)) {
      throw new AppError(403, 'Not authorized to update doctor consultation settings.');
    }

    const offersAudio = req.body.offers_audio ? 1 : 0;
    const offersVideo = req.body.offers_video ? 1 : 0;
    const feeAudio = Math.max(0, Number(req.body.fee_audio ?? 40));
    const feeVideo = Math.max(0, Number(req.body.fee_video ?? 60));
    const feeInPerson = Math.max(0, Number(req.body.fee_in_person ?? 50));

    db.run(
      `INSERT INTO doctor_consultation_settings (doctor_id, offers_audio, offers_video, fee_audio, fee_video, fee_in_person)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(doctor_id) DO UPDATE SET
         offers_audio = excluded.offers_audio,
         offers_video = excluded.offers_video,
         fee_audio = excluded.fee_audio,
         fee_video = excluded.fee_video,
         fee_in_person = excluded.fee_in_person,
         updated_at = datetime('now')`,
      [doctorId, offersAudio, offersVideo, feeAudio, feeVideo, feeInPerson]
    );
    const settings = db.get('SELECT * FROM doctor_consultation_settings WHERE doctor_id = ?', [doctorId]);
    res.json({ settings });
  }));

  router.get('/slots', asyncHandler(async (req, res) => {
    expireStaleSlotHolds(db, broker);
    const doctorId = Number(req.query.doctor_id);
    const dateStr = String(req.query.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!doctorId) throw new AppError(400, 'doctor_id is required.');

    const doc = db.get('SELECT id, slot_minutes, availability_status FROM doctor_profiles WHERE id = ? AND is_active = 1', [doctorId]);
    if (!doc) throw new AppError(404, 'Doctor not found.');

    if (['Unavailable', 'On Leave', 'Off Duty', 'Inactive'].includes(doc.availability_status)) {
      return res.json({ date: dateStr, doctorId, slotMinutes: 30, slots: [], unavailableReason: doc.availability_status, serverNow: new Date().toISOString() });
    }

    const slotMinutes = Number(doc.slot_minutes || 30);
    const existing = db.all(
      `SELECT slot_start, appointment_time, status
       FROM appointments
       WHERE doctor_id = ?
         AND (appointment_date = ? OR substr(slot_start, 1, 10) = ?)
         AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
      [doctorId, dateStr, dateStr]
    );
    const activeHolds = db.all(
      `SELECT slot_start
       FROM slot_holds
       WHERE doctor_id = ?
         AND substr(slot_start, 1, 10) = ?
         AND status = 'Active'
         AND datetime(expires_at) > datetime(?)`,
      [doctorId, dateStr, new Date().toISOString()]
    );

    const bookedTimes = new Set(
      [...existing, ...activeHolds].flatMap((row) => {
        const items = [];
        if (row.appointment_time) items.push(row.appointment_time.slice(0, 5));
        if (row.slot_start) items.push(new Date(row.slot_start).toISOString().slice(11, 16));
        return items;
      })
    );

    const nowMs = Date.now();
    const slots = [];
    for (let mins = 9 * 60; mins < 17 * 60; mins += slotMinutes) {
      const hh = String(Math.floor(mins / 60)).padStart(2, '0');
      const mm = String(mins % 60).padStart(2, '0');
      const timeLabel = `${hh}:${mm}`;
      const startIso = new Date(`${dateStr}T${timeLabel}:00.000Z`).toISOString();
      const endIso = new Date(new Date(startIso).getTime() + slotMinutes * 60 * 1000).toISOString();
      const isPast = new Date(startIso).getTime() < nowMs;
      slots.push({
        label: timeLabel,
        slot_start: startIso,
        slot_end: endIso,
        is_booked: bookedTimes.has(timeLabel) || isPast,
        is_past: isPast,
      });
    }
    res.json({ date: dateStr, doctorId, slotMinutes, slots, serverNow: new Date().toISOString() });
  }));

  router.post(
    '/holds',
    [
      body('doctor_id').isInt().withMessage('Doctor selection is required.'),
      body('consultation_type').isIn(TELECONSULT_TYPES).withMessage('Valid consultation type is required.'),
      body('slot_start').notEmpty().withMessage('Slot start time is required.'),
      body('health_issue').trim().notEmpty().isLength({ max: 500 }).withMessage('Short health issue description is required.'),
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      expireStaleSlotHolds(db, broker);
      if (req.user.role === 'doctor') {
        throw new AppError(403, 'Doctors are not permitted to create slot holds.');
      }
      const doctorId = Number(req.body.doctor_id);
      const consultationType = String(req.body.consultation_type);
      const slotStartIso = normalizeIsoSlot(req.body.slot_start);
      const slotEndIso = normalizeIsoSlot(req.body.slot_end) ||
        (slotStartIso ? new Date(new Date(slotStartIso).getTime() + 30 * 60 * 1000).toISOString() : null);
      const healthIssue = String(req.body.health_issue || '').trim();
      const consentGiven = Boolean(req.body.consent_given);
      if (!slotStartIso || !slotEndIso || new Date(slotEndIso) <= new Date(slotStartIso)) {
        throw new AppError(400, 'Invalid consultation time slot.');
      }
      if (new Date(slotStartIso).getTime() < Date.now() - 60000) {
        throw new AppError(400, 'Cannot hold an appointment slot in the past.');
      }
      let patientId = req.body.patient_id ? Number(req.body.patient_id) : null;
      if (req.user.role === 'patient') patientId = req.user.patient_id;
      else if (!['admin', 'receptionist'].includes(req.user.role)) {
        throw new AppError(403, 'Not authorized to hold appointment slots.');
      }
      if (!patientId) throw new AppError(400, 'Patient profile is required.');

      const holdMinutes = Math.max(1, getPolicyHours(db, 'SLOT_HOLD_MINUTES', 10));
      const expiresAtIso = new Date(Date.now() + holdMinutes * 60 * 1000).toISOString();
      const holdRef = `HLD-${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;

      const created = db.transaction(() => {
        const doc = db.get(
          `SELECT dp.*, u.id as doctor_user_id, u.full_name as doctor_name,
                  COALESCE(dcs.offers_audio, 1) as offers_audio,
                  COALESCE(dcs.offers_video, 1) as offers_video,
                  COALESCE(dcs.fee_audio, MAX(25, ROUND(dp.consultation_fee * 0.8))) as fee_audio,
                  COALESCE(dcs.fee_video, MAX(35, ROUND(dp.consultation_fee * 1.1))) as fee_video,
                  COALESCE(dcs.fee_in_person, dp.consultation_fee) as fee_in_person
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           LEFT JOIN doctor_consultation_settings dcs ON dcs.doctor_id = dp.id
           WHERE dp.id = ? AND dp.is_active = 1`,
          [doctorId]
        );
        if (!doc) throw new AppError(404, 'Selected doctor is unavailable.');
        if (consultationType === 'audio' && !doc.offers_audio) throw new AppError(400, 'Selected doctor does not offer Audio consultations.');
        if (consultationType === 'video' && !doc.offers_video) throw new AppError(400, 'Selected doctor does not offer Video consultations.');

        const { dateStr, timeStr } = extractDateTimeParts(slotStartIso);
        const existingAppt = db.get(
          `SELECT id FROM appointments
           WHERE doctor_id = ?
             AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
             AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
          [doctorId, slotStartIso, dateStr, timeStr]
        );
        if (existingAppt) throw new AppError(409, 'This slot is already taken or held by another patient.');

        const activeHold = db.get(
          `SELECT id FROM slot_holds
           WHERE doctor_id = ? AND slot_start = ? AND status = 'Active' AND datetime(expires_at) > datetime(?)`,
          [doctorId, slotStartIso, new Date().toISOString()]
        );
        if (activeHold) throw new AppError(409, 'This slot is temporarily held while another patient completes payment.');

        const fee =
          consultationType === 'audio'
            ? Number(doc.fee_audio)
            : consultationType === 'video'
            ? Number(doc.fee_video)
            : Number(doc.fee_in_person);

        const ref = `TC-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
        const roomId = crypto.randomUUID();
        const visitType = consultationType === 'audio' ? 'Audio Teleconsult' : consultationType === 'video' ? 'Video Teleconsult' : 'In-Person';

        const aptInfo = db.run(
          `INSERT INTO appointments (
             appointment_ref, patient_id, doctor_id, branch_id, department_id,
             appointment_date, appointment_time, visit_type, reason, fee, status, created_by,
             consultation_type, room_id, health_issue, slot_start, slot_end, consent_given,
             attachments_json, hold_ref, payment_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'Pending')`,
          [
            ref, patientId, doctorId, doc.branch_id, doc.department_id,
            dateStr, timeStr, visitType, healthIssue, fee, req.user.id,
            consultationType, roomId, healthIssue, slotStartIso, slotEndIso,
            consentGiven || ['audio', 'video'].includes(consultationType) ? 1 : 0,
            holdRef
          ]
        );

        const suffix = `${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
        const invInfo = db.run(
          `INSERT INTO invoices (
             invoice_number, patient_id, branch_id, description,
             consultation_charges, lab_charges, pharmacy_charges, admission_charges,
             discount, tax, total_amount, paid_amount, balance_due, status, created_by
           ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, ?, 0, ?, 'Pending', ?)`,
          [`INV-${new Date().getFullYear()}-${suffix}`, patientId, doc.branch_id, `${visitType} with Dr. ${doc.doctor_name} (${ref})`, fee, fee, fee, req.user.id]
        );
        db.run(
          `INSERT INTO invoice_items (invoice_id, category, description, quantity, unit_price, line_total)
           VALUES (?, 'consultation', ?, 1, ?, ?)`,
          [invInfo.lastInsertRowid, `${visitType} (${ref})`, fee, fee]
        );
        const payInfo = db.run(
          `INSERT INTO payments (
             payment_ref, receipt_number, invoice_id, patient_id, amount, method, payment_method,
             bill_type, description, is_simulated, status, recorded_by, created_by, paid_at
           ) VALUES (?, ?, ?, ?, ?, 'UPI QR', 'UPI QR', 'consultation', ?, 0, 'pending', ?, ?, '')`,
          [`BILL-${suffix}`, `PEND-${suffix}`, invInfo.lastInsertRowid, patientId, fee, `${visitType} (${ref})`, req.user.id, req.user.id]
        );

        db.run(
          `INSERT INTO slot_holds (hold_ref, doctor_id, patient_id, slot_start, slot_end, appointment_id, bill_id, status, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
          [holdRef, doctorId, patientId, slotStartIso, slotEndIso, aptInfo.lastInsertRowid, payInfo.lastInsertRowid, expiresAtIso]
        );

        return { appointmentId: aptInfo.lastInsertRowid, billId: payInfo.lastInsertRowid, fee };
      })();

      const hold = db.get('SELECT * FROM slot_holds WHERE hold_ref = ?', [holdRef]);
      const appointment = db.get(
        `SELECT ${buildAppointmentSelectFields(false)}
         FROM appointments a
         JOIN patient_profiles p ON p.id = a.patient_id
         JOIN users pu ON pu.id = p.user_id
         JOIN doctor_profiles doc ON doc.id = a.doctor_id
         JOIN users du ON du.id = doc.user_id
         JOIN specialties s ON s.id = doc.specialty_id
         JOIN departments d ON d.id = a.department_id
         JOIN branches b ON b.id = a.branch_id
         LEFT JOIN consultation_notes cn ON cn.appointment_id = a.id
         WHERE a.id = ?`,
        [created.appointmentId]
      );
      res.status(201).json({ hold, appointment, billId: created.billId });
    })
  );

  router.delete('/holds/:ref', asyncHandler(async (req, res) => {
    const hold = db.get('SELECT * FROM slot_holds WHERE hold_ref = ?', [req.params.ref]);
    if (!hold) throw new AppError(404, 'Slot hold not found.');
    if (req.user.role === 'patient' && hold.patient_id !== req.user.patient_id) {
      throw new AppError(403, 'Not authorized to release this slot hold.');
    }
    db.transaction(() => {
      db.run(`UPDATE slot_holds SET status = 'Released', released_at = datetime('now') WHERE id = ?`, [hold.id]);
      if (hold.appointment_id) {
        db.run(`DELETE FROM appointments WHERE id = ? AND lower(status) = 'pending_payment'`, [hold.appointment_id]);
      }
    })();
    res.json({ released: true, hold_ref: hold.hold_ref });
  }));

  router.post('/appointments/:id/confirm-payment', asyncHandler(async (req, res) => {
    const aptId = Number(req.params.id);
    const apt = db.get('SELECT * FROM appointments WHERE id = ?', [aptId]);
    if (!apt) throw new AppError(404, 'Appointment not found.');
    if (req.user.role === 'patient' && apt.patient_id !== req.user.patient_id) {
      throw new AppError(403, 'Not authorized.');
    }
    const hold = apt.hold_ref ? db.get('SELECT * FROM slot_holds WHERE hold_ref = ?', [apt.hold_ref]) : null;
    if (hold && hold.status === 'Expired') {
      const taken = db.get(
        `SELECT id FROM appointments
         WHERE doctor_id = ? AND id != ?
           AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
           AND lower(status) NOT IN ('cancelled', 'rescheduled', 'pending_payment')`,
        [apt.doctor_id, apt.id, apt.slot_start, apt.appointment_date, apt.appointment_time]
      );
      if (taken) {
        if (hold.bill_id) {
          db.run(`UPDATE payments SET late_payment_refund_needed = 1, verification_notes = 'Late payment after hold expiry' WHERE id = ?`, [hold.bill_id]);
        }
        return res.status(409).json({
          error: 'Slot hold expired and the slot was booked by another patient. A refund flag has been raised.',
          refundNeeded: true
        });
      }
    }

    db.transaction(() => {
      db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
      if (hold) {
        db.run(`UPDATE slot_holds SET status = 'Converted', released_at = datetime('now') WHERE id = ?`, [hold.id]);
        if (hold.bill_id) {
          const bill = db.get('SELECT * FROM payments WHERE id = ?', [hold.bill_id]);
          if (bill && String(bill.status).toLowerCase() !== 'paid') {
            db.run(
              `UPDATE payments SET status = 'paid', paid_at = datetime('now'), verified_at = datetime('now'), verification_notes = 'Slot checkout completed' WHERE id = ?`,
              [bill.id]
            );
            db.run(`UPDATE invoices SET paid_amount = total_amount, balance_due = 0, status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [bill.invoice_id]);
          }
        }
      }
    })();

    const updated = db.get('SELECT * FROM appointments WHERE id = ?', [apt.id]);
    res.json({ appointment: updated });
  }));

  router.get('/appointments', asyncHandler(async (req, res) => {
    const where = ['1=1'];
    const params = [];

    if (req.user.role === 'patient') {
      where.push('a.patient_id = ?');
      params.push(req.user.patient_id);
    } else if (req.user.role === 'doctor') {
      where.push('a.doctor_id = ?');
      params.push(req.user.doctor_id);
    } else if (req.user.role === 'department_admin') {
      where.push('a.department_id = ?');
      params.push(req.user.department_id);
    } else if (!['admin', 'receptionist', 'nurse', 'case_manager'].includes(req.user.role)) {
      throw new AppError(403, 'Not authorized to view appointments.');
    }

    if (req.query.consultation_type) {
      where.push('a.consultation_type = ?');
      params.push(String(req.query.consultation_type));
    }

    const appointments = db.all(
      `SELECT ${buildAppointmentSelectFields(true)}
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN users pu ON pu.id = p.user_id
       JOIN doctor_profiles doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN specialties s ON s.id = doc.specialty_id
       JOIN departments d ON d.id = a.department_id
       JOIN branches b ON b.id = a.branch_id
       LEFT JOIN consultation_notes cn ON cn.appointment_id = a.id
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(a.slot_start, a.appointment_date || 'T' || a.appointment_time) DESC
       LIMIT 200`,
      params
    );

    const sanitized = appointments.map((row) => {
      const canSeeNotes =
        req.user.role === 'doctor' ||
        req.user.role === 'admin' ||
        (req.user.role === 'patient' && row.patient_id === req.user.patient_id);
      if (!canSeeNotes) {
        delete row.note_diagnosis;
        delete row.note_body;
        delete row.note_prescription;
        delete row.note_follow_up_date;
      }
      return row;
    });

    let hasConsent = false;
    if (req.user.role === 'patient' && req.user.patient_id) {
      const prior = db.get(
        `SELECT id FROM appointments WHERE patient_id = ? AND consent_given = 1 LIMIT 1`,
        [req.user.patient_id]
      );
      const consentRec = db.get(
        `SELECT id FROM patient_consents WHERE patient_id = ? AND consent_type = 'teleconsultation' AND accepted = 1 LIMIT 1`,
        [req.user.patient_id]
      );
      hasConsent = Boolean(prior || consentRec);
    }

    res.json({
      appointments: sanitized,
      hasConsent,
      serverNow: new Date().toISOString(),
    });
  }));

  router.get('/appointments/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const apt = db.get(
      `SELECT ${buildAppointmentSelectFields(true)}
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN users pu ON pu.id = p.user_id
       JOIN doctor_profiles doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN specialties s ON s.id = doc.specialty_id
       JOIN departments d ON d.id = a.department_id
       JOIN branches b ON b.id = a.branch_id
       LEFT JOIN consultation_notes cn ON cn.appointment_id = a.id
       WHERE a.id = ?`,
      [id]
    );
    if (!apt) throw new AppError(404, 'Appointment not found.');

    const isOwnerPatient = req.user.role === 'patient' && apt.patient_id === req.user.patient_id;
    const isAssignedDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    const isAdminOrDesk = ['admin', 'receptionist'].includes(req.user.role) ||
      (req.user.role === 'department_admin' && apt.department_id === req.user.department_id);

    if (!isOwnerPatient && !isAssignedDoctor && !isAdminOrDesk) {
      throw new AppError(403, 'You are not authorized to access this appointment.');
    }

    res.json({ appointment: apt, serverNow: new Date().toISOString() });
  }));

  router.post(
    '/appointments',
    [
      body('doctor_id').isInt().withMessage('Doctor selection is required.'),
      body('consultation_type').isIn(TELECONSULT_TYPES).withMessage('Valid consultation type is required.'),
      body('slot_start').notEmpty().withMessage('Slot start time is required.'),
      body('health_issue').trim().notEmpty().isLength({ max: 500 }).withMessage('Short health issue description is required.'),
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const doctorId = Number(req.body.doctor_id);
      const consultationType = String(req.body.consultation_type);
      const slotStartIso = normalizeIsoSlot(req.body.slot_start);
      const slotEndIso = normalizeIsoSlot(req.body.slot_end) ||
        (slotStartIso ? new Date(new Date(slotStartIso).getTime() + 30 * 60 * 1000).toISOString() : null);
      const healthIssue = String(req.body.health_issue || '').trim();
      const consentGiven = Boolean(req.body.consent_given);

      if (!slotStartIso || !slotEndIso || new Date(slotEndIso) <= new Date(slotStartIso)) {
        throw new AppError(400, 'Invalid consultation time slot.');
      }

      if (req.user.role === 'doctor') {
        throw new AppError(403, 'Doctors are not permitted to create appointments.');
      }

      const nowMs = Date.now();
      if (new Date(slotStartIso).getTime() < nowMs - 60000) {
        throw new AppError(400, 'Cannot book an appointment slot in the past.');
      }

      let patientId = req.body.patient_id ? Number(req.body.patient_id) : null;
      if (req.user.role === 'patient') {
        patientId = req.user.patient_id;
      } else if (!['admin', 'receptionist'].includes(req.user.role)) {
        throw new AppError(403, 'Not authorized to book consultations.');
      }
      if (!patientId) throw new AppError(400, 'Patient profile is required.');

      const attachmentsJson = JSON.stringify(Array.isArray(req.body.attachments) ? req.body.attachments : []);

      const result = db.transaction(() => {
        const doc = db.get(
          `SELECT dp.*, u.id as doctor_user_id, u.full_name as doctor_name,
                  COALESCE(dcs.offers_audio, 1) as offers_audio,
                  COALESCE(dcs.offers_video, 1) as offers_video,
                  COALESCE(dcs.fee_audio, MAX(25, ROUND(dp.consultation_fee * 0.8))) as fee_audio,
                  COALESCE(dcs.fee_video, MAX(35, ROUND(dp.consultation_fee * 1.1))) as fee_video,
                  COALESCE(dcs.fee_in_person, dp.consultation_fee) as fee_in_person
           FROM doctor_profiles dp
           JOIN users u ON u.id = dp.user_id
           LEFT JOIN doctor_consultation_settings dcs ON dcs.doctor_id = dp.id
           WHERE dp.id = ? AND dp.is_active = 1`,
          [doctorId]
        );
        if (!doc) throw new AppError(404, 'Selected doctor is unavailable.');

        if (consultationType === 'audio' && !doc.offers_audio) {
          throw new AppError(400, 'Selected doctor does not offer Audio consultations.');
        }
        if (consultationType === 'video' && !doc.offers_video) {
          throw new AppError(400, 'Selected doctor does not offer Video consultations.');
        }

        if (['audio', 'video'].includes(consultationType)) {
          const priorConsent = db.get(
            `SELECT id FROM appointments WHERE patient_id = ? AND consent_given = 1 LIMIT 1`,
            [patientId]
          );
          const storedConsent = db.get(
            `SELECT id FROM patient_consents WHERE patient_id = ? AND consent_type = 'teleconsultation' AND accepted = 1 LIMIT 1`,
            [patientId]
          );
          if (!priorConsent && !storedConsent && !consentGiven) {
            throw new AppError(400, 'Teleconsultation consent is required before booking your first online session.');
          }
        }

        const { dateStr, timeStr } = extractDateTimeParts(slotStartIso);

        const patientConflict = db.get(
          `SELECT id FROM appointments
           WHERE patient_id = ?
             AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
             AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
          [patientId, slotStartIso, dateStr, timeStr]
        );
        if (patientConflict) {
          throw new AppError(409, 'You already have another appointment booked at this time.');
        }

        const existingConflict = db.get(
          `SELECT id FROM appointments
           WHERE doctor_id = ?
             AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
             AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
          [doctorId, slotStartIso, dateStr, timeStr]
        );
        if (existingConflict) {
          throw new AppError(409, 'This slot was just taken, please pick another.');
        }

        const fee =
          consultationType === 'audio'
            ? Number(doc.fee_audio)
            : consultationType === 'video'
            ? Number(doc.fee_video)
            : Number(doc.fee_in_person);

        const ref = `TC-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
        const roomId = crypto.randomUUID();
        const visitType =
          consultationType === 'audio'
            ? 'Audio Teleconsult'
            : consultationType === 'video'
            ? 'Video Teleconsult'
            : 'In-Person';

        let insertRes;
        try {
          insertRes = db.run(
            `INSERT INTO appointments (
               appointment_ref, patient_id, doctor_id, branch_id, department_id,
               appointment_date, appointment_time, visit_type, reason, fee, status, created_by,
               consultation_type, room_id, health_issue, slot_start, slot_end, consent_given,
               attachments_json, last_reminder_sent_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
            [
              ref,
              patientId,
              doctorId,
              doc.branch_id,
              doc.department_id,
              dateStr,
              timeStr,
              visitType,
              healthIssue,
              fee,
              req.user.id,
              consultationType,
              roomId,
              healthIssue,
              slotStartIso,
              slotEndIso,
              consentGiven || ['audio', 'video'].includes(consultationType) ? 1 : 0,
              attachmentsJson,
            ]
          );
        } catch (err) {
          if (String(err?.message || '').includes('UNIQUE')) {
            throw new AppError(409, 'This slot was just taken, please pick another.');
          }
          throw err;
        }

        if (consentGiven && ['audio', 'video'].includes(consultationType)) {
          const hasStored = db.get(
            `SELECT id FROM patient_consents WHERE patient_id = ? AND consent_type = 'teleconsultation'`,
            [patientId]
          );
          if (!hasStored) {
            db.run(
              `INSERT INTO patient_consents (patient_id, consent_type, accepted, consent_text, consent_version)
               VALUES (?, 'teleconsultation', 1, 'I consent to audio/video teleconsultation with CareLine HMS.', 'v1.0')`,
              [patientId]
            );
          }
        }

        return { appointmentId: insertRes.lastInsertRowid, doc, ref };
      })();

      createNotification(db, broker, {
        userId: result.doc.doctor_user_id,
        title: 'New Consultation Request',
        message: `New ${consultationType} consultation request (${result.ref}) is awaiting confirmation.`,
        category: 'info',
        link: '/doctor/queue',
        eventType: 'appointment:created',
      });

      const created = db.get(
        `SELECT ${buildAppointmentSelectFields(false)}
         FROM appointments a
         JOIN patient_profiles p ON p.id = a.patient_id
         JOIN users pu ON pu.id = p.user_id
         JOIN doctor_profiles doc ON doc.id = a.doctor_id
         JOIN users du ON du.id = doc.user_id
         JOIN specialties s ON s.id = doc.specialty_id
         JOIN departments d ON d.id = a.department_id
         JOIN branches b ON b.id = a.branch_id
         LEFT JOIN consultation_notes cn ON cn.appointment_id = a.id
         WHERE a.id = ?`,
        [result.appointmentId]
      );
      res.status(201).json({ appointment: created });
    })
  );

  router.patch('/appointments/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const { status, slot_start, slot_end } = req.body;

    const apt = db.get(
      `SELECT a.*, p.user_id as patient_user_id, doc.user_id as doctor_user_id
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN doctor_profiles doc ON doc.id = a.doctor_id
       WHERE a.id = ?`,
      [id]
    );
    if (!apt) throw new AppError(404, 'Appointment not found.');

    const isPatient = req.user.role === 'patient' && apt.patient_id === req.user.patient_id;
    const isAssignedDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    const isAdminOrDesk = ['admin', 'receptionist'].includes(req.user.role) ||
      (req.user.role === 'department_admin' && apt.department_id === req.user.department_id);

    if (!isPatient && !isAssignedDoctor && !isAdminOrDesk) {
      throw new AppError(403, 'You are not authorized to modify this appointment.');
    }

    const currentLower = String(apt.status || '').toLowerCase();

    if (isPatient && (slot_start || status === 'cancelled')) {
      const actionType = slot_start ? 'reschedule' : 'cancel';
      const policyKey = slot_start ? 'APPOINTMENT_RESCHEDULE_WINDOW_HOURS' : 'APPOINTMENT_CANCEL_WINDOW_HOURS';
      const windowHours = getPolicyHours(db, policyKey, 2);
      const currentSlotIso = apt.slot_start || (apt.appointment_date && apt.appointment_time ? `${apt.appointment_date}T${apt.appointment_time.slice(0, 5)}:00.000Z` : null);
      if (currentSlotIso && windowHours > 0) {
        const hoursUntil = (new Date(currentSlotIso).getTime() - Date.now()) / (3600 * 1000);
        if (Number.isFinite(hoursUntil) && hoursUntil > 0 && hoursUntil < windowHours) {
          throw new AppError(400, `Patients cannot ${actionType} within ${windowHours} hour(s) of the scheduled appointment time.`);
        }
      }
    }

    // 1) Reschedule request (supported for patient, doctor, and admin/desk)
    if (slot_start) {
      if (!['pending', 'confirmed', 'booked', 'pending_payment'].includes(currentLower)) {
        throw new AppError(409, `Cannot reschedule an appointment in "${apt.status}" status.`);
      }

      const nextStart = normalizeIsoSlot(slot_start);
      const nextEnd = normalizeIsoSlot(slot_end) ||
        (nextStart ? new Date(new Date(nextStart).getTime() + 30 * 60 * 1000).toISOString() : null);
      if (!nextStart || !nextEnd || new Date(nextEnd) <= new Date(nextStart)) {
        throw new AppError(400, 'Invalid reschedule slot.');
      }

      const nowMs = Date.now();
      if (new Date(nextStart).getTime() < nowMs - 60000) {
        throw new AppError(400, 'Cannot reschedule an appointment slot in the past.');
      }

      const { dateStr, timeStr } = extractDateTimeParts(nextStart);

      // Check conflict on doctor's schedule
      const doctorConflict = db.get(
        `SELECT id FROM appointments
         WHERE doctor_id = ? AND id != ?
           AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
           AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
        [apt.doctor_id, apt.id, nextStart, dateStr, timeStr]
      );
      if (doctorConflict) throw new AppError(409, 'This slot was just taken, please pick another.');

      // Check conflict on patient's schedule
      const patientConflict = db.get(
        `SELECT id FROM appointments
         WHERE patient_id = ? AND id != ?
           AND (slot_start = ? OR (appointment_date = ? AND appointment_time = ?))
           AND lower(status) NOT IN ('cancelled', 'rescheduled')`,
        [apt.patient_id, apt.id, nextStart, dateStr, timeStr]
      );
      if (patientConflict) throw new AppError(409, 'You already have another appointment booked at this time.');

      try {
        db.run(
          `UPDATE appointments
           SET slot_start = ?, slot_end = ?, appointment_date = ?, appointment_time = ?,
               status = ?, last_reminder_sent_at = NULL, updated_at = datetime('now')
           WHERE id = ?`,
          [nextStart, nextEnd, dateStr, timeStr, status || 'confirmed', apt.id]
        );
      } catch (err) {
        if (String(err?.message || '').includes('UNIQUE')) {
          throw new AppError(409, 'This slot was just taken, please pick another.');
        }
        throw err;
      }

      // Reset and replace existing reminders for this rescheduled appointment
      db.run('DELETE FROM reminders_sent WHERE appointment_id = ?', [apt.id]);

      // Cross-party in-app notifications
      if (isPatient) {
        createNotification(db, broker, {
          userId: apt.doctor_user_id,
          title: 'Appointment Rescheduled',
          message: `Patient rescheduled consultation ${apt.appointment_ref} to ${dateStr} at ${timeStr} UTC.`,
          category: 'info',
          link: '/doctor/queue',
          eventType: 'appointment:updated',
        });
        createNotification(db, broker, {
          userId: apt.patient_user_id,
          title: 'Appointment Rescheduled',
          message: `Your consultation ${apt.appointment_ref} was rescheduled to ${dateStr} at ${timeStr} UTC.`,
          category: 'info',
          link: '/appointments',
          eventType: 'appointment:updated',
        });
      } else {
        createNotification(db, broker, {
          userId: apt.patient_user_id,
          title: 'Appointment Rescheduled',
          message: `Consultation ${apt.appointment_ref} was rescheduled to ${dateStr} at ${timeStr} UTC.`,
          category: 'info',
          link: '/appointments',
          eventType: 'appointment:updated',
        });
        createNotification(db, broker, {
          userId: apt.doctor_user_id,
          title: 'Appointment Rescheduled',
          message: `Consultation ${apt.appointment_ref} rescheduled for ${dateStr} at ${timeStr} UTC.`,
          category: 'info',
          link: '/doctor/queue',
          eventType: 'appointment:updated',
        });
      }
    } else if (status === 'cancelled') {
      // 2) Cancellation request (patient, doctor, admin)
      if (!['pending', 'confirmed', 'booked', 'pending_payment'].includes(currentLower)) {
        throw new AppError(409, `Cannot cancel an appointment in "${apt.status}" status.`);
      }

      db.run(`UPDATE appointments SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
      // Remove pending reminders on cancellation
      db.run('DELETE FROM reminders_sent WHERE appointment_id = ?', [apt.id]);

      if (isPatient) {
        createNotification(db, broker, {
          userId: apt.doctor_user_id,
          title: 'Appointment Cancelled',
          message: `Patient cancelled consultation ${apt.appointment_ref}.`,
          category: 'warning',
          link: '/doctor/queue',
          eventType: 'appointment:updated',
        });
        createNotification(db, broker, {
          userId: apt.patient_user_id,
          title: 'Appointment Cancelled',
          message: `Your consultation ${apt.appointment_ref} has been cancelled.`,
          category: 'info',
          link: '/appointments',
          eventType: 'appointment:updated',
        });
      } else {
        createNotification(db, broker, {
          userId: apt.patient_user_id,
          title: 'Appointment Cancelled',
          message: `Your consultation (${apt.appointment_ref}) was cancelled by the clinic.`,
          category: 'warning',
          link: '/appointments',
          eventType: 'appointment:updated',
        });
        createNotification(db, broker, {
          userId: apt.doctor_user_id,
          title: 'Appointment Cancelled',
          message: `Consultation (${apt.appointment_ref}) cancelled.`,
          category: 'info',
          link: '/doctor/queue',
          eventType: 'appointment:updated',
        });
      }
    } else {
      // 3) Status update by Doctor / Admin / Front Desk
      if (isPatient) {
        throw new AppError(403, 'Patients may only cancel or reschedule pending or confirmed appointments.');
      }
      const allowedTargets = ['pending', 'confirmed', 'cancelled'];
      if (!allowedTargets.includes(String(status))) {
        throw new AppError(400, 'Invalid status transition.');
      }
      db.run(`UPDATE appointments SET status = ?, updated_at = datetime('now') WHERE id = ?`, [status, apt.id]);
      const title = status === 'confirmed' ? 'Appointment Confirmed' : status === 'cancelled' ? 'Appointment Cancelled' : 'Appointment Updated';
      const message =
        status === 'confirmed'
          ? `Your ${apt.consultation_type} consultation (${apt.appointment_ref}) is confirmed.`
          : status === 'cancelled'
          ? `Your consultation (${apt.appointment_ref}) was cancelled.`
          : `Your consultation (${apt.appointment_ref}) status changed to ${status}.`;
      createNotification(db, broker, {
        userId: apt.patient_user_id,
        title,
        message,
        category: status === 'cancelled' ? 'warning' : 'success',
        link: '/appointments',
        eventType: 'appointment:updated',
      });
    }

    const updated = db.get(
      `SELECT ${buildAppointmentSelectFields(true)}
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN users pu ON pu.id = p.user_id
       JOIN doctor_profiles doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN specialties s ON s.id = doc.specialty_id
       JOIN departments d ON d.id = a.department_id
       JOIN branches b ON b.id = a.branch_id
       LEFT JOIN consultation_notes cn ON cn.appointment_id = a.id
       WHERE a.id = ?`,
      [apt.id]
    );
    res.json({ appointment: updated });
  }));

  router.post('/appointments/:id/record-session', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const { record_session } = req.body;
    const apt = db.get('SELECT id, patient_id, doctor_id FROM appointments WHERE id = ?', [id]);
    if (!apt) throw new AppError(404, 'Appointment not found.');
    const isPatient = req.user.role === 'patient' && apt.patient_id === req.user.patient_id;
    const isDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    const isAdmin = ['admin', 'department_admin'].includes(req.user.role);
    if (!isPatient && !isDoctor && !isAdmin) {
      throw new AppError(403, 'Unauthorized to toggle session recording.');
    }
    const flag = record_session ? 1 : 0;
    db.run('UPDATE appointments SET record_session = ?, updated_at = datetime(\'now\') WHERE id = ?', [flag, id]);
    res.json({ ok: true, appointmentId: id, record_session: Boolean(flag) });
  }));

  router.post('/trigger-reminders', asyncHandler(async (_req, res) => {
    const result = processAppointmentReminders(db, broker);
    res.json({ ok: true, ...result });
  }));

  router.get('/appointments/:id/patient-summary', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const apt = db.get('SELECT id, patient_id, doctor_id FROM appointments WHERE id = ?', [id]);
    if (!apt) throw new AppError(404, 'Appointment not found.');
    const isAssignedDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    const isAdmin = req.user.role === 'admin';
    if (!isAssignedDoctor && !isAdmin) {
      throw new AppError(403, 'Only the assigned doctor may view patient clinical summary.');
    }

    const patient = db.get(
      `SELECT p.id, p.patient_code, p.dob, p.gender, p.blood_group, u.full_name
       FROM patient_profiles p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`,
      [apt.patient_id]
    );
    const history = db.all(
      `SELECT id, condition_name, diagnosed_year, status, notes
       FROM medical_history
       WHERE patient_id = ?
       ORDER BY id DESC
       LIMIT 15`,
      [apt.patient_id]
    );
    const allergies = db.all(
      `SELECT id, allergen, reaction, severity
       FROM allergies
       WHERE patient_id = ?
       ORDER BY id DESC`,
      [apt.patient_id]
    );
    const latestVitals = db.get(
      `SELECT blood_pressure, pulse, temperature, oxygen_saturation, created_at
       FROM patient_vitals
       WHERE patient_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [apt.patient_id]
    );

    res.json({
      summary: {
        patient_code: patient?.patient_code,
        full_name: patient?.full_name,
        age: computeAgeFromDob(patient?.dob),
        gender: patient?.gender,
        blood_group: patient?.blood_group,
        history,
        allergies,
        latestVitals,
      },
    });
  }));

  router.get('/appointments/:id/notes', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const apt = db.get('SELECT id, patient_id, doctor_id FROM appointments WHERE id = ?', [id]);
    if (!apt) throw new AppError(404, 'Appointment not found.');

    const isOwnerPatient = req.user.role === 'patient' && apt.patient_id === req.user.patient_id;
    const isAssignedDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    if (!isOwnerPatient && !isAssignedDoctor && req.user.role !== 'admin') {
      throw new AppError(403, 'You are not authorized to access notes for this appointment.');
    }

    const note = db.get('SELECT * FROM consultation_notes WHERE appointment_id = ?', [id]);
    res.json({ note: note || null });
  }));

  router.put('/appointments/:id/notes', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const apt = db.get('SELECT id, patient_id, doctor_id FROM appointments WHERE id = ?', [id]);
    if (!apt) throw new AppError(404, 'Appointment not found.');
    if (req.user.role !== 'doctor' || apt.doctor_id !== req.user.doctor_id) {
      throw new AppError(403, 'Only the assigned doctor may write consultation notes.');
    }

    const diagnosis = String(req.body.diagnosis || '').trim();
    const notes = String(req.body.notes || '').trim();
    const prescription = String(req.body.prescription || '').trim();
    const followUpDate = req.body.follow_up_date ? String(req.body.follow_up_date).trim() : null;

    db.run(
      `INSERT INTO consultation_notes (appointment_id, diagnosis, notes, prescription, follow_up_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(appointment_id) DO UPDATE SET
         diagnosis = excluded.diagnosis,
         notes = excluded.notes,
         prescription = excluded.prescription,
         follow_up_date = excluded.follow_up_date,
         updated_at = datetime('now')`,
      [id, diagnosis, notes, prescription, followUpDate, req.user.id]
    );
    const saved = db.get('SELECT * FROM consultation_notes WHERE appointment_id = ?', [id]);
    res.json({ note: saved });
  }));

  router.post('/join-consultation', asyncHandler(async (req, res) => {
    const appointmentId = Number(req.body?.appointment_id);
    if (!appointmentId) throw new AppError(400, 'appointment_id is required.');

    const apt = db.get(
      `SELECT a.id, a.appointment_ref, a.patient_id, a.doctor_id, a.consultation_type, a.room_id,
              a.status, a.slot_start, a.slot_end, a.started_at, a.doctor_waiting_notified,
              a.appointment_date, a.appointment_time, a.record_session,
              p.user_id as patient_user_id, doc.user_id as doctor_user_id
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       JOIN doctor_profiles doc ON doc.id = a.doctor_id
       WHERE a.id = ?`,
      [appointmentId]
    );
    if (!apt) throw new AppError(404, 'Appointment not found.');

    const isPatient = req.user.role === 'patient' && apt.patient_id === req.user.patient_id;
    const isDoctor = req.user.role === 'doctor' && apt.doctor_id === req.user.doctor_id;
    if (!isPatient && !isDoctor) {
      throw new AppError(403, 'You are not authorized to join this consultation.');
    }

    if (!['audio', 'video'].includes(apt.consultation_type)) {
      throw new AppError(400, 'In-person appointments do not have an online call room.');
    }

    const statusLower = String(apt.status || '').toLowerCase();
    if (!['confirmed', 'in_progress'].includes(statusLower)) {
      throw new AppError(409, `Cannot join a consultation with status "${apt.status}".`);
    }

    const slotStartIso = apt.slot_start || `${apt.appointment_date}T${apt.appointment_time}:00.000Z`;
    const slotEndIso = apt.slot_end || new Date(new Date(slotStartIso).getTime() + 30 * 60 * 1000).toISOString();
    const nowMs = Date.now();
    const slotStartMs = new Date(slotStartIso).getTime();
    const slotEndMs = new Date(slotEndIso).getTime();
    const windowOpenMs = slotStartMs - 10 * 60 * 1000;

    if (!Number.isFinite(slotStartMs) || !Number.isFinite(slotEndMs)) {
      throw new AppError(400, 'Invalid appointment time window.');
    }

    if (nowMs < windowOpenMs) {
      const minsRemaining = Math.ceil((windowOpenMs - nowMs) / 60000);
      return res.status(403).json({
        error: `Call room opens 10 minutes before your slot (in ${minsRemaining} min).`,
        code: 'WINDOW_NOT_OPEN',
        serverNow: new Date(nowMs).toISOString(),
      });
    }

    if (nowMs > slotEndMs) {
      return res.status(403).json({
        error: 'This consultation time window has already ended.',
        code: 'WINDOW_ENDED',
        serverNow: new Date(nowMs).toISOString(),
      });
    }

    const isFirstJoin = !apt.started_at || statusLower === 'confirmed';
    const startedAt = apt.started_at || new Date(nowMs).toISOString();
    const roomId = apt.room_id || crypto.randomUUID();
    if (!apt.room_id) {
      db.run('UPDATE appointments SET room_id = ? WHERE id = ?', [roomId, apt.id]);
    }

    if (isFirstJoin) {
      db.run(
        `UPDATE appointments
         SET status = 'in_progress', started_at = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [startedAt, apt.id]
      );
    }

    if (isDoctor && !apt.doctor_waiting_notified) {
      db.run('UPDATE appointments SET doctor_waiting_notified = 1 WHERE id = ?', [apt.id]);
      createNotification(db, broker, {
        userId: apt.patient_user_id,
        title: 'Doctor is waiting',
        message: `Your doctor has joined teleconsultation ${apt.appointment_ref} and is waiting for you.`,
        category: 'success',
        link: `/appointments/${apt.id}/precall`,
        eventType: 'teleconsult:doctor_waiting',
      });
    }

    const roomName = deriveRoomName(roomId, apt.id, roomSecret);
    return res.json({
      roomName,
      jitsiDomain: process.env.VITE_JITSI_DOMAIN || 'meet.jit.si',
      consultationType: apt.consultation_type,
      role: isDoctor ? 'doctor' : 'patient',
      displayName: req.user.full_name || (isDoctor ? 'Attending Physician' : 'Patient'),
      startedAt,
      slotStart: slotStartIso,
      slotEnd: slotEndIso,
      recordSession: Boolean(apt.record_session),
      serverNow: new Date(nowMs).toISOString(),
    });
  }));

  router.post('/end-consultation', asyncHandler(async (req, res) => {
    const appointmentId = Number(req.body?.appointment_id);
    if (!appointmentId) throw new AppError(400, 'appointment_id is required.');

    const apt = db.get(
      `SELECT a.id, a.appointment_ref, a.patient_id, a.doctor_id, a.status, a.started_at,
              a.record_session, p.user_id as patient_user_id
       FROM appointments a
       JOIN patient_profiles p ON p.id = a.patient_id
       WHERE a.id = ?`,
      [appointmentId]
    );
    if (!apt) throw new AppError(404, 'Appointment not found.');

    if (req.user.role !== 'doctor' || apt.doctor_id !== req.user.doctor_id) {
      throw new AppError(403, 'Only the assigned doctor can complete this consultation.');
    }

    const statusLower = String(apt.status || '').toLowerCase();
    if (!['in_progress', 'confirmed'].includes(statusLower)) {
      throw new AppError(409, `Cannot complete consultation from status "${apt.status}".`);
    }

    const note = db.get(
      'SELECT id, diagnosis, notes FROM consultation_notes WHERE appointment_id = ?',
      [apt.id]
    );
    if (!note || (!String(note.diagnosis || '').trim() && !String(note.notes || '').trim())) {
      throw new AppError(409, 'Please save clinical diagnosis and consultation notes before completing.');
    }

    const nowMs = Date.now();
    const endedAt = new Date(nowMs).toISOString();
    const startedMs = apt.started_at ? new Date(apt.started_at).getTime() : nowMs;
    const durationSeconds = Math.max(0, Math.floor((nowMs - startedMs) / 1000));

    db.run(
      `UPDATE appointments
       SET status = 'completed', ended_at = ?, duration_seconds = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [endedAt, durationSeconds, apt.id]
    );

    if (apt.record_session) {
      const recordingRef = `REC-${apt.appointment_ref}-${crypto.randomInt(1000, 9999)}`;
      const storagePath = `recordings/${apt.appointment_ref}.mp4`;
      db.run(
        `INSERT OR IGNORE INTO consultation_recordings (appointment_id, recording_ref, storage_path, duration_seconds, status)
         VALUES (?, ?, ?, ?, 'saved')`,
        [apt.id, recordingRef, storagePath, durationSeconds]
      );
    }

    createNotification(db, broker, {
      userId: apt.patient_user_id,
      title: 'Consultation Completed',
      message: `Consultation ${apt.appointment_ref} is complete. Notes and prescription are available.`,
      category: 'success',
      link: '/appointments',
      eventType: 'appointment:completed',
    });

    const updated = db.get(
      `SELECT id, appointment_ref, status, started_at, ended_at, duration_seconds, record_session
       FROM appointments WHERE id = ?`,
      [apt.id]
    );
    res.json({ ok: true, appointment: updated });
  }));

  return router;
}
