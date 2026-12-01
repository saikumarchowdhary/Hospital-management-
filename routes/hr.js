import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import express from 'express';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { requirePermission, requireRole } from '../middleware/roles.js';
import { isStrongPassword } from '../middleware/validation.js';
import { logAudit } from '../services/audit.js';
import { createNotification } from '../services/notifications.js';
import { normalizePhone } from '../services/phone.js';
import { validateAndRecordTransition } from '../services/workflow.js';

function timeToMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function daysBetweenInclusive(startDate, endDate) {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return null;
  return Math.round((e - s) / 86400000) + 1;
}

function ensureEmployeeLeaveBalances(db, employeeId, year = new Date().getFullYear()) {
  const types = db.all('SELECT name, annual_allowance FROM leave_types ORDER BY id ASC');
  for (const t of types) {
    db.run(
      `INSERT OR IGNORE INTO leave_balances (employee_id, leave_type, year, allocated_days, used_days)
       VALUES (?, ?, ?, ?, 0)`,
      [employeeId, t.name, year, Number(t.annual_allowance || 12)]
    );
  }
}

function assertNoShiftOverlap(db, employeeId, shiftDate, startTime, endTime, excludeShiftId = null) {
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  if (startMin === null || endMin === null || endMin <= startMin) {
    throw new AppError(400, 'Valid shift start_time and end_time (HH:MM, end after start) are required.');
  }
  const existing = db.all(
    `SELECT id, start_time, end_time, shift_name
     FROM shifts
     WHERE employee_id = ? AND shift_date = ? AND status != 'Cancelled'`,
    [employeeId, shiftDate]
  );
  for (const row of existing) {
    if (excludeShiftId && Number(row.id) === Number(excludeShiftId)) continue;
    const rStart = timeToMinutes(row.start_time);
    const rEnd = timeToMinutes(row.end_time);
    if (rStart !== null && rEnd !== null && startMin < rEnd && endMin > rStart) {
      throw new AppError(
        409,
        `Shift overlaps with an existing shift (${row.shift_name} ${row.start_time}-${row.end_time}) on ${shiftDate}.`
      );
    }
  }
}

export function createHrRouter(db, broker, authenticate, upload, uploadDir = null) {
  const router = express.Router();
  router.use(authenticate);

  const appUpload = upload
    ? upload.fields([
      { name: 'resume', maxCount: 1 },
      { name: 'certificate', maxCount: 1 }
    ])
    : (_req, _res, next) => next();

  // HR Overview Dashboard KPIs
  router.get('/dashboard', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const totalEmployees = db.get('SELECT COUNT(*) as c FROM employee_profiles').c;
    const activeEmployees = db.get("SELECT COUNT(*) as c FROM employee_profiles WHERE employment_status = 'Active'").c;
    const totalVacancies = db.get('SELECT COUNT(*) as c FROM job_vacancies').c;
    const openVacancies = db.get("SELECT COUNT(*) as c FROM job_vacancies WHERE status = 'Published' AND (closing_date IS NULL OR closing_date = '' OR date(closing_date) >= date('now'))").c;

    const appCounts = db.all('SELECT status, COUNT(*) as c FROM job_applications GROUP BY status');
    const byStatus = Object.fromEntries(appCounts.map((r) => [r.status, r.c]));
    const newApplications = byStatus['Submitted'] || 0;
    const underReviewApplications = byStatus['Under Review'] || 0;
    const shortlistedCandidates = byStatus['Shortlisted'] || 0;
    const scheduledInterviews = byStatus['Interview Scheduled'] || 0;
    const selectedCandidates = byStatus['Selected'] || 0;
    const rejectedCandidates = byStatus['Not Selected'] || 0;
    const pendingOffers = db.get("SELECT COUNT(*) as c FROM offers WHERE status = 'Issued'").c;
    const pendingLeaves = db.get("SELECT COUNT(*) as c FROM leave_requests WHERE status = 'Pending'").c;
    const scheduledShifts = db.get("SELECT COUNT(*) as c FROM shifts WHERE status != 'Cancelled' AND shift_date >= date('now')").c;
    const activeDepartments = db.get('SELECT COUNT(*) as c FROM departments WHERE is_active = 1').c;

    const deptDistribution = db.all(
      `SELECT COALESCE(d.name, 'Unassigned') as department, COUNT(ep.id) as count
       FROM employee_profiles ep LEFT JOIN departments d ON d.id = ep.department_id
       GROUP BY ep.department_id ORDER BY count DESC`
    );
    const recentApplications = db.all(
      `SELECT ja.id, ja.application_ref, ja.status, ja.created_at, jv.title as vacancy_title, u.full_name as candidate_name
       FROM job_applications ja
       JOIN job_vacancies jv ON jv.id = ja.vacancy_id
       JOIN users u ON u.id = ja.candidate_user_id
       ORDER BY ja.id DESC LIMIT 8`
    );
    const upcomingInterviews = db.all(
      `SELECT i.*, ja.application_ref, u.full_name as candidate_name, jv.title as vacancy_title
       FROM interviews i
       JOIN job_applications ja ON ja.id = i.application_id
       JOIN users u ON u.id = ja.candidate_user_id
       JOIN job_vacancies jv ON jv.id = ja.vacancy_id
       WHERE i.outcome = 'Pending'
       ORDER BY i.scheduled_at ASC LIMIT 8`
    );

    res.json({
      kpis: {
        totalEmployees,
        activeEmployees,
        totalVacancies,
        openVacancies,
        totalApplications: appCounts.reduce((s, r) => s + r.c, 0),
        newApplications,
        underReviewApplications,
        shortlistedCandidates,
        scheduledInterviews,
        selectedCandidates,
        rejectedCandidates,
        pendingOffers,
        pendingLeaves,
        scheduledShifts,
        activeDepartments
      },
      deptDistribution,
      recentApplications,
      upcomingInterviews
    });
  }));

  // Vacancies: HR/Admin/Approver see all; candidates/staff see open, non-expired Published vacancies
  router.get('/vacancies', asyncHandler(async (req, res) => {
    const canSeeAll = ['hr', 'admin', 'approver'].includes(req.user.role);
    const where = canSeeAll
      ? '1=1'
      : "jv.status = 'Published' AND (jv.closing_date IS NULL OR jv.closing_date = '' OR date(jv.closing_date) >= date('now'))";
    const vacancies = db.all(
      `SELECT jv.*, d.name as department_name, b.name as branch_name, u.full_name as created_by_name,
              au.full_name as approved_by_name,
              (SELECT COUNT(*) FROM job_applications ja WHERE ja.vacancy_id = jv.id) as applicant_count,
              CASE WHEN jv.closing_date IS NOT NULL AND jv.closing_date != '' AND date(jv.closing_date) < date('now') THEN 1 ELSE 0 END as is_expired
       FROM job_vacancies jv
       LEFT JOIN departments d ON d.id = jv.department_id
       LEFT JOIN branches b ON b.id = jv.branch_id
       LEFT JOIN users u ON u.id = jv.created_by
       LEFT JOIN users au ON au.id = jv.approved_by
       WHERE ${where} ORDER BY jv.id DESC`
    );
    res.json({ vacancies });
  }));

  router.post('/vacancies', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const {
      title, department_id = null, branch_id = 1, location = 'Main Campus',
      employment_type = 'Full-Time', positions = 1,
      required_experience = '', required_qualifications = '',
      description, opening_date = null, closing_date = null,
      status = 'Published'
    } = req.body;
    if (!title || !description) throw new AppError(400, 'Vacancy title and description are required.');
    if (!['Draft', 'Pending Approval', 'Published', 'Closed'].includes(status)) {
      throw new AppError(400, 'Invalid vacancy status.');
    }
    const code = `VAC-${Date.now().toString().slice(-5)}${crypto.randomInt(10, 99)}`;
    const info = db.run(
      `INSERT INTO job_vacancies (
         vacancy_code, title, department_id, branch_id, location, employment_type, positions,
         required_experience, required_qualifications, description, opening_date, closing_date,
         status, created_by, approved_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, date('now')), ?, ?, ?, ?)`,
      [
        code, title.trim(), department_id ? Number(department_id) : null, Number(branch_id),
        location, employment_type, Number(positions),
        required_experience, required_qualifications, description,
        opening_date || null, closing_date || null,
        status, req.user.id, status === 'Published' ? req.user.id : null
      ]
    );
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.vacancy_created', entityType: 'job_vacancy', entityId: info.lastInsertRowid, details: { title, status } });
    if (status === 'Pending Approval') {
      createNotification(db, broker, {
        roles: ['approver', 'admin'],
        title: 'Vacancy Awaiting Approval',
        message: `${title} (${code}) submitted by HR for approval.`,
        eventType: 'vacancy:submitted'
      });
    }
    res.status(201).json({ vacancy: db.get('SELECT * FROM job_vacancies WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.patch('/vacancies/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const vid = Number(req.params.id);
    const existing = db.get('SELECT * FROM job_vacancies WHERE id = ?', [vid]);
    if (!existing) throw new AppError(404, 'Vacancy not found.');
    const {
      title, department_id, branch_id, location, employment_type, positions,
      required_experience, required_qualifications, description, opening_date, closing_date, status
    } = req.body;
    db.run(
      `UPDATE job_vacancies SET
         title = COALESCE(?, title),
         department_id = ?,
         branch_id = COALESCE(?, branch_id),
         location = COALESCE(?, location),
         employment_type = COALESCE(?, employment_type),
         positions = COALESCE(?, positions),
         required_experience = COALESCE(?, required_experience),
         required_qualifications = COALESCE(?, required_qualifications),
         description = COALESCE(?, description),
         opening_date = COALESCE(?, opening_date),
         closing_date = ?,
         status = COALESCE(?, status),
         updated_at = datetime('now')
       WHERE id = ?`,
      [
        title || null,
        department_id !== undefined ? (department_id ? Number(department_id) : null) : existing.department_id,
        branch_id ? Number(branch_id) : null,
        location || null,
        employment_type || null,
        positions !== undefined ? Number(positions) : null,
        required_experience ?? null,
        required_qualifications ?? null,
        description || null,
        opening_date || null,
        closing_date !== undefined ? (closing_date || null) : existing.closing_date,
        status || null,
        vid
      ]
    );
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.vacancy_updated', entityType: 'job_vacancy', entityId: vid });
    res.json({ vacancy: db.get('SELECT * FROM job_vacancies WHERE id = ?', [vid]) });
  }));

  router.post('/vacancies/:id/status', requireRole('hr', 'approver', 'admin'), asyncHandler(async (req, res) => {
    const vid = Number(req.params.id);
    const { status } = req.body;
    const vac = db.get('SELECT * FROM job_vacancies WHERE id = ?', [vid]);
    if (!vac) throw new AppError(404, 'Vacancy not found.');
    if (!['Draft', 'Pending Approval', 'Approved', 'Published', 'Closed', 'Rejected'].includes(status)) {
      throw new AppError(400, 'Invalid target vacancy status.');
    }
    if (req.user.role === 'approver' && !['Approved', 'Published', 'Rejected'].includes(status)) {
      throw new AppError(403, 'Approvers may only approve, publish, or reject submitted vacancies.');
    }
    if (req.user.role === 'hr' && vac.status === 'Pending Approval' && status === 'Published') {
      throw new AppError(403, 'Pending approval vacancy must be approved before publishing.');
    }
    const approvedBy = ['Approved', 'Published'].includes(status) ? (vac.approved_by || req.user.id) : vac.approved_by;
    db.run("UPDATE job_vacancies SET status = ?, approved_by = ?, updated_at = datetime('now') WHERE id = ?", [status, approvedBy, vid]);
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.vacancy_status_changed', entityType: 'job_vacancy', entityId: vid, details: { from: vac.status, to: status } });
    res.json({ vacancy: db.get('SELECT * FROM job_vacancies WHERE id = ?', [vid]) });
  }));

  router.get('/vacancies/:id/applicants', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const vid = Number(req.params.id);
    const applications = db.all(
      `SELECT ja.*, u.full_name as candidate_name, u.email as candidate_email, u.phone as candidate_phone
       FROM job_applications ja
       JOIN users u ON u.id = ja.candidate_user_id
       WHERE ja.vacancy_id = ? ORDER BY ja.id DESC`,
      [vid]
    );
    res.json({ applications });
  }));

  // Applications: HR/Admin sees all; candidate sees ONLY own; others blocked 403
  router.get('/applications', asyncHandler(async (req, res) => {
    const isHr = ['hr', 'admin'].includes(req.user.role);
    if (!isHr && req.user.role !== 'candidate') {
      throw new AppError(403, 'Access denied to recruitment applications.');
    }
    const where = isHr ? '1=1' : 'ja.candidate_user_id = ?';
    const params = isHr ? [] : [req.user.id];
    const applications = db.all(
      `SELECT ja.*, jv.title as vacancy_title, jv.vacancy_code, jv.department_id, jv.closing_date,
              u.full_name as candidate_name, u.email as candidate_email, u.phone as candidate_phone,
              (SELECT scheduled_at || ' (' || outcome || ')' FROM interviews i WHERE i.application_id = ja.id ORDER BY i.id DESC LIMIT 1) as interview_summary,
              o.id as offer_id, o.offer_ref, o.status as offer_status, o.offered_salary as offer_table_salary, o.joining_date as offer_joining_date
       FROM job_applications ja
       JOIN job_vacancies jv ON jv.id = ja.vacancy_id
       JOIN users u ON u.id = ja.candidate_user_id
       LEFT JOIN offers o ON o.application_id = ja.id
       WHERE ${where} ORDER BY ja.id DESC`,
      params
    );
    res.json({ applications });
  }));

  router.get('/applications/:id', asyncHandler(async (req, res) => {
    const appId = Number(req.params.id);
    const appRow = db.get(
      `SELECT ja.*, jv.title as vacancy_title, jv.vacancy_code, jv.employment_type, jv.location,
              u.full_name as candidate_name, u.email as candidate_email, u.phone as candidate_phone,
              ra.original_name as resume_name, ca.original_name as cert_name
       FROM job_applications ja
       JOIN job_vacancies jv ON jv.id = ja.vacancy_id
       JOIN users u ON u.id = ja.candidate_user_id
       LEFT JOIN attachments ra ON ra.id = ja.resume_attachment_id
       LEFT JOIN attachments ca ON ca.id = ja.cert_attachment_id
       WHERE ja.id = ?`,
      [appId]
    );
    if (!appRow) throw new AppError(404, 'Application not found.');
    const isHr = ['hr', 'admin'].includes(req.user.role);
    if (!isHr && appRow.candidate_user_id !== req.user.id) {
      throw new AppError(403, 'Not authorized to inspect this application.');
    }
    const interviews = db.all('SELECT * FROM interviews WHERE application_id = ? ORDER BY id DESC', [appId]);
    const offer = db.get('SELECT * FROM offers WHERE application_id = ?', [appId]);
    const history = db.all(
      `SELECT wh.*, u.full_name as actor_name FROM workflow_history wh LEFT JOIN users u ON u.id = wh.actor_id
       WHERE wh.entity_type = 'recruitment' AND wh.entity_id = ? ORDER BY wh.id DESC`,
      [appId]
    );
    res.json({ application: appRow, interviews, offer, history });
  }));

  router.post('/applications', requireRole('candidate', 'hr', 'admin'), appUpload, asyncHandler(async (req, res) => {
    const { vacancy_id, cover_note = '' } = req.body;
    const vac = db.get("SELECT * FROM job_vacancies WHERE id = ? AND status = 'Published'", [Number(vacancy_id)]);
    if (!vac) throw new AppError(404, 'Vacancy is not open for applications.');
    if (vac.closing_date && vac.closing_date < new Date().toISOString().slice(0, 10)) {
      throw new AppError(400, 'This vacancy closing date has passed and no longer accepts applications.');
    }

    const dup = db.get('SELECT id FROM job_applications WHERE vacancy_id = ? AND candidate_user_id = ?', [vac.id, req.user.id]);
    if (dup) throw new AppError(409, 'You have already applied to this position.');

    const resumeFile = req.files?.resume?.[0] || req.file || null;
    const certFile = req.files?.certificate?.[0] || null;
    let resumeId = null;
    let certId = null;

    if (resumeFile) {
      const aInfo = db.run(
        `INSERT INTO attachments (original_name, stored_name, mime_type, size_bytes, owner_user_id, module)
         VALUES (?, ?, ?, ?, ?, 'recruitment')`,
        [resumeFile.originalname, resumeFile.filename, resumeFile.mimetype, resumeFile.size, req.user.id]
      );
      resumeId = aInfo.lastInsertRowid;
    }
    if (certFile) {
      const cInfo = db.run(
        `INSERT INTO attachments (original_name, stored_name, mime_type, size_bytes, owner_user_id, module)
         VALUES (?, ?, ?, ?, ?, 'candidate_documents')`,
        [certFile.originalname, certFile.filename, certFile.mimetype, certFile.size, req.user.id]
      );
      certId = cInfo.lastInsertRowid;
    }

    const ref = `APP-${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const info = db.run(
      `INSERT INTO job_applications (application_ref, vacancy_id, candidate_user_id, cover_note, resume_attachment_id, cert_attachment_id, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Submitted')`,
      [ref, vac.id, req.user.id, cover_note, resumeId, certId]
    );
    if (certId) {
      db.run(
        `INSERT INTO candidate_documents (application_id, candidate_user_id, doc_type, title, attachment_id)
         VALUES (?, ?, 'Certificate', ?, ?)`,
        [info.lastInsertRowid, req.user.id, certFile.originalname, certId]
      );
    }
    createNotification(db, broker, {
      roles: ['hr', 'admin'],
      title: 'New Job Application',
      message: `${req.user.full_name} applied for ${vac.title} (${ref}).`,
      eventType: 'recruitment:applied'
    });
    res.status(201).json({ application: db.get('SELECT * FROM job_applications WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.patch('/applications/:id/status', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const appId = Number(req.params.id);
    const { status, scheduled_at, interviewer_name, interviewer_user_id = null, mode = 'In-Person', feedback, rating = null, outcome = null, offer_salary, rejection_reason = null, notes = null } = req.body;
    const appRow = db.get('SELECT * FROM job_applications WHERE id = ?', [appId]);
    if (!appRow) throw new AppError(404, 'Application not found.');
    if (!status) throw new AppError(400, 'Target status is required.');

    db.transaction(() => {
      db.run(
        `UPDATE job_applications SET
           status = ?,
           offer_salary = COALESCE(?, offer_salary),
           rejection_reason = COALESCE(?, rejection_reason),
           reviewer_notes = COALESCE(?, reviewer_notes),
           reviewed_by = ?,
           updated_at = datetime('now')
         WHERE id = ?`,
        [status, offer_salary ? Number(offer_salary) : null, rejection_reason || null, notes || null, req.user.id, appId]
      );
      if (status === 'Interview Scheduled' && scheduled_at) {
        db.run(
          'INSERT INTO interviews (application_id, scheduled_at, interviewer_name, interviewer_user_id, mode, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [appId, scheduled_at, interviewer_name || req.user.full_name, interviewer_user_id ? Number(interviewer_user_id) : null, mode || 'In-Person', notes || null, req.user.id]
        );
      }
      if (feedback) {
        db.run('UPDATE interviews SET feedback = ?, rating = COALESCE(?, rating), outcome = COALESCE(?, outcome), recorded_by = ?, updated_at = datetime(\'now\') WHERE application_id = ?',
          [feedback, rating ? Number(rating) : null, outcome || status, req.user.id, appId]);
      }
      validateAndRecordTransition(db, broker, {
        entityType: 'recruitment',
        entityId: appId,
        fromStatus: appRow.status,
        toStatus: status,
        actor: req.user,
        notes: rejection_reason || notes || null,
        notify: {
          userId: appRow.candidate_user_id,
          roles: ['hr'],
          title: 'Application Status Updated',
          message: `Application ${appRow.application_ref} is now ${status}.`,
          eventType: 'recruitment:updated'
        }
      });
    })();
    res.json({ application: db.get('SELECT * FROM job_applications WHERE id = ?', [appId]) });
  }));

  // Interview Management
  router.get('/interviews', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const interviews = db.all(
      `SELECT i.*, ja.application_ref, ja.status as application_status, jv.title as vacancy_title,
              u.full_name as candidate_name, u.email as candidate_email, iu.full_name as assigned_interviewer_name
       FROM interviews i
       JOIN job_applications ja ON ja.id = i.application_id
       JOIN job_vacancies jv ON jv.id = ja.vacancy_id
       JOIN users u ON u.id = ja.candidate_user_id
       LEFT JOIN users iu ON iu.id = i.interviewer_user_id
       ORDER BY i.scheduled_at DESC, i.id DESC`
    );
    res.json({ interviews });
  }));

  router.post('/interviews', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const { application_id, scheduled_at, interviewer_name, interviewer_user_id = null, mode = 'In-Person', notes = '' } = req.body;
    const appId = Number(application_id);
    const appRow = db.get('SELECT * FROM job_applications WHERE id = ?', [appId]);
    if (!appRow) throw new AppError(404, 'Application not found.');
    if (!scheduled_at) throw new AppError(400, 'Interview date and time are required.');

    let resolvedInterviewer = interviewer_name;
    if (!resolvedInterviewer && interviewer_user_id) {
      const iu = db.get('SELECT full_name FROM users WHERE id = ?', [Number(interviewer_user_id)]);
      resolvedInterviewer = iu?.full_name;
    }

    const interview = db.transaction(() => {
      const info = db.run(
        `INSERT INTO interviews (application_id, scheduled_at, interviewer_name, interviewer_user_id, mode, notes, outcome, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`,
        [appId, scheduled_at, resolvedInterviewer || req.user.full_name, interviewer_user_id ? Number(interviewer_user_id) : null, mode, notes, req.user.id]
      );
      if (appRow.status !== 'Interview Scheduled') {
        db.run("UPDATE job_applications SET status = 'Interview Scheduled', updated_at = datetime('now') WHERE id = ?", [appId]);
        validateAndRecordTransition(db, broker, {
          entityType: 'recruitment',
          entityId: appId,
          fromStatus: appRow.status,
          toStatus: 'Interview Scheduled',
          actor: req.user,
          notes: `Interview scheduled on ${scheduled_at}`,
          notify: {
            userId: appRow.candidate_user_id,
            roles: ['hr'],
            title: 'Interview Scheduled',
            message: `Your interview for ${appRow.application_ref} is scheduled at ${scheduled_at}.`,
            eventType: 'recruitment:interview'
          }
        });
      }
      return db.get('SELECT * FROM interviews WHERE id = ?', [info.lastInsertRowid]);
    })();
    res.status(201).json({ interview });
  }));

  router.patch('/interviews/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const iid = Number(req.params.id);
    const existing = db.get('SELECT * FROM interviews WHERE id = ?', [iid]);
    if (!existing) throw new AppError(404, 'Interview not found.');
    const { scheduled_at, interviewer_name, interviewer_user_id, mode, notes, feedback, rating, outcome } = req.body;
    db.run(
      `UPDATE interviews SET
         scheduled_at = COALESCE(?, scheduled_at),
         interviewer_name = COALESCE(?, interviewer_name),
         interviewer_user_id = COALESCE(?, interviewer_user_id),
         mode = COALESCE(?, mode),
         notes = COALESCE(?, notes),
         feedback = COALESCE(?, feedback),
         rating = COALESCE(?, rating),
         outcome = COALESCE(?, outcome),
         recorded_by = ?,
         updated_at = datetime('now')
       WHERE id = ?`,
      [
        scheduled_at || null,
        interviewer_name || null,
        interviewer_user_id ? Number(interviewer_user_id) : null,
        mode || null,
        notes ?? null,
        feedback ?? null,
        rating !== undefined && rating !== '' ? Number(rating) : null,
        outcome || null,
        req.user.id,
        iid
      ]
    );
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.interview_updated', entityType: 'interview', entityId: iid, details: { outcome, rating } });
    res.json({ interview: db.get('SELECT * FROM interviews WHERE id = ?', [iid]) });
  }));

  // Offers & Appointment Letters
  router.get('/offers', asyncHandler(async (req, res) => {
    const isHr = ['hr', 'admin'].includes(req.user.role);
    if (!isHr && req.user.role !== 'candidate') {
      throw new AppError(403, 'Access denied to offers.');
    }
    const where = isHr ? '1=1' : 'o.candidate_user_id = ?';
    const params = isHr ? [] : [req.user.id];
    const offers = db.all(
      `SELECT o.*, ja.application_ref, jv.title as vacancy_title, jv.vacancy_code,
              u.full_name as candidate_name, u.email as candidate_email,
              a.original_name as letter_name
       FROM offers o
       JOIN job_applications ja ON ja.id = o.application_id
       JOIN job_vacancies jv ON jv.id = o.vacancy_id
       JOIN users u ON u.id = o.candidate_user_id
       LEFT JOIN attachments a ON a.id = o.letter_attachment_id
       WHERE ${where} ORDER BY o.id DESC`,
      params
    );
    res.json({ offers });
  }));

  const letterUpload = upload ? upload.single('letter') : (_req, _res, next) => next();
  router.post('/offers', requirePermission('hr.manage'), letterUpload, asyncHandler(async (req, res) => {
    const { application_id, offered_salary, joining_date, employment_type = 'Full-Time', notes = '' } = req.body;
    const appId = Number(application_id);
    const appRow = db.get('SELECT * FROM job_applications WHERE id = ?', [appId]);
    if (!appRow) throw new AppError(404, 'Application not found.');
    if (!offered_salary || !joining_date) throw new AppError(400, 'Offered salary and joining date are required.');
    const existingOffer = db.get('SELECT id FROM offers WHERE application_id = ?', [appId]);
    if (existingOffer) throw new AppError(409, 'An offer already exists for this application.');

    let letterAttachmentId = null;
    if (req.file) {
      const aInfo = db.run(
        `INSERT INTO attachments (original_name, stored_name, mime_type, size_bytes, owner_user_id, module)
         VALUES (?, ?, ?, ?, ?, 'offers')`,
        [req.file.originalname, req.file.filename, req.file.mimetype, req.file.size, req.user.id]
      );
      letterAttachmentId = aInfo.lastInsertRowid;
    }

    const offerRef = `OFR-${Date.now().toString().slice(-6)}`;
    const offer = db.transaction(() => {
      const info = db.run(
        `INSERT INTO offers (offer_ref, application_id, candidate_user_id, vacancy_id, offered_salary, joining_date, employment_type, letter_attachment_id, notes, status, issued_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Issued', ?)`,
        [offerRef, appId, appRow.candidate_user_id, appRow.vacancy_id, Number(offered_salary), joining_date, employment_type, letterAttachmentId, notes, req.user.id]
      );
      db.run("UPDATE job_applications SET status = 'Offer Issued', offer_salary = ?, updated_at = datetime('now') WHERE id = ?", [Number(offered_salary), appId]);
      if (['Shortlisted', 'Interview Scheduled', 'Selected'].includes(appRow.status)) {
        validateAndRecordTransition(db, broker, {
          entityType: 'recruitment',
          entityId: appId,
          fromStatus: appRow.status,
          toStatus: 'Offer Issued',
          actor: req.user,
          notes: `Offer ${offerRef} issued ($${offered_salary})`,
          notify: {
            userId: appRow.candidate_user_id,
            roles: ['hr'],
            title: 'Job Offer Issued',
            message: `Congratulations! Offer ${offerRef} has been issued for ${appRow.application_ref}.`,
            eventType: 'recruitment:offer_issued'
          }
        });
      }
      return db.get('SELECT * FROM offers WHERE id = ?', [info.lastInsertRowid]);
    })();
    res.status(201).json({ offer });
  }));

  router.patch('/offers/:id', requirePermission('hr.manage'), letterUpload, asyncHandler(async (req, res) => {
    const oid = Number(req.params.id);
    const existing = db.get('SELECT * FROM offers WHERE id = ?', [oid]);
    if (!existing) throw new AppError(404, 'Offer not found.');
    const { offered_salary, joining_date, employment_type, status, notes } = req.body;
    let letterAttachmentId = existing.letter_attachment_id;
    if (req.file) {
      const aInfo = db.run(
        `INSERT INTO attachments (original_name, stored_name, mime_type, size_bytes, owner_user_id, module)
         VALUES (?, ?, ?, ?, ?, 'offers')`,
        [req.file.originalname, req.file.filename, req.file.mimetype, req.file.size, req.user.id]
      );
      letterAttachmentId = aInfo.lastInsertRowid;
    }
    db.run(
      `UPDATE offers SET
         offered_salary = COALESCE(?, offered_salary),
         joining_date = COALESCE(?, joining_date),
         employment_type = COALESCE(?, employment_type),
         status = COALESCE(?, status),
         notes = COALESCE(?, notes),
         letter_attachment_id = ?,
         updated_at = datetime('now')
       WHERE id = ?`,
      [offered_salary ? Number(offered_salary) : null, joining_date || null, employment_type || null, status || null, notes ?? null, letterAttachmentId, oid]
    );
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.offer_updated', entityType: 'offer', entityId: oid });
    res.json({ offer: db.get('SELECT * FROM offers WHERE id = ?', [oid]) });
  }));

  router.post('/offers/:id/respond', requireRole('candidate', 'hr', 'admin'), asyncHandler(async (req, res) => {
    const oid = Number(req.params.id);
    const offer = db.get('SELECT * FROM offers WHERE id = ?', [oid]);
    if (!offer) throw new AppError(404, 'Offer not found.');
    if (req.user.role === 'candidate' && offer.candidate_user_id !== req.user.id) {
      throw new AppError(403, 'Not authorized to respond to this offer.');
    }
    const { decision, notes = '' } = req.body;
    if (!['Accepted', 'Rejected'].includes(decision)) throw new AppError(400, 'Decision must be Accepted or Rejected.');

    db.transaction(() => {
      db.run("UPDATE offers SET status = ?, candidate_response_notes = ?, responded_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [decision, notes, oid]);
      const nextAppStatus = decision === 'Accepted' ? 'Joined' : 'Not Selected';
      const appRow = db.get('SELECT * FROM job_applications WHERE id = ?', [offer.application_id]);
      db.run("UPDATE job_applications SET status = ?, updated_at = datetime('now') WHERE id = ?", [nextAppStatus, offer.application_id]);
      if (appRow) {
        validateAndRecordTransition(db, broker, {
          entityType: 'recruitment',
          entityId: offer.application_id,
          fromStatus: appRow.status,
          toStatus: nextAppStatus,
          actor: req.user,
          notes: `Offer ${offer.offer_ref} ${decision}`,
          notify: {
            roles: ['hr', 'admin'],
            title: `Offer ${decision}`,
            message: `Offer ${offer.offer_ref} was ${decision.toLowerCase()} by candidate.`,
            eventType: 'recruitment:offer_response'
          }
        });
      }
    })();
    res.json({ offer: db.get('SELECT * FROM offers WHERE id = ?', [oid]) });
  }));

  // Departments (HR-scoped non-clinical view & management)
  router.get('/departments', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const departments = db.all(
      `SELECT d.*, b.name as branch_name, u.full_name as head_name,
              (SELECT COUNT(*) FROM employee_profiles ep WHERE ep.department_id = d.id AND ep.employment_status = 'Active') as employee_count,
              (SELECT COUNT(*) FROM employee_profiles ep WHERE ep.department_id = d.id) as total_employees,
              (SELECT COUNT(*) FROM doctor_profiles dp WHERE dp.department_id = d.id AND dp.is_active = 1) as doctor_count
       FROM departments d
       LEFT JOIN branches b ON b.id = d.branch_id
       LEFT JOIN users u ON u.id = d.head_user_id
       ORDER BY d.name ASC`
    );
    res.json({ departments });
  }));

  router.post('/departments', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const { name, code, branch_id = 1, category = 'clinical', description = '', head_user_id = null } = req.body;
    if (!name || !String(name).trim()) throw new AppError(400, 'Department name is required.');
    const cleanName = String(name).trim();
    const cleanCode = (code ? String(code).trim() : cleanName.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)).toUpperCase() || `DEPT${crypto.randomInt(10, 99)}`;
    const dup = db.get('SELECT id FROM departments WHERE lower(name) = lower(?) OR upper(code) = upper(?)', [cleanName, cleanCode]);
    if (dup) throw new AppError(409, 'A department with this name or code already exists.');
    const info = db.run(
      `INSERT INTO departments (code, name, branch_id, category, head_user_id, description, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [cleanCode, cleanName, Number(branch_id) || 1, category, head_user_id ? Number(head_user_id) : null, description || null]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.department_created',
      entityType: 'department',
      entityId: info.lastInsertRowid,
      details: { name: cleanName, code: cleanCode }
    });
    res.status(201).json({ department: db.get('SELECT * FROM departments WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.patch('/departments/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const did = Number(req.params.id);
    const existing = db.get('SELECT * FROM departments WHERE id = ?', [did]);
    if (!existing) throw new AppError(404, 'Department not found.');
    const { name, category, description, head_user_id, is_active } = req.body;
    db.run(
      `UPDATE departments SET
         name = COALESCE(?, name),
         category = COALESCE(?, category),
         description = COALESCE(?, description),
         head_user_id = ?,
         is_active = COALESCE(?, is_active),
         updated_at = datetime('now')
       WHERE id = ?`,
      [
        name ? String(name).trim() : null,
        category || null,
        description !== undefined ? description : null,
        head_user_id !== undefined ? (head_user_id ? Number(head_user_id) : null) : existing.head_user_id,
        is_active !== undefined ? (is_active ? 1 : 0) : null,
        did
      ]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.department_updated',
      entityType: 'department',
      entityId: did,
      details: { before: existing, after: req.body }
    });
    res.json({ department: db.get('SELECT * FROM departments WHERE id = ?', [did]) });
  }));

  // Employee Management
  router.get('/employees', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const deptFilter = req.query.department_id ? Number(req.query.department_id) : null;
    const roleFilter = req.query.role ? String(req.query.role).trim() : null;
    const conditions = [];
    const params = [];
    if (deptFilter) {
      conditions.push('ep.department_id = ?');
      params.push(deptFilter);
    }
    if (roleFilter && roleFilter !== 'all') {
      conditions.push('r.code = ?');
      params.push(roleFilter);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const employees = db.all(
      `SELECT ep.*, u.user_code, u.full_name, u.email, u.phone, u.is_active, u.account_status,
              r.id as role_id, r.code as role, r.name as role_name, d.name as department_name, b.name as branch_name,
              (SELECT COUNT(*) FROM employee_documents ed WHERE ed.employee_id = ep.id) as document_count
       FROM employee_profiles ep
       JOIN users u ON u.id = ep.user_id
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN branches b ON b.id = ep.branch_id
       ${whereClause}
       ORDER BY ep.id ASC`,
      params
    );
    const leaves = db.all(
      `SELECT lr.*, u.full_name as employee_name, ep.employee_code, r.code as employee_role
       FROM leave_requests lr
       JOIN employee_profiles ep ON ep.id = lr.employee_id
       JOIN users u ON u.id = ep.user_id
       JOIN roles r ON r.id = u.role_id
       ORDER BY lr.id DESC`
    );
    const payroll = db.all(
      `SELECT pr.*, u.full_name as employee_name, ep.employee_code, d.name as department_name,
              ps.payslip_ref, ps.basic_salary, ps.allowances, ps.tax_amount, ps.other_deductions
       FROM payroll pr
       JOIN employee_profiles ep ON ep.id = pr.employee_id
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN payslips ps ON ps.payroll_id = pr.id
       ORDER BY pr.id DESC`
    );
    const attendance = db.all(
      `SELECT ea.*, u.full_name as employee_name, ep.employee_code, ep.designation, d.name as department_name
       FROM employee_attendance ea
       JOIN employee_profiles ep ON ep.id = ea.employee_id
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       ORDER BY ea.attendance_date DESC, ea.id DESC LIMIT 120`
    );
    const staffRoles = db.all('SELECT id, code, name FROM roles WHERE is_staff = 1 ORDER BY id');
    const departments = db.all('SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name');
    const branches = db.all('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY id');
    res.json({ employees, leaves, payroll, attendance, staffRoles, departments, branches });
  }));

  router.get('/employees/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const eid = Number(req.params.id);
    const employee = db.get(
      `SELECT ep.*, u.user_code, u.full_name, u.email, u.phone, u.is_active, u.account_status,
              r.id as role_id, r.code as role, r.name as role_name, d.name as department_name, b.name as branch_name
       FROM employee_profiles ep
       JOIN users u ON u.id = ep.user_id
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN branches b ON b.id = ep.branch_id
       WHERE ep.id = ?`,
      [eid]
    );
    if (!employee) throw new AppError(404, 'Employee not found.');
    ensureEmployeeLeaveBalances(db, eid);
    const documents = db.all(
      `SELECT ed.*, a.original_name, a.mime_type, a.size_bytes
       FROM employee_documents ed LEFT JOIN attachments a ON a.id = ed.attachment_id
       WHERE ed.employee_id = ? ORDER BY ed.id DESC`,
      [eid]
    );
    const attendance = db.all('SELECT * FROM employee_attendance WHERE employee_id = ? ORDER BY attendance_date DESC LIMIT 30', [eid]);
    const leaves = db.all('SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY id DESC LIMIT 20', [eid]);
    const leaveBalances = db.all('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? ORDER BY leave_type', [eid, new Date().getFullYear()]);
    const shifts = db.all(
      `SELECT s.*, d.name as department_name FROM shifts s LEFT JOIN departments d ON d.id = s.department_id
       WHERE s.employee_id = ? ORDER BY s.shift_date DESC LIMIT 20`,
      [eid]
    );
    const payrollStructure = db.get('SELECT * FROM payroll_structures WHERE employee_id = ?', [eid]);
    const payroll = db.all(
      `SELECT pr.*, ps.payslip_ref, ps.basic_salary, ps.allowances, ps.tax_amount, ps.other_deductions
       FROM payroll pr LEFT JOIN payslips ps ON ps.payroll_id = pr.id
       WHERE pr.employee_id = ? ORDER BY pr.id DESC LIMIT 12`,
      [eid]
    );
    res.json({ employee, documents, attendance, leaves, leaveBalances, shifts, payrollStructure, payroll });
  }));

  router.post('/employees', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const {
      full_name, email, phone = '', role_id, department_id = null, branch_id = 1,
      designation = 'Hospital Staff', employment_type = 'Full-Time', qualification = '',
      shift = 'Day', joining_date = null, employee_code = '', base_salary = 5000, password,
      license_number = null, emergency_contact = null
    } = req.body;
    if (!full_name || !email || !role_id || !password) throw new AppError(400, 'Name, email, role, and password are required.');
    if (!isStrongPassword(password)) throw new AppError(400, 'Password must be at least 8 characters and include a number.');
    const dup = db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [email]);
    if (dup) throw new AppError(409, 'Email is already registered.');
    const role = db.get('SELECT * FROM roles WHERE id = ? AND is_staff = 1', [Number(role_id)]);
    if (!role) throw new AppError(400, 'Valid staff role is required.');
    if (employee_code && db.get('SELECT id FROM employee_profiles WHERE upper(employee_code) = upper(?)', [employee_code.trim()])) {
      throw new AppError(409, 'Employee code already exists.');
    }

    const hash = bcrypt.hashSync(password, 10);
    const uCode = `${role.code.slice(0, 3).toUpperCase()}-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;
    const empCode = employee_code?.trim() || `EMP-${uCode}`;
    const empId = db.transaction(() => {
      const deptNum = department_id ? Number(department_id) : null;
      const branchNum = Number(branch_id) || 1;
      const salaryNum = Number(base_salary || 5000);
      const normPhone = normalizePhone(phone);
      const uInfo = db.run(
        "INSERT INTO users (user_code, email, password_hash, full_name, phone, phone_normalized, role_id, branch_id, department_id, is_active, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active')",
        [uCode, email.trim().toLowerCase(), hash, full_name.trim(), phone, normPhone || null, role.id, branchNum, deptNum]
      );
      const eInfo = db.run(
        `INSERT INTO employee_profiles (user_id, employee_code, department_id, branch_id, designation, employment_type, qualification, shift, joining_date, base_salary, license_number, emergency_contact)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, date('now')), ?, ?, ?)`,
        [uInfo.lastInsertRowid, empCode, deptNum, branchNum, designation, employment_type, qualification || null, shift || 'Day', joining_date || null, salaryNum, license_number || null, emergency_contact || null]
      );
      ensureEmployeeLeaveBalances(db, eInfo.lastInsertRowid);
      db.run(
        `INSERT OR IGNORE INTO payroll_structures (employee_id, basic_salary, updated_by) VALUES (?, ?, ?)`,
        [eInfo.lastInsertRowid, salaryNum, req.user.id]
      );
      logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.employee_created', entityType: 'employee', entityId: eInfo.lastInsertRowid, details: { empCode, email } });
      return eInfo.lastInsertRowid;
    })();
    if (broker) broker.publish('member:registered', { title: 'New Staff Employee', message: `${full_name} added by HR.` }, { roles: ['admin', 'hr'] });
    res.status(201).json({ employee: db.get('SELECT * FROM employee_profiles WHERE id = ?', [empId]) });
  }));

  router.patch('/employees/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const eid = Number(req.params.id);
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');
    const {
      full_name, phone, department_id, branch_id, designation, employment_type,
      qualification, shift, joining_date, employment_status, base_salary,
      license_number, emergency_contact
    } = req.body;

    db.transaction(() => {
      db.run(
        `UPDATE employee_profiles SET
           department_id = ?,
           branch_id = COALESCE(?, branch_id),
           designation = COALESCE(?, designation),
           employment_type = COALESCE(?, employment_type),
           qualification = COALESCE(?, qualification),
           shift = COALESCE(?, shift),
           joining_date = COALESCE(?, joining_date),
           employment_status = COALESCE(?, employment_status),
           base_salary = COALESCE(?, base_salary),
           license_number = COALESCE(?, license_number),
           emergency_contact = COALESCE(?, emergency_contact),
           updated_at = datetime('now')
         WHERE id = ?`,
        [
          department_id !== undefined ? (department_id ? Number(department_id) : null) : emp.department_id,
          branch_id ? Number(branch_id) : null,
          designation || null,
          employment_type || null,
          qualification ?? null,
          shift || null,
          joining_date || null,
          employment_status || null,
          base_salary !== undefined ? Number(base_salary) : null,
          license_number !== undefined ? (license_number || null) : null,
          emergency_contact !== undefined ? (emergency_contact || null) : null,
          eid
        ]
      );
      if (base_salary !== undefined) {
        db.run(
          `INSERT INTO payroll_structures (employee_id, basic_salary, updated_by, updated_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(employee_id) DO UPDATE SET basic_salary = excluded.basic_salary, updated_by = excluded.updated_by, updated_at = datetime('now')`,
          [eid, Number(base_salary), req.user.id]
        );
      }
      const activeFlag = employment_status ? (employment_status === 'Active' ? 1 : 0) : null;
      const nextPhoneRaw = phone !== undefined && phone !== null ? String(phone).trim() : null;
      const nextPhoneNorm = nextPhoneRaw !== null ? normalizePhone(nextPhoneRaw) : null;
      db.run(
        `UPDATE users SET
           full_name = COALESCE(?, full_name),
           phone = COALESCE(?, phone),
           phone_normalized = CASE WHEN ? IS NOT NULL THEN ? ELSE phone_normalized END,
           department_id = ?,
           branch_id = COALESCE(?, branch_id),
           is_active = COALESCE(?, is_active),
           account_status = COALESCE(?, account_status),
           updated_at = datetime('now')
         WHERE id = ?`,
        [
          full_name || null,
          nextPhoneRaw,
          nextPhoneRaw,
          nextPhoneNorm || null,
          department_id !== undefined ? (department_id ? Number(department_id) : null) : emp.department_id,
          branch_id ? Number(branch_id) : null,
          activeFlag,
          employment_status ? (employment_status === 'Active' ? 'Active' : 'Suspended') : null,
          emp.user_id
        ]
      );
      logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.employee_updated', entityType: 'employee', entityId: eid, details: { before: emp, after: req.body } });
    })();

    res.json({ employee: db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]) });
  }));

  router.post('/employees/:id/deactivate', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const eid = Number(req.params.id);
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');
    if (emp.user_id === req.user.id) throw new AppError(400, 'You cannot deactivate your own account.');
    db.transaction(() => {
      db.run("UPDATE employee_profiles SET employment_status = 'Inactive', updated_at = datetime('now') WHERE id = ?", [eid]);
      db.run("UPDATE users SET is_active = 0, account_status = 'Suspended', updated_at = datetime('now') WHERE id = ?", [emp.user_id]);
      db.run("UPDATE hr_profiles SET status = 'inactive', updated_at = datetime('now') WHERE user_id = ?", [emp.user_id]);
      logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.employee_deactivated', entityType: 'employee', entityId: eid });
    })();
    res.json({ employee: db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]) });
  }));

  router.post('/employees/:id/activate', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const eid = Number(req.params.id);
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');
    db.transaction(() => {
      db.run("UPDATE employee_profiles SET employment_status = 'Active', updated_at = datetime('now') WHERE id = ?", [eid]);
      db.run("UPDATE users SET is_active = 1, account_status = 'Active', updated_at = datetime('now') WHERE id = ?", [emp.user_id]);
      db.run("UPDATE hr_profiles SET status = 'active', updated_at = datetime('now') WHERE user_id = ?", [emp.user_id]);
      logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.employee_activated', entityType: 'employee', entityId: eid });
    })();
    res.json({ employee: db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]) });
  }));

  const empDocUpload = upload ? upload.single('document') : (_req, _res, next) => next();
  router.post('/employees/:id/documents', requirePermission('hr.manage'), empDocUpload, asyncHandler(async (req, res) => {
    const eid = Number(req.params.id);
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');
    if (!req.file) throw new AppError(400, 'Document file is required.');
    const { title, doc_type = 'Contract' } = req.body;
    const docTitle = (title && title.trim()) || req.file.originalname;

    const doc = db.transaction(() => {
      const aInfo = db.run(
        `INSERT INTO attachments (original_name, stored_name, mime_type, size_bytes, owner_user_id, module)
         VALUES (?, ?, ?, ?, ?, 'employee_documents')`,
        [req.file.originalname, req.file.filename, req.file.mimetype, req.file.size, req.user.id]
      );
      const dInfo = db.run(
        `INSERT INTO employee_documents (employee_id, title, doc_type, attachment_id, uploaded_by)
         VALUES (?, ?, ?, ?, ?)`,
        [eid, docTitle, doc_type, aInfo.lastInsertRowid, req.user.id]
      );
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'hr.document_uploaded',
        entityType: 'employee_document',
        entityId: dInfo.lastInsertRowid,
        details: { employee_id: eid, doc_type, title: docTitle }
      });
      return db.get('SELECT ed.*, a.original_name, a.mime_type FROM employee_documents ed LEFT JOIN attachments a ON a.id = ed.attachment_id WHERE ed.id = ?', [dInfo.lastInsertRowid]);
    })();
    res.status(201).json({ document: doc });
  }));

  router.get('/documents/:id/download', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const docId = Number(req.params.id);
    const doc = db.get(
      `SELECT ed.*, a.original_name, a.stored_name, a.mime_type, a.module
       FROM employee_documents ed
       JOIN attachments a ON a.id = ed.attachment_id
       WHERE ed.id = ? AND a.module = 'employee_documents'`,
      [docId]
    );
    if (!doc) throw new AppError(404, 'Employee document not found.');
    if (!uploadDir) throw new AppError(500, 'Upload directory is not configured.');
    const resolvedBase = path.resolve(uploadDir);
    const resolvedTarget = path.resolve(resolvedBase, doc.stored_name);
    if (!resolvedTarget.startsWith(resolvedBase + path.sep) || !fs.existsSync(resolvedTarget)) {
      throw new AppError(404, 'Stored document file is unavailable.');
    }
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(doc.original_name || 'document').replace(/["\r\n]/g, '')}"`);
    res.sendFile(resolvedTarget);
  }));

  // Attendance Management
  router.get('/attendance', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const month = req.query.month ? String(req.query.month).trim() : new Date().toISOString().slice(0, 7);
    const empId = req.query.employee_id ? Number(req.query.employee_id) : null;
    const conditions = ['substr(ea.attendance_date, 1, 7) = ?'];
    const params = [month];
    if (empId) {
      conditions.push('ea.employee_id = ?');
      params.push(empId);
    }
    const attendance = db.all(
      `SELECT ea.*, u.full_name as employee_name, ep.employee_code, ep.designation, d.name as department_name,
              cu.full_name as corrected_by_name
       FROM employee_attendance ea
       JOIN employee_profiles ep ON ep.id = ea.employee_id
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN users cu ON cu.id = ea.corrected_by
       WHERE ${conditions.join(' AND ')}
       ORDER BY ea.attendance_date DESC, ea.id DESC`,
      params
    );
    const monthlySummary = db.all(
      `SELECT ep.id as employee_id, ep.employee_code, u.full_name as employee_name, d.name as department_name,
              SUM(CASE WHEN ea.status = 'Present' THEN 1 ELSE 0 END) as present_days,
              SUM(CASE WHEN ea.status = 'Late' THEN 1 ELSE 0 END) as late_days,
              SUM(CASE WHEN ea.status = 'Absent' THEN 1 ELSE 0 END) as absent_days,
              SUM(CASE WHEN ea.status = 'Half Day' THEN 1 ELSE 0 END) as half_days,
              COUNT(ea.id) as total_records
       FROM employee_profiles ep
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN employee_attendance ea ON ea.employee_id = ep.id AND substr(ea.attendance_date, 1, 7) = ?
       WHERE ep.employment_status = 'Active'
       GROUP BY ep.id
       ORDER BY u.full_name ASC`,
      [month]
    );
    res.json({ month, attendance, monthlySummary });
  }));

  router.post('/attendance', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const { employee_id, attendance_date, status = 'Present', check_in = '09:00', check_out = '17:00', correction_reason = null } = req.body;
    const eid = Number(employee_id);
    if (!eid || !attendance_date) throw new AppError(400, 'Employee and attendance date are required.');
    db.run(
      `INSERT INTO employee_attendance (employee_id, attendance_date, status, check_in, check_out, correction_reason, corrected_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
         status = excluded.status, check_in = excluded.check_in, check_out = excluded.check_out,
         correction_reason = COALESCE(excluded.correction_reason, employee_attendance.correction_reason),
         corrected_by = excluded.corrected_by,
         updated_at = datetime('now')`,
      [eid, attendance_date, status, check_in, check_out, correction_reason || null, req.user.id]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.attendance_recorded',
      entityType: 'attendance',
      entityId: `${eid}:${attendance_date}`,
      details: { status, check_in, check_out }
    });
    res.status(201).json({ attendance: db.get('SELECT * FROM employee_attendance WHERE employee_id = ? AND attendance_date = ?', [eid, attendance_date]) });
  }));

  router.post('/attendance/check-in', asyncHandler(async (req, res) => {
    const targetEmpId = ['hr', 'admin'].includes(req.user.role) && req.body.employee_id
      ? Number(req.body.employee_id)
      : req.user.employee_id;
    if (!targetEmpId) throw new AppError(403, 'Employee profile required to check in.');
    const today = req.body.attendance_date || new Date().toISOString().slice(0, 10);
    const nowTime = req.body.check_in || new Date().toTimeString().slice(0, 5);
    db.run(
      `INSERT INTO employee_attendance (employee_id, attendance_date, status, check_in)
       VALUES (?, ?, 'Present', ?)
       ON CONFLICT(employee_id, attendance_date) DO UPDATE SET check_in = COALESCE(employee_attendance.check_in, excluded.check_in), status = 'Present', updated_at = datetime('now')`,
      [targetEmpId, today, nowTime]
    );
    res.status(201).json({ attendance: db.get('SELECT * FROM employee_attendance WHERE employee_id = ? AND attendance_date = ?', [targetEmpId, today]) });
  }));

  router.post('/attendance/check-out', asyncHandler(async (req, res) => {
    const targetEmpId = ['hr', 'admin'].includes(req.user.role) && req.body.employee_id
      ? Number(req.body.employee_id)
      : req.user.employee_id;
    if (!targetEmpId) throw new AppError(403, 'Employee profile required to check out.');
    const today = req.body.attendance_date || new Date().toISOString().slice(0, 10);
    const nowTime = req.body.check_out || new Date().toTimeString().slice(0, 5);
    const existing = db.get('SELECT * FROM employee_attendance WHERE employee_id = ? AND attendance_date = ?', [targetEmpId, today]);
    if (!existing) {
      db.run(
        `INSERT INTO employee_attendance (employee_id, attendance_date, status, check_in, check_out)
         VALUES (?, ?, 'Present', '09:00', ?)`,
        [targetEmpId, today, nowTime]
      );
    } else {
      db.run("UPDATE employee_attendance SET check_out = ?, updated_at = datetime('now') WHERE id = ?", [nowTime, existing.id]);
    }
    res.json({ attendance: db.get('SELECT * FROM employee_attendance WHERE employee_id = ? AND attendance_date = ?', [targetEmpId, today]) });
  }));

  router.patch('/attendance/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const aid = Number(req.params.id);
    const existing = db.get('SELECT * FROM employee_attendance WHERE id = ?', [aid]);
    if (!existing) throw new AppError(404, 'Attendance record not found.');
    const reasonText = String(req.body.reason ?? req.body.correction_reason ?? '').trim();
    if (!reasonText) {
      throw new AppError(400, 'A correction reason is required when manually editing attendance.');
    }
    const { status, check_in, check_out } = req.body;
    db.run(
      `UPDATE employee_attendance SET
         status = COALESCE(?, status),
         check_in = COALESCE(?, check_in),
         check_out = COALESCE(?, check_out),
         correction_reason = ?,
         corrected_by = ?,
         updated_at = datetime('now')
       WHERE id = ?`,
      [status || null, check_in || null, check_out || null, reasonText, req.user.id, aid]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.attendance_corrected',
      entityType: 'attendance',
      entityId: aid,
      details: { before: existing, after: { status, check_in, check_out }, reason: reasonText }
    });
    res.json({ attendance: db.get('SELECT * FROM employee_attendance WHERE id = ?', [aid]) });
  }));

  // Leave Management & Balances
  router.get('/leaves', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const leaves = db.all(
      `SELECT lr.*, u.full_name as employee_name, ep.employee_code, ep.department_id,
              d.name as department_name, r.code as employee_role, ru.full_name as reviewed_by_name
       FROM leave_requests lr
       JOIN employee_profiles ep ON ep.id = lr.employee_id
       JOIN users u ON u.id = ep.user_id
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN users ru ON ru.id = lr.reviewed_by
       ORDER BY lr.id DESC`
    );
    const year = Number(req.query.year || new Date().getFullYear());
    const emps = db.all('SELECT id FROM employee_profiles');
    for (const e of emps) ensureEmployeeLeaveBalances(db, e.id, year);
    const balances = db.all(
      `SELECT lb.*, u.full_name as employee_name, ep.employee_code,
              (lb.allocated_days - lb.used_days) as remaining_days
       FROM leave_balances lb
       JOIN employee_profiles ep ON ep.id = lb.employee_id
       JOIN users u ON u.id = ep.user_id
       WHERE lb.year = ?
       ORDER BY u.full_name ASC, lb.leave_type ASC`,
      [year]
    );
    const leaveTypes = db.all('SELECT * FROM leave_types ORDER BY id ASC');
    res.json({ leaves, balances, leaveTypes });
  }));

  router.get('/leaves/balances', asyncHandler(async (req, res) => {
    const year = Number(req.query.year || new Date().getFullYear());
    const canManage = ['hr', 'admin'].includes(req.user.role);
    const empId = canManage && req.query.employee_id ? Number(req.query.employee_id) : req.user.employee_id;
    if (!empId && !canManage) throw new AppError(403, 'Employee profile required.');
    if (empId) {
      ensureEmployeeLeaveBalances(db, empId, year);
      const balances = db.all(
        `SELECT *, (allocated_days - used_days) as remaining_days FROM leave_balances WHERE employee_id = ? AND year = ? ORDER BY leave_type`,
        [empId, year]
      );
      return res.json({ balances });
    }
    const emps = db.all('SELECT id FROM employee_profiles');
    for (const e of emps) ensureEmployeeLeaveBalances(db, e.id, year);
    const balances = db.all(
      `SELECT lb.*, u.full_name as employee_name, ep.employee_code,
              (lb.allocated_days - lb.used_days) as remaining_days
       FROM leave_balances lb
       JOIN employee_profiles ep ON ep.id = lb.employee_id
       JOIN users u ON u.id = ep.user_id
       WHERE lb.year = ?
       ORDER BY u.full_name ASC, lb.leave_type ASC`,
      [year]
    );
    return res.json({ balances });
  }));

  router.post('/leaves', asyncHandler(async (req, res) => {
    const canManage = ['hr', 'admin'].includes(req.user.role);
    const targetEmpId = canManage && req.body.employee_id ? Number(req.body.employee_id) : req.user.employee_id;
    if (!targetEmpId) throw new AppError(403, 'Staff employee profile required.');
    const { leave_type, start_date, end_date, reason } = req.body;
    if (!leave_type || !start_date || !end_date || !String(reason || '').trim()) {
      throw new AppError(400, 'Leave type, start date, end date, and reason are required.');
    }
    const requestedDays = daysBetweenInclusive(start_date, end_date);
    if (!requestedDays) throw new AppError(400, 'End date must be on or after start date.');

    const year = Number(String(start_date).slice(0, 4)) || new Date().getFullYear();
    ensureEmployeeLeaveBalances(db, targetEmpId, year);
    const bal = db.get('SELECT * FROM leave_balances WHERE employee_id = ? AND leave_type = ? AND year = ?', [targetEmpId, leave_type, year]);
    if (bal && (bal.allocated_days - bal.used_days) < requestedDays) {
      throw new AppError(400, `Insufficient ${leave_type} leave balance (${Math.max(0, bal.allocated_days - bal.used_days)} days remaining).`);
    }

    const info = db.run(
      'INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?)',
      [targetEmpId, leave_type, start_date, end_date, String(reason).trim()]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.leave_requested',
      entityType: 'leave_request',
      entityId: info.lastInsertRowid,
      details: { employee_id: targetEmpId, leave_type, start_date, end_date, days: requestedDays }
    });
    res.status(201).json({ leave: db.get('SELECT * FROM leave_requests WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.patch('/leaves/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const lid = Number(req.params.id);
    const lv = db.get('SELECT * FROM leave_requests WHERE id = ?', [lid]);
    if (!lv) throw new AppError(404, 'Leave request not found.');
    const { status } = req.body;
    if (!['Approved', 'Rejected', 'Pending'].includes(status)) {
      throw new AppError(400, 'Leave status must be Approved, Rejected, or Pending.');
    }

    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [lv.employee_id]);
    let blockedSlotsCount = 0;

    db.transaction(() => {
      db.run('UPDATE leave_requests SET status = ?, reviewed_by = ?, updated_at = datetime(\'now\') WHERE id = ?',
        [status, req.user.id, lid]);

      if (status === 'Approved' && lv.status !== 'Approved') {
        const days = daysBetweenInclusive(lv.start_date, lv.end_date) || 1;
        const year = Number(String(lv.start_date).slice(0, 4)) || new Date().getFullYear();
        ensureEmployeeLeaveBalances(db, lv.employee_id, year);
        db.run(
          `UPDATE leave_balances SET used_days = used_days + ?, updated_at = datetime('now')
           WHERE employee_id = ? AND leave_type = ? AND year = ?`,
          [days, lv.employee_id, lv.leave_type, year]
        );

        if (emp) {
          const doc = db.get('SELECT id FROM doctor_profiles WHERE user_id = ?', [emp.user_id]);
          if (doc) {
            const slotUpdate = db.run(
              `UPDATE appointment_slots SET status = 'Blocked', updated_at = datetime('now')
               WHERE doctor_id = ? AND slot_date >= ? AND slot_date <= ? AND status = 'Available'`,
              [doc.id, lv.start_date, lv.end_date]
            );
            blockedSlotsCount = Number(slotUpdate.changes || 0);
            const today = new Date().toISOString().slice(0, 10);
            if (today >= lv.start_date && today <= lv.end_date) {
              db.run("UPDATE doctor_profiles SET availability_status = 'On Leave', updated_at = datetime('now') WHERE id = ?", [doc.id]);
            }
          }
        }
      }

      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'hr.leave_reviewed',
        entityType: 'leave_request',
        entityId: lid,
        details: { from: lv.status, to: status, blockedSlotsCount }
      });
    })();

    if (emp) {
      createNotification(db, broker, {
        userId: emp.user_id,
        title: `Leave Request ${status}`,
        message: `Your ${lv.leave_type} leave (${lv.start_date} to ${lv.end_date}) was ${status.toLowerCase()}.`,
        eventType: 'hr:leave_updated'
      });
      if (blockedSlotsCount > 0 && broker) {
        broker.publish('doctor:updated', { doctorUserId: emp.user_id, leaveId: lid, blockedSlotsCount });
      }
    }

    res.json({
      leave: db.get('SELECT * FROM leave_requests WHERE id = ?', [lid]),
      blockedSlotsCount
    });
  }));

  // Shifts & Roster Management
  router.get('/shifts', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const deptId = req.query.department_id ? Number(req.query.department_id) : null;
    const empId = req.query.employee_id ? Number(req.query.employee_id) : null;
    const fromDate = req.query.from_date ? String(req.query.from_date) : null;
    const toDate = req.query.to_date ? String(req.query.to_date) : null;
    const conditions = ['1=1'];
    const params = [];
    if (deptId) { conditions.push('s.department_id = ?'); params.push(deptId); }
    if (empId) { conditions.push('s.employee_id = ?'); params.push(empId); }
    if (fromDate) { conditions.push('s.shift_date >= ?'); params.push(fromDate); }
    if (toDate) { conditions.push('s.shift_date <= ?'); params.push(toDate); }
    const shifts = db.all(
      `SELECT s.*, u.full_name as employee_name, ep.employee_code, r.name as role_name, d.name as department_name
       FROM shifts s
       JOIN employee_profiles ep ON ep.id = s.employee_id
       JOIN users u ON u.id = ep.user_id
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = s.department_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY s.shift_date ASC, s.start_time ASC`,
      params
    );
    res.json({ shifts });
  }));

  router.post('/shifts', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const { employee_id, department_id = null, shift_date, start_time, end_time, shift_name = 'Day Shift', notes = '' } = req.body;
    const eid = Number(employee_id);
    if (!eid || !shift_date || !start_time || !end_time) {
      throw new AppError(400, 'employee_id, shift_date, start_time, and end_time are required.');
    }
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');

    assertNoShiftOverlap(db, eid, shift_date, start_time, end_time);
    const resolvedDept = department_id ? Number(department_id) : emp.department_id;
    const info = db.run(
      `INSERT INTO shifts (employee_id, department_id, shift_date, start_time, end_time, shift_name, notes, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?)`,
      [eid, resolvedDept, shift_date, start_time, end_time, shift_name, notes || null, req.user.id]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.shift_created',
      entityType: 'shift',
      entityId: info.lastInsertRowid,
      details: { employee_id: eid, shift_date, start_time, end_time, shift_name }
    });
    res.status(201).json({ shift: db.get('SELECT * FROM shifts WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.patch('/shifts/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const sid = Number(req.params.id);
    const existing = db.get('SELECT * FROM shifts WHERE id = ?', [sid]);
    if (!existing) throw new AppError(404, 'Shift not found.');
    const nextEmpId = req.body.employee_id ? Number(req.body.employee_id) : existing.employee_id;
    const nextDate = req.body.shift_date || existing.shift_date;
    const nextStart = req.body.start_time || existing.start_time;
    const nextEnd = req.body.end_time || existing.end_time;
    const nextStatus = req.body.status || existing.status;

    if (nextStatus !== 'Cancelled') {
      assertNoShiftOverlap(db, nextEmpId, nextDate, nextStart, nextEnd, sid);
    }

    db.run(
      `UPDATE shifts SET
         employee_id = ?, department_id = COALESCE(?, department_id),
         shift_date = ?, start_time = ?, end_time = ?,
         shift_name = COALESCE(?, shift_name),
         notes = COALESCE(?, notes),
         status = ?,
         updated_at = datetime('now')
       WHERE id = ?`,
      [
        nextEmpId,
        req.body.department_id !== undefined ? (req.body.department_id ? Number(req.body.department_id) : null) : existing.department_id,
        nextDate,
        nextStart,
        nextEnd,
        req.body.shift_name || null,
        req.body.notes !== undefined ? req.body.notes : null,
        nextStatus,
        sid
      ]
    );
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.shift_updated', entityType: 'shift', entityId: sid, details: req.body });
    res.json({ shift: db.get('SELECT * FROM shifts WHERE id = ?', [sid]) });
  }));

  router.post('/shifts/swap', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const { shift_a_id, shift_b_id } = req.body;
    const shiftA = db.get('SELECT * FROM shifts WHERE id = ?', [Number(shift_a_id)]);
    const shiftB = db.get('SELECT * FROM shifts WHERE id = ?', [Number(shift_b_id)]);
    if (!shiftA || !shiftB) throw new AppError(404, 'Both shifts are required for swapping.');
    if (shiftA.employee_id === shiftB.employee_id) throw new AppError(400, 'Cannot swap two shifts owned by the same employee.');

    assertNoShiftOverlap(db, shiftA.employee_id, shiftB.shift_date, shiftB.start_time, shiftB.end_time, shiftA.id);
    assertNoShiftOverlap(db, shiftB.employee_id, shiftA.shift_date, shiftA.start_time, shiftA.end_time, shiftB.id);

    db.transaction(() => {
      db.run("UPDATE shifts SET employee_id = ?, status = 'Swapped', updated_at = datetime('now') WHERE id = ?", [shiftB.employee_id, shiftA.id]);
      db.run("UPDATE shifts SET employee_id = ?, status = 'Swapped', updated_at = datetime('now') WHERE id = ?", [shiftA.employee_id, shiftB.id]);
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'hr.shifts_swapped',
        entityType: 'shift',
        entityId: `${shiftA.id}<->${shiftB.id}`,
        details: { shiftA: shiftA.id, shiftB: shiftB.id }
      });
    })();
    res.json({
      swapped: true,
      shiftA: db.get('SELECT * FROM shifts WHERE id = ?', [shiftA.id]),
      shiftB: db.get('SELECT * FROM shifts WHERE id = ?', [shiftB.id])
    });
  }));

  router.delete('/shifts/:id', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const sid = Number(req.params.id);
    const existing = db.get('SELECT * FROM shifts WHERE id = ?', [sid]);
    if (!existing) throw new AppError(404, 'Shift not found.');
    db.run('DELETE FROM shifts WHERE id = ?', [sid]);
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.shift_deleted', entityType: 'shift', entityId: sid });
    res.json({ deleted: true, id: sid });
  }));

  // Doctor Availability (Non-Clinical HR View — strictly excludes appointments/patient info)
  router.get('/doctors-availability', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const doctors = db.all(
      `SELECT dp.id as doctor_id, dp.user_id, dp.doctor_code, dp.qualification, dp.availability_status,
              dp.working_days, dp.slot_minutes, dp.is_active,
              u.full_name, u.email, u.phone,
              d.id as department_id, d.name as department_name,
              sp.name as specialty_name,
              ep.id as employee_id, ep.employee_code
       FROM doctor_profiles dp
       JOIN users u ON u.id = dp.user_id
       LEFT JOIN departments d ON d.id = dp.department_id
       LEFT JOIN specialties sp ON sp.id = dp.specialty_id
       LEFT JOIN employee_profiles ep ON ep.user_id = dp.user_id
       ORDER BY u.full_name ASC`
    );
    const schedules = db.all(
      `SELECT ds.id, ds.doctor_id, ds.day_of_week, ds.start_time, ds.end_time, ds.slot_minutes, ds.break_start, ds.break_end, ds.is_active
       FROM doctor_schedules ds
       WHERE ds.is_active = 1
       ORDER BY ds.doctor_id ASC, ds.day_of_week ASC`
    );
    const approvedLeaves = db.all(
      `SELECT lr.id, lr.employee_id, lr.leave_type, lr.start_date, lr.end_date, lr.status, dp.id as doctor_id
       FROM leave_requests lr
       JOIN employee_profiles ep ON ep.id = lr.employee_id
       JOIN doctor_profiles dp ON dp.user_id = ep.user_id
       WHERE lr.status = 'Approved'
       ORDER BY lr.start_date DESC`
    );
    const scheduleMap = new Map();
    for (const s of schedules) {
      if (!scheduleMap.has(s.doctor_id)) scheduleMap.set(s.doctor_id, []);
      scheduleMap.get(s.doctor_id).push(s);
    }
    const leaveMap = new Map();
    for (const l of approvedLeaves) {
      if (!leaveMap.has(l.doctor_id)) leaveMap.set(l.doctor_id, []);
      leaveMap.get(l.doctor_id).push(l);
    }
    res.json({
      doctors: doctors.map((doc) => ({
        ...doc,
        schedules: scheduleMap.get(doc.doctor_id) || [],
        approvedLeaves: leaveMap.get(doc.doctor_id) || []
      }))
    });
  }));

  // Payroll Structures, Run & Payslips
  router.get('/payroll', requirePermission('payroll.manage'), asyncHandler(async (req, res) => {
    const period = req.query.pay_period ? String(req.query.pay_period) : null;
    const where = period ? 'WHERE pr.pay_period = ?' : '';
    const params = period ? [period] : [];
    const payroll = db.all(
      `SELECT pr.*, u.full_name as employee_name, ep.employee_code, ep.designation, d.name as department_name,
              ps.id as payslip_id, ps.payslip_ref, ps.issued_at,
              ps.basic_salary, ps.allowances, ps.tax_amount, ps.other_deductions
       FROM payroll pr
       JOIN employee_profiles ep ON ep.id = pr.employee_id
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN payslips ps ON ps.payroll_id = pr.id
       ${where}
       ORDER BY pr.pay_period DESC, pr.id DESC`,
      params
    );
    res.json({ payroll });
  }));

  router.get('/payroll/structures', requirePermission('payroll.manage'), asyncHandler(async (_req, res) => {
    const structures = db.all(
      `SELECT ep.id as employee_id, ep.employee_code, u.full_name as employee_name, d.name as department_name,
              ep.base_salary,
              COALESCE(pst.basic_salary, ep.base_salary) as basic_salary,
              COALESCE(pst.hra_allowance, 0) as hra_allowance,
              COALESCE(pst.medical_allowance, 0) as medical_allowance,
              COALESCE(pst.transport_allowance, 0) as transport_allowance,
              COALESCE(pst.tax_rate, 10) as tax_rate,
              COALESCE(pst.other_deductions, 0) as other_deductions
       FROM employee_profiles ep
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN payroll_structures pst ON pst.employee_id = ep.id
       ORDER BY u.full_name ASC`
    );
    res.json({ structures });
  }));

  router.put('/payroll/structures/:employeeId', requirePermission('payroll.manage'), asyncHandler(async (req, res) => {
    const eid = Number(req.params.employeeId);
    const emp = db.get('SELECT * FROM employee_profiles WHERE id = ?', [eid]);
    if (!emp) throw new AppError(404, 'Employee not found.');
    const basic = Number(req.body.basic_salary ?? emp.base_salary);
    const hra = Number(req.body.hra_allowance ?? 0);
    const medical = Number(req.body.medical_allowance ?? 0);
    const transport = Number(req.body.transport_allowance ?? 0);
    const taxRate = Number(req.body.tax_rate ?? 10);
    const otherDeductions = Number(req.body.other_deductions ?? 0);
    if (basic < 0 || hra < 0 || medical < 0 || transport < 0 || taxRate < 0 || taxRate > 60 || otherDeductions < 0) {
      throw new AppError(400, 'Invalid payroll structure amounts.');
    }
    db.transaction(() => {
      db.run(
        `INSERT INTO payroll_structures (employee_id, basic_salary, hra_allowance, medical_allowance, transport_allowance, tax_rate, other_deductions, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(employee_id) DO UPDATE SET
           basic_salary = excluded.basic_salary,
           hra_allowance = excluded.hra_allowance,
           medical_allowance = excluded.medical_allowance,
           transport_allowance = excluded.transport_allowance,
           tax_rate = excluded.tax_rate,
           other_deductions = excluded.other_deductions,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
        [eid, basic, hra, medical, transport, taxRate, otherDeductions, req.user.id]
      );
      db.run("UPDATE employee_profiles SET base_salary = ?, updated_at = datetime('now') WHERE id = ?", [basic, eid]);
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'hr.payroll_structure_updated',
        entityType: 'payroll_structure',
        entityId: eid,
        details: { basic, hra, medical, transport, taxRate, otherDeductions }
      });
    })();
    res.json({ structure: db.get('SELECT * FROM payroll_structures WHERE employee_id = ?', [eid]) });
  }));

  router.post('/payroll/run', requirePermission('payroll.manage'), asyncHandler(async (req, res) => {
    const period = req.body.pay_period || new Date().toISOString().slice(0, 7);
    const emps = db.all("SELECT id, base_salary FROM employee_profiles WHERE employment_status = 'Active'");
    db.transaction(() => {
      for (const e of emps) {
        const pst = db.get('SELECT * FROM payroll_structures WHERE employee_id = ?', [e.id]);
        const basic = Number(pst?.basic_salary ?? e.base_salary ?? 0);
        const allowances = Number((Number(pst?.hra_allowance || 0) + Number(pst?.medical_allowance || 0) + Number(pst?.transport_allowance || 0)).toFixed(2));
        const gross = Number((basic + allowances).toFixed(2));
        const taxRate = Number(pst?.tax_rate ?? 10);
        const taxAmount = Number(((gross * taxRate) / 100).toFixed(2));
        const otherDeductions = Number(pst?.other_deductions ?? 0);
        const deductions = Number((taxAmount + otherDeductions).toFixed(2));
        const net = Number(Math.max(0, gross - deductions).toFixed(2));
        db.run(
          `INSERT OR IGNORE INTO payroll (pay_period, employee_id, gross_salary, deductions, net_salary, status, processed_by)
           VALUES (?, ?, ?, ?, ?, 'Processed', ?)`,
          [period, e.id, gross, deductions, net, req.user.id]
        );
        const pr = db.get('SELECT id FROM payroll WHERE pay_period = ? AND employee_id = ?', [period, e.id]);
        db.run(
          `INSERT OR IGNORE INTO payslips (payroll_id, payslip_ref, basic_salary, allowances, tax_amount, other_deductions, net_salary)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [pr.id, `PS-${period}-${e.id}`, basic, allowances, taxAmount, otherDeductions, net]
        );
      }
    })();
    logAudit(db, { actorUserId: req.user.id, actorRole: req.user.role, action: 'hr.payroll_processed', entityType: 'payroll', entityId: period });
    res.status(201).json({ message: `Payroll processed for ${period}.` });
  }));

  router.get('/payroll/:id/payslip', asyncHandler(async (req, res) => {
    const pid = Number(req.params.id);
    const row = db.get(
      `SELECT pr.*, ps.id as payslip_id, ps.payslip_ref, ps.issued_at,
              ps.basic_salary, ps.allowances, ps.tax_amount, ps.other_deductions,
              ep.employee_code, ep.designation, ep.joining_date,
              u.full_name as employee_name, u.email as employee_email,
              d.name as department_name, b.name as branch_name
       FROM payroll pr
       JOIN employee_profiles ep ON ep.id = pr.employee_id
       JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN branches b ON b.id = ep.branch_id
       LEFT JOIN payslips ps ON ps.payroll_id = pr.id
       WHERE pr.id = ?`,
      [pid]
    );
    if (!row) throw new AppError(404, 'Payroll record not found.');
    const canManage = ['hr', 'admin'].includes(req.user.role);
    if (!canManage && Number(row.employee_id) !== Number(req.user.employee_id)) {
      throw new AppError(403, 'Not authorized to access this payslip.');
    }
    res.json({ payslip: row });
  }));

  // HR Announcements & Staff Notices
  router.get('/announcements', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const announcements = db.all(
      `SELECT a.*, u.full_name as created_by_name, d.name as department_name
       FROM announcements a
       LEFT JOIN users u ON u.id = a.created_by
       LEFT JOIN departments d ON d.id = a.department_id
       ORDER BY a.id DESC LIMIT 60`
    );
    res.json({ announcements });
  }));

  router.post('/announcements', requirePermission('hr.manage'), asyncHandler(async (req, res) => {
    const {
      title, body, priority = 'Normal', department_id = null,
      start_date = null, expiry_date = null
    } = req.body;
    if (!title || !body) throw new AppError(400, 'Announcement title and message body are required.');
    const startDate = start_date || new Date().toISOString().slice(0, 10);
    const expiryDate = expiry_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const deptId = department_id ? Number(department_id) : null;

    const info = db.run(
      `INSERT INTO announcements (title, body, priority, start_date, expiry_date, status, category, department_id, published_at, created_by)
       VALUES (?, ?, ?, ?, ?, 'Published', 'HR Notice', ?, datetime('now'), ?)`,
      [String(title).trim(), String(body).trim(), priority, startDate, expiryDate, deptId, req.user.id]
    );

    const audienceType = deptId ? 'Department' : 'All Staff';
    const audienceVal = deptId ? String(deptId) : 'staff';
    db.run(
      'INSERT INTO announcement_audience (announcement_id, audience_type, audience_value) VALUES (?, ?, ?)',
      [info.lastInsertRowid, audienceType, audienceVal]
    );

    if (deptId) {
      const targetUsers = db.all(
        `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.is_active = 1 AND r.is_staff = 1 AND u.department_id = ?`,
        [deptId]
      );
      for (const tu of targetUsers) {
        createNotification(db, broker, {
          userId: tu.id,
          title: `HR Notice: ${String(title).trim()}`,
          message: String(body).trim(),
          eventType: 'hr:announcement'
        });
      }
    } else {
      const staffRoles = db.all('SELECT code FROM roles WHERE is_staff = 1').map((r) => r.code);
      createNotification(db, broker, {
        roles: staffRoles,
        title: `HR Notice: ${String(title).trim()}`,
        message: String(body).trim(),
        eventType: 'hr:announcement'
      });
    }

    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'hr.announcement_published',
      entityType: 'announcement',
      entityId: info.lastInsertRowid,
      details: { title, department_id: deptId, priority }
    });

    res.status(201).json({ announcement: db.get('SELECT * FROM announcements WHERE id = ?', [info.lastInsertRowid]) });
  }));

  // HR Reports (Workforce, Attendance, Leave, Payroll, Recruitment)
  router.get('/reports', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const departmentDistribution = db.all(
      `SELECT COALESCE(d.name, 'Unassigned') as label, COUNT(ep.id) as value,
              SUM(CASE WHEN ep.employment_status = 'Active' THEN 1 ELSE 0 END) as active_count
       FROM employee_profiles ep LEFT JOIN departments d ON d.id = ep.department_id
       GROUP BY ep.department_id ORDER BY value DESC`
    );
    const employmentTypeBreakdown = db.all(
      `SELECT COALESCE(employment_type, 'Full-Time') as label, COUNT(*) as value FROM employee_profiles GROUP BY employment_type`
    );
    const vacancyReport = db.all(
      `SELECT jv.vacancy_code, jv.title, d.name as department, jv.status, jv.positions, jv.opening_date, jv.closing_date,
              COUNT(ja.id) as total_applicants,
              SUM(CASE WHEN ja.status IN ('Selected','Offer Issued','Joined') THEN 1 ELSE 0 END) as selected_count
       FROM job_vacancies jv
       LEFT JOIN departments d ON d.id = jv.department_id
       LEFT JOIN job_applications ja ON ja.vacancy_id = jv.id
       GROUP BY jv.id ORDER BY jv.id DESC`
    );
    const recruitmentFunnel = db.all(
      `SELECT status as label, COUNT(*) as value FROM job_applications GROUP BY status`
    );
    const interviewSummary = db.all(
      `SELECT COALESCE(outcome, 'Pending') as label, COUNT(*) as value, ROUND(AVG(rating), 2) as avg_rating
       FROM interviews GROUP BY outcome`
    );
    const offerSummary = db.all(
      `SELECT status as label, COUNT(*) as value, ROUND(AVG(offered_salary), 2) as avg_salary
       FROM offers GROUP BY status`
    );
    const headcountSummary = db.get(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN employment_status = 'Active' THEN 1 ELSE 0 END) as active,
              SUM(CASE WHEN employment_status != 'Active' THEN 1 ELSE 0 END) as inactive
       FROM employee_profiles`
    );
    const attendanceSummary = db.all(
      `SELECT status as label, COUNT(*) as value FROM employee_attendance GROUP BY status`
    );
    const leaveSummary = db.all(
      `SELECT status as label, COUNT(*) as value FROM leave_requests GROUP BY status`
    );
    const payrollSummary = db.all(
      `SELECT pay_period as label, COUNT(*) as employees_paid,
              ROUND(SUM(gross_salary), 2) as total_gross,
              ROUND(SUM(deductions), 2) as total_deductions,
              ROUND(SUM(net_salary), 2) as total_net
       FROM payroll GROUP BY pay_period ORDER BY pay_period DESC LIMIT 12`
    );

    res.json({
      generatedAt: new Date().toISOString(),
      departmentDistribution,
      employmentTypeBreakdown,
      vacancyReport,
      recruitmentFunnel,
      interviewSummary,
      offerSummary,
      headcountSummary,
      attendanceSummary,
      leaveSummary,
      payrollSummary
    });
  }));

  // HR Audit Logs
  router.get('/audit-logs', requirePermission('hr.manage'), asyncHandler(async (_req, res) => {
    const logs = db.all(
      `SELECT al.*, u.full_name as actor_name, u.email as actor_email
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_user_id
       WHERE al.action LIKE 'hr.%' OR al.action LIKE 'auth.hr%'
       ORDER BY al.id DESC LIMIT 120`
    );
    res.json({ logs });
  }));

  return router;
}
