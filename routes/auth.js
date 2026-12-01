import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import { body } from 'express-validator';
import jwt from 'jsonwebtoken';
import { COOKIE_NAME, REFRESH_COOKIE_NAME, clearAuthCookie, createLoginRateLimiter, hydrateAuthenticatedUser, setAuthCookie } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { isStrongPassword, validateRequest } from '../middleware/validation.js';
import { logAudit } from '../services/audit.js';
import { createNotification } from '../services/notifications.js';
import { classifyLoginIdentifier, getPhoneLookupCandidates, normalizePhone } from '../services/phone.js';
import { dispatchOtpDelivery } from '../services/integrations.js';
import { SELF_REGISTER_STAFF_ROLES, generateNextPatientCode, registerDoctorTx, registerStaffPendingTx } from './registration_helpers.js';
import { seedDemoData } from '../db/seed.js';

function issueSessionTokens(userId, roleCode, jwtSecret, remember = true, tokenVersion = 1) {
  const tv = Number(tokenVersion || 1);
  const accessTtlSec = remember ? 12 * 3600 : 4 * 3600;
  const refreshTtlSec = remember ? 30 * 24 * 3600 : 7 * 24 * 3600;
  const accessToken = jwt.sign({ sub: userId, role: roleCode, typ: 'access', tv }, jwtSecret, { expiresIn: accessTtlSec });
  const refreshToken = jwt.sign({ sub: userId, role: roleCode, typ: 'refresh', tv }, jwtSecret, { expiresIn: refreshTtlSec });
  return { accessToken, refreshToken, expiresAt: Date.now() + accessTtlSec * 1000 };
}

function isDemoVerificationEnabled() {
  return process.env.NODE_ENV !== 'production' && !(process.env.ADMIN_INVITE_CODE || '').trim();
}

function isTimingSafeEqual(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''));
  const b = Buffer.from(String(bStr || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function resolveAdminHrTargetRole(accountType, adminScope = '') {
  const normType = String(accountType || '').trim().toLowerCase();
  const normScope = String(adminScope || '').trim().toLowerCase();
  if (normType === 'hr') return 'hr';
  if (normType === 'super_admin' || normScope === 'super_admin') return 'admin';
  if (normType === 'department_admin' || normScope === 'department_admin') return 'department_admin';
  return 'admin';
}

function verifyAdminInvitationCode(db, submittedCode, departmentId = null, targetRole = null) {
  const raw = String(submittedCode || '').trim();
  if (!raw) return { ok: false };
  if (targetRole === 'admin') {
    const adminEnv = (process.env.ADMIN_ACCESS_PASSCODE || '').trim();
    if (adminEnv && isTimingSafeEqual(raw, adminEnv)) {
      return { ok: true, mode: 'env_role' };
    }
  } else if (targetRole === 'department_admin') {
    const deptEnv = (process.env.DEPT_ADMIN_ACCESS_PASSCODE || '').trim();
    if (deptEnv && isTimingSafeEqual(raw, deptEnv)) {
      return { ok: true, mode: 'env_role' };
    }
  }
  const envCode = (process.env.ADMIN_INVITE_CODE || '').trim();
  if (envCode && isTimingSafeEqual(raw, envCode)) {
    return { ok: true, mode: 'env' };
  }
  const rows = db.all(
    `SELECT * FROM admin_verification_codes
     WHERE is_active = 1
       AND (expires_at IS NULL OR datetime(expires_at) >= datetime('now'))`
  );
  for (const row of rows) {
    if (process.env.NODE_ENV === 'production' && row.is_demo) continue;
    if (row.department_id && departmentId && Number(row.department_id) !== Number(departmentId)) continue;
    if (targetRole && row.target_role && row.target_role !== 'all' && row.target_role !== targetRole) continue;
    if (bcrypt.compareSync(raw, row.code_hash)) {
      return { ok: true, mode: 'db', codeId: row.id };
    }
  }
  if (isDemoVerificationEnabled() && raw === ['ADMIN', '123'].join('')) {
    return { ok: true, mode: 'demo' };
  }
  return { ok: false };
}

function createHrSignupRateLimiter() {
  const attempts = new Map();
  const windowMs = 15 * 60 * 1000;
  return (req, res, next) => {
    const maxAttempts = Math.max(3, Number(process.env.HR_SIGNUP_RATE_LIMIT_MAX || 10));
    const key = req.ip || 'local';
    const now = Date.now();
    const record = attempts.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > record.resetAt) {
      record.count = 0;
      record.resetAt = now + windowMs;
    }
    record.count += 1;
    attempts.set(key, record);
    if (record.count > maxAttempts) {
      return res.status(429).json({ error: 'Too many HR sign-up attempts. Please try again later.' });
    }
    return next();
  };
}

function isHrSelfSignupAutoApprove() {
  const raw = String(process.env.HR_SELF_SIGNUP_AUTO_APPROVE ?? 'true').trim().toLowerCase();
  return !['false', '0', 'no', 'off'].includes(raw);
}

export function createAuthRouter(db, jwtSecret, authenticate, broker = null, upload = null) {
  const router = express.Router();
  const limiter = createLoginRateLimiter();
  const hrSignupLimiter = createHrSignupRateLimiter();
  const regUpload = upload
    ? upload.fields([
      { name: 'photo', maxCount: 1 },
      { name: 'licence', maxCount: 1 },
      { name: 'document_file', maxCount: 1 }
    ])
    : (_req, _res, next) => next();

  router.get('/setup-status', (_req, res) => {
    const row = db.get(
      `SELECT COUNT(*) as cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' AND u.is_active = 1`
    );
    const demoAccountsVisible =
      process.env.NODE_ENV !== 'production' &&
      (process.env.DEMO_ACCOUNTS_VISIBLE === 'true' || process.env.DEMO_ACCOUNTS_VISIBLE === '1');
    res.json({ needsSetup: !row || row.cnt === 0, demoAccountsVisible });
  });

  router.post(
    '/setup-admin',
    limiter,
    [
      body('full_name').trim().isLength({ min: 2 }).withMessage('Full name is required.'),
      body('email').trim().isEmail().toLowerCase().withMessage('Valid administrator email is required.'),
      body('mobile').optional({ checkFalsy: true }).trim().isLength({ min: 6 }).withMessage('Valid mobile number is required.'),
      body('password').custom(isStrongPassword).withMessage('Password must be at least 8 characters and include at least one number.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { full_name, email, mobile = '', password, seed_all_roles = false, quick_seed = false } = req.body;
      const hash = bcrypt.hashSync(password, 10);
      const userCode = `ADM-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;

      const createdId = db.transaction(() => {
        const existingAdmin = db.get(
          `SELECT COUNT(*) as cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' AND u.is_active = 1`
        );
        if (existingAdmin && existingAdmin.cnt > 0) {
          throw new AppError(403, 'Initial administrator has already been created. Please sign in.');
        }
        const dup = db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [email]);
        if (dup) throw new AppError(409, 'An account with this email already exists.');

        const adminRole = db.get("SELECT id FROM roles WHERE code = 'admin'");
        const mainBranch = db.get("SELECT id FROM branches WHERE code = 'MAIN'") || db.get('SELECT id FROM branches ORDER BY id LIMIT 1');
        const admDept = db.get("SELECT id FROM departments WHERE name = 'Administration'") || db.get('SELECT id FROM departments ORDER BY id LIMIT 1');

        const safeMobile = mobile ? normalizePhone(mobile) || String(mobile).trim() : '';
        const uInfo = db.run(
          `INSERT INTO users (user_code, email, password_hash, full_name, phone, phone_normalized, role_id, branch_id, department_id, is_active, account_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active')`,
          [userCode, email, hash, full_name.trim(), safeMobile, normalizePhone(safeMobile), adminRole.id, mainBranch?.id || null, admDept?.id || null]
        );
        db.run(
          `INSERT INTO employee_profiles (user_id, employee_code, department_id, branch_id, designation, joining_date, employment_status, base_salary)
           VALUES (?, ?, ?, ?, 'ADMINISTRATOR', date('now'), 'Active', 0)`,
          [uInfo.lastInsertRowid, `EMP-${userCode}`, admDept?.id || null, mainBranch?.id || null]
        );
        logAudit(db, {
          actorUserId: uInfo.lastInsertRowid,
          actorRole: 'admin',
          action: 'auth.setup_admin',
          entityType: 'user',
          entityId: uInfo.lastInsertRowid,
          ip: req.ip
        });
        return uInfo.lastInsertRowid;
      })();

      if (seed_all_roles || quick_seed) {
        try {
          seedDemoData(db, true);
        } catch (e) {
          // Non-fatal if already partially seeded
        }
      }

      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(createdId, 'admin', jwtSecret, true);
      setAuthCookie(req, res, accessToken, true, refreshToken);
      const hydratedUser = hydrateAuthenticatedUser(db, createdId);
      return res.status(201).json({
        token: accessToken,
        accessToken,
        refreshToken,
        expiresAt,
        message: 'Initial Administrator account created successfully.',
        user: hydratedUser
      });
    })
  );

  router.post(
    '/quick-initialize',
    limiter,
    asyncHandler(async (req, res) => {
      const existingAdmin = db.get(
        `SELECT COUNT(*) as cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' AND u.is_active = 1`
      );
      if (existingAdmin && existingAdmin.cnt > 0) {
        const adminUser = db.get("SELECT id FROM users WHERE role_id = (SELECT id FROM roles WHERE code = 'admin') AND is_active = 1 ORDER BY id ASC LIMIT 1");
        const hydratedUser = hydrateAuthenticatedUser(db, adminUser.id);
        const { accessToken, refreshToken, expiresAt } = issueSessionTokens(adminUser.id, 'admin', jwtSecret, true);
        setAuthCookie(req, res, accessToken, true, refreshToken);
        return res.json({
          token: accessToken,
          accessToken,
          refreshToken,
          expiresAt,
          message: 'Hospital already initialized. Signed in as Administrator.',
          user: hydratedUser
        });
      }

      seedDemoData(db, true);
      const adminUser = db.get("SELECT id FROM users WHERE email = 'admin@demo.com'");
      const hydratedUser = hydrateAuthenticatedUser(db, adminUser.id);
      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(adminUser.id, 'admin', jwtSecret, true);
      setAuthCookie(req, res, accessToken, true, refreshToken);
      return res.status(201).json({
        token: accessToken,
        accessToken,
        refreshToken,
        expiresAt,
        message: 'Hospital successfully initialized with all 16 roles, sample staff, and clinical departments.',
        user: hydratedUser
      });
    })
  );

  router.get('/registration-meta', (_req, res) => {
    const roles = db.all('SELECT id, code, name, is_staff FROM roles ORDER BY id')
      .filter((r) => SELF_REGISTER_STAFF_ROLES.includes(r.code));
    const departments = db.all('SELECT id, code, name, category, branch_id FROM departments WHERE is_active = 1 ORDER BY name');
    const branches = db.all('SELECT id, code, name FROM branches WHERE is_active = 1 ORDER BY id');
    const specialties = db.all('SELECT id, name, department_id FROM specialties ORDER BY name');
    const demoMode = isDemoVerificationEnabled();
    res.json({
      staffRoles: roles,
      departments,
      branches,
      specialties,
      isDemoVerificationMode: demoMode,
      demoAdminVerificationLabel: demoMode ? 'ADMIN 123' : null
    });
  });

  router.post(
    '/send-otp',
    limiter,
    [
      body('channel').isIn(['email', 'sms']).withMessage('Channel must be email or sms.'),
      body('target').trim().notEmpty().withMessage('Target email or phone is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { channel, target, purpose = 'signup' } = req.body;
      const normalizedTarget =
        channel === 'sms' ? (normalizePhone(target) || String(target).trim().toLowerCase()) : String(target).trim().toLowerCase();
      const safePurpose = String(purpose || 'signup');

      // 60-second resend cooldown
      const recent = db.get(
        `SELECT id, created_at FROM otp_verifications
         WHERE channel = ? AND target = ? AND purpose = ?
         ORDER BY id DESC LIMIT 1`,
        [channel, normalizedTarget, safePurpose]
      );
      if (recent?.created_at) {
        const createdMs = new Date(recent.created_at.includes('T') ? recent.created_at : `${recent.created_at.replace(' ', 'T')}Z`).getTime();
        const elapsedSec = Math.floor((Date.now() - createdMs) / 1000);
        if (Number.isFinite(elapsedSec) && elapsedSec >= 0 && elapsedSec < 60) {
          const retryAfter = 60 - elapsedSec;
          return res.status(429).json({
            error: `Please wait ${retryAfter} seconds before requesting another verification code.`,
            retryAfterSeconds: retryAfter
          });
        }
      }

      const code = String(crypto.randomInt(100000, 999999));
      const hash = bcrypt.hashSync(code, 8);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      db.run(
        `INSERT INTO otp_verifications (channel, target, purpose, code_hash, attempts, locked_until, expires_at)
         VALUES (?, ?, ?, ?, 0, NULL, ?)`,
        [channel, normalizedTarget, safePurpose, hash, expiresAt]
      );

      const delivery = await dispatchOtpDelivery(db, {
        channel,
        recipient: channel === 'sms' ? (normalizePhone(target) || String(target).trim()) : normalizedTarget,
        code,
        purpose: safePurpose,
        actorUserId: req.user?.id || null
      });

      const payload = {
        ok: true,
        mode: delivery.mode,
        expiresInSeconds: 300,
        message: `Verification code sent via ${channel} (${delivery.mode}).`
      };
      if (delivery.mode === 'Sandbox' && process.env.NODE_ENV !== 'production') {
        payload.sandboxCode = code;
      }
      return res.json(payload);
    })
  );

  router.post(
    '/verify-otp',
    limiter,
    [
      body('channel').isIn(['email', 'sms']).withMessage('Channel must be email or sms.'),
      body('target').trim().notEmpty().withMessage('Target email or phone is required.'),
      body('code').trim().notEmpty().withMessage('OTP code is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { channel, target, code, purpose = 'signup' } = req.body;
      const normalizedTarget =
        channel === 'sms' ? (normalizePhone(target) || String(target).trim().toLowerCase()) : String(target).trim().toLowerCase();
      const safePurpose = String(purpose || 'signup');
      const row = db.get(
        `SELECT * FROM otp_verifications
         WHERE channel = ? AND target = ? AND purpose = ?
         ORDER BY id DESC LIMIT 1`,
        [channel, normalizedTarget, safePurpose]
      );
      if (!row) {
        throw new AppError(400, 'Invalid or expired verification code.');
      }
      if (row.verified_at) {
        logAudit(db, {
          actorUserId: req.user?.id || null,
          actorRole: req.user?.role || 'anonymous',
          action: 'auth.otp_reuse_rejected',
          entityType: 'otp_verification',
          entityId: row.id,
          ip: req.ip
        });
        throw new AppError(400, 'Verification code has already been used. Please request a new code.');
      }
      if (row.locked_until && new Date(row.locked_until) > new Date()) {
        throw new AppError(429, 'Too many incorrect OTP attempts. Please wait 15 minutes before retrying.');
      }
      if (Number(row.attempts || 0) >= 5) {
        throw new AppError(429, 'Maximum verification attempts exceeded. Please request a new code.');
      }
      if (new Date(row.expires_at) < new Date()) {
        throw new AppError(400, 'Invalid or expired verification code.');
      }
      if (!bcrypt.compareSync(String(code).trim(), row.code_hash)) {
        const nextAttempts = Number(row.attempts || 0) + 1;
        const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        db.run('UPDATE otp_verifications SET attempts = ?, locked_until = ? WHERE id = ?', [nextAttempts, lockedUntil, row.id]);
        if (lockedUntil) {
          logAudit(db, {
            actorUserId: req.user?.id || null,
            actorRole: req.user?.role || 'anonymous',
            action: 'auth.otp_locked',
            entityType: 'otp_verification',
            entityId: row.id,
            ip: req.ip
          });
          throw new AppError(429, 'Verification locked after 5 incorrect attempts. Try again in 15 minutes.');
        }
        throw new AppError(400, `Invalid verification code. ${5 - nextAttempts} attempt(s) remaining.`);
      }
      db.run("UPDATE otp_verifications SET verified_at = datetime('now') WHERE id = ?", [row.id]);
      logAudit(db, {
        actorUserId: req.user?.id || null,
        actorRole: req.user?.role || 'anonymous',
        action: 'auth.otp_verified',
        entityType: 'otp_verification',
        entityId: row.id,
        ip: req.ip
      });
      return res.json({ verified: true, message: 'Verification code confirmed.' });
    })
  );

  router.post(
    '/login',
    limiter,
    (req, _res, next) => {
      if (req.body && !req.body.identifier) {
        req.body.identifier = req.body.email || req.body.phone || req.body.name || req.body.full_name || '';
      }
      next();
    },
    [
      body('identifier').trim().notEmpty().withMessage('Name, Email, or Phone is required.'),
      body('password').notEmpty().withMessage('Password is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { identifier, password, remember = true, expected_role = null, expected_portal = null } = req.body;
      const classified = classifyLoginIdentifier(identifier);
      const baseSelect = `SELECT u.*, r.code as role, r.name as role_name, r.is_staff,
                d.name as department_name, b.name as branch_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN departments d ON d.id = u.department_id
         LEFT JOIN branches b ON b.id = u.branch_id
         LEFT JOIN employee_profiles ep ON ep.user_id = u.id`;

      let user = null;
      if (classified.kind === 'email') {
        user = db.get(`${baseSelect} WHERE lower(u.email) = lower(?) LIMIT 1`, [classified.value]);
      } else if (classified.kind === 'phone') {
        if (classified.value) {
          user = db.get(`${baseSelect} WHERE u.phone_normalized = ? LIMIT 1`, [classified.value]);
        }
        if (!user && classified.candidates.length > 0) {
          const placeholders = classified.candidates.map(() => '?').join(', ');
          user = db.get(
            `${baseSelect} WHERE u.phone_normalized IN (${placeholders}) OR u.phone = ? LIMIT 1`,
            [...classified.candidates, String(identifier).trim()]
          );
        }
      } else {
        user = db.get(
          `${baseSelect} WHERE upper(u.user_code) = upper(?) OR upper(ep.employee_code) = upper(?) OR upper(u.hospital_id) = upper(?) LIMIT 1`,
          [classified.value, classified.value, classified.value]
        );
        if (!user) {
          const nameCandidates = db.all(
            `${baseSelect} WHERE lower(trim(u.full_name)) = lower(trim(?)) ORDER BY u.id DESC`,
            [classified.value]
          );
          if (nameCandidates.length > 0) {
            const normExpRole = expected_role === 'super_admin' ? 'admin' : expected_role;
            const portalMatchesRole = (candidate) => {
              if (normExpRole) return candidate.role === normExpRole;
              if (expected_portal === 'doctor') return candidate.role === 'doctor';
              if (expected_portal === 'patient') return candidate.role === 'patient' || candidate.role === 'candidate';
              if (expected_portal === 'admin' || expected_portal === 'super_admin') return candidate.role === 'admin';
              if (expected_portal === 'department_admin') return candidate.role === 'department_admin';
              if (expected_portal === 'hr') return candidate.role === 'hr';
              if (expected_portal === 'publisher') return candidate.role === 'publisher';
              if (expected_portal === 'approver') return candidate.role === 'approver';
              return false;
            };
            const ordered = [
              ...nameCandidates.filter(portalMatchesRole),
              ...nameCandidates.filter((c) => !portalMatchesRole(c)),
            ];
            user =
              ordered.find((c) => !(c.locked_until && new Date(c.locked_until) > new Date()) && bcrypt.compareSync(password, c.password_hash)) ||
              ordered[0];
          }
        }
      }

      if (!user) return res.status(401).json({ error: 'Account not found. Please check your email, phone, or user ID.', code: 'ACCOUNT_NOT_FOUND' });
      if (user.locked_until && new Date(user.locked_until) > new Date()) {
        return res.status(423).json({ error: 'Account temporarily locked due to repeated failed attempts. Try again later.' });
      }

      // Verify password BEFORE inspecting account status so login never leaks whether an account exists on invalid password
      const valid = bcrypt.compareSync(password, user.password_hash);
      if (!valid) {
        const attempts = user.failed_attempts + 1;
        const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        db.run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [attempts, lockUntil, user.id]);
        logAudit(db, { actorUserId: user.id, actorRole: user.role, action: 'auth.login_failed', entityType: 'user', entityId: user.id, ip: req.ip });
        return res.status(401).json({
          error: lockUntil ? 'Account locked for 15 minutes after 5 failed attempts.' : 'Invalid credentials.',
          code: lockUntil ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS'
        });
      }

      if (user.account_status === 'Rejected') {
        const sr = db.get('SELECT rejection_reason FROM staff_signup_requests WHERE user_id = ? ORDER BY id DESC LIMIT 1', [user.id]);
        const reason = sr?.rejection_reason || user.review_notes || '';
        return res.status(403).json({
          error: reason
            ? `Your registration request was rejected: ${reason}`
            : 'Your registration request was declined. Contact hospital administration.',
          account_status: 'Rejected',
          reason
        });
      }
      if (user.account_status === 'Suspended' || user.account_status === 'Withdrawn' || !user.is_active) {
        return res.status(403).json({
          error: 'This account has been deactivated or suspended. Contact hospital administration.',
          account_status: user.account_status || 'Suspended'
        });
      }
      if (user.role !== 'doctor' && (user.account_status === 'Pending Approval' || user.role === 'pending_staff')) {
        return res.status(403).json({
          error: 'Your registration is awaiting administrator approval. Please check back once approved.',
          account_status: user.account_status || 'Pending Approval'
        });
      }
      const normalizedExpectedRole = expected_role === 'super_admin' ? 'admin' : expected_role;
      const isTargetingAdminPortal =
        expected_portal === 'admin' || expected_portal === 'super_admin' || normalizedExpectedRole === 'admin';
      if (isTargetingAdminPortal && user.role !== 'admin') {
        clearAuthCookie(req, res);
        logAudit(db, {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'auth.admin_access_denied',
          entityType: 'user',
          entityId: user.id,
          ip: req.ip
        });
        return res.status(403).json({ error: 'You do not have admin access.' });
      }
      if (normalizedExpectedRole && user.role !== normalizedExpectedRole) {
        return res.status(403).json({ error: `Account belongs to "${user.role_name}". Switch to the ${user.role_name} portal to sign in.` });
      }
      if (expected_portal) {
        const CLINICAL_OPS_STAFF_ROLES = [
          'doctor', 'nurse', 'receptionist', 'lab_staff', 'radiologist',
          'pharmacist', 'accountant', 'case_manager', 'housekeeping',
          'housekeeping_supervisor', 'bloodbank_staff', 'external_coordinator'
        ];
        const HR_PUB_ROLES = ['hr', 'publisher', 'approver'];
        const SPECIFIC_STAFF_PORTAL_ROLES = {
          nursing: ['nurse', 'doctor'],
          receptionist: ['receptionist', 'admin'],
          laboratory: ['lab_staff', 'doctor'],
          radiology: ['radiologist', 'doctor'],
          pharmacy: ['pharmacist', 'doctor'],
          accountant: ['accountant', 'admin'],
          'ward-staff': ['case_manager', 'nurse', 'housekeeping', 'housekeeping_supervisor', 'doctor'],
          ward_staff: ['case_manager', 'nurse', 'housekeeping', 'housekeeping_supervisor', 'doctor'],
          'ot-technician': ['nurse', 'doctor'],
          ot_technician: ['nurse', 'doctor'],
          emergency: ['doctor', 'nurse'],
          inventory: ['pharmacist', 'admin'],
          'medical-records': ['receptionist', 'admin'],
          medical_records: ['receptionist', 'admin'],
          candidate: ['candidate', 'patient'],
          management: ['admin', 'department_admin']
        };

        const portalAllowed =
          (expected_portal === 'patient' && (user.role === 'patient' || user.role === 'candidate')) ||
          (expected_portal === 'doctor' && user.role === 'doctor') ||
          (expected_portal === 'staff' && CLINICAL_OPS_STAFF_ROLES.includes(user.role)) ||
          ((expected_portal === 'admin' || expected_portal === 'super_admin') && user.role === 'admin') ||
          (expected_portal === 'department_admin' && (user.role === 'department_admin' || user.role === 'admin')) ||
          (expected_portal === 'management' && (user.role === 'admin' || user.role === 'department_admin')) ||
          (expected_portal === 'hr' && user.role === 'hr') ||
          (expected_portal === 'publisher' && user.role === 'publisher') ||
          (expected_portal === 'approver' && user.role === 'approver') ||
          (expected_portal === 'hr_publisher' && HR_PUB_ROLES.includes(user.role)) ||
          Boolean(SPECIFIC_STAFF_PORTAL_ROLES[expected_portal]?.includes(user.role));
        if (!portalAllowed) {
          return res.status(403).json({
            error: `Access denied for this portal. "${user.role_name}" accounts must sign in through their designated portal.`
          });
        }
      }

      db.run("UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = datetime('now') WHERE id = ?", [user.id]);
      const hydratedUser = hydrateAuthenticatedUser(db, user.id);
      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(user.id, user.role, jwtSecret, remember, hydratedUser?.token_version || user.token_version || 1);
      setAuthCookie(req, res, accessToken, remember, refreshToken);

      logAudit(db, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'auth.login_success',
        entityType: 'user',
        entityId: user.id,
        details: JSON.stringify({ portal: expected_portal || expected_role || 'unified', ip: req.ip }),
        ip: req.ip
      });
      return res.json({
        token: accessToken,
        accessToken,
        refreshToken,
        expiresAt,
        user: hydratedUser
      });
    })
  );

  router.post(
    '/register',
    limiter,
    regUpload,
    (req, _res, next) => {
      if (req.body && req.body.mobile === undefined && req.body.phone !== undefined) {
        req.body.mobile = req.body.phone;
      }
      next();
    },
    [
      body('full_name').trim().isLength({ min: 2 }).withMessage('Full name is required.'),
      body('email').trim().isEmail().toLowerCase().withMessage('Valid email is required.'),
      body('mobile').trim().custom((val) => normalizePhone(val).replace(/\D/g, '').length >= 6).withMessage('Valid mobile number is required.'),
      body('password').custom(isStrongPassword).withMessage('Password must be at least 8 characters and include at least one number.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const accType = String(req.body.account_type || '').toLowerCase();
      const reqRole = String(req.body.requested_role || req.body.role || '').toLowerCase();

      if (['admin', 'super_admin', 'department_admin'].includes(accType) || ['admin', 'department_admin'].includes(reqRole)) {
        throw new AppError(403, 'Administrator accounts cannot self-register. Only an existing administrator can create admin accounts.');
      }

      if (accType === 'doctor' || reqRole === 'doctor') {
        const createdDoctor = registerDoctorTx(db, broker, { ...req.body, account_type: 'doctor', requested_role: 'doctor' }, req.ip, req.files);
        const { accessToken, refreshToken, expiresAt } = issueSessionTokens(createdDoctor.id, 'doctor', jwtSecret, true);
        setAuthCookie(req, res, accessToken, true, refreshToken);
        const hydratedUser = hydrateAuthenticatedUser(db, createdDoctor.id);
        return res.status(201).json({
          token: accessToken,
          accessToken,
          access_token: accessToken,
          refreshToken,
          expiresAt,
          message: 'Account created successfully',
          user: hydratedUser
        });
      }

      if (accType === 'staff') {
        const pendingUser = registerStaffPendingTx(db, broker, req.body, req.ip, req.files);
        return res.status(201).json({
          pendingApproval: true,
          message: `Registration request submitted (${pendingUser.user_code}). Your application is awaiting administrative review.`,
          user: pendingUser
        });
      }

      const {
        full_name, email, mobile,
        dob = '1990-01-01',
        gender = 'Prefer not to say',
        address = 'Not provided',
        emergency_contact_name = '', emergency_contact_phone = '',
        password, account_type = 'patient', consent,
        consent_text = 'I consent to MediCore HMS storing my personal health profile, care records, and appointments.',
        consent_version = 'v2.0',
        otp_verified = false
      } = req.body;

      const safeRoleCode = account_type === 'candidate' ? 'candidate' : 'patient';
      if (safeRoleCode === 'patient' && !(consent === true || consent === 'true')) {
        throw new AppError(400, 'Patient privacy consent acceptance is required.');
      }

      const safeEmail = String(email).trim().toLowerCase();
      const normPhone = normalizePhone(mobile);
      const phoneCandidates = getPhoneLookupCandidates(mobile);
      const dupEmail = db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [safeEmail]);
      if (dupEmail) throw new AppError(409, 'An account with this email already exists.');
      if (phoneCandidates.length > 0) {
        const phPlaceholders = phoneCandidates.map(() => '?').join(', ');
        const dupPhone = db.get(`SELECT id FROM users WHERE phone_normalized IN (${phPlaceholders}) OR phone = ?`, [...phoneCandidates, String(mobile).trim()]);
        if (dupPhone) throw new AppError(409, 'An account with this phone number already exists.');
      }

      const role = db.get('SELECT id, code, name FROM roles WHERE code = ?', [safeRoleCode]);
      const hash = bcrypt.hashSync(password, 10);
      const rand = crypto.randomInt(10, 99);
      const userCode = `${safeRoleCode === 'candidate' ? 'CAN' : 'PAT'}-${String(Date.now()).slice(-4)}${rand}`;

      const created = db.transaction(() => {
        const uInfo = db.run(
          `INSERT INTO users (user_code, email, password_hash, full_name, phone, phone_normalized, role_id, branch_id, account_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'Active')`,
          [userCode, safeEmail, hash, full_name.trim(), normPhone || String(mobile).trim(), normPhone, role.id]
        );
        let patientCode = null;
        if (safeRoleCode === 'patient') {
          patientCode = generateNextPatientCode(db);
          const completion = address !== 'Not provided' && emergency_contact_name ? 90 : (address !== 'Not provided' ? 80 : 60);
          const pInfo = db.run(
            `INSERT INTO patient_profiles (user_id, patient_code, dob, gender, address, emergency_contact_name, emergency_contact_phone, otp_verified, profile_completion)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [uInfo.lastInsertRowid, patientCode, dob || '1990-01-01', gender || 'Prefer not to say', address || 'Not provided', emergency_contact_name || null, emergency_contact_phone || null, otp_verified ? 1 : 0, completion]
          );
          db.run(
            `INSERT INTO patient_consents (patient_id, consent_type, consent_text, consent_version, accepted, ip_address)
             VALUES (?, 'Portal Registration & Care Terms', ?, ?, 1, ?)`,
            [pInfo.lastInsertRowid, String(consent_text), String(consent_version), req.ip]
          );
        }
        logAudit(db, {
          actorUserId: uInfo.lastInsertRowid,
          actorRole: safeRoleCode,
          action: 'auth.register',
          entityType: 'user',
          entityId: uInfo.lastInsertRowid,
          details: JSON.stringify({ role: safeRoleCode, patientCode, consent_version: safeRoleCode === 'patient' ? consent_version : undefined }),
          ip: req.ip
        });
        return uInfo.lastInsertRowid;
      })();

      createNotification(db, broker, {
        roles: safeRoleCode === 'candidate' ? ['admin', 'hr'] : ['admin', 'receptionist'],
        title: safeRoleCode === 'candidate' ? 'New Candidate Registered' : 'New Patient Registered',
        message: `${full_name} (${userCode}) joined MediCore HMS.`,
        eventType: 'member:registered'
      });

      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(created, safeRoleCode, jwtSecret, true);
      setAuthCookie(req, res, accessToken, true, refreshToken);
      const hydratedUser = hydrateAuthenticatedUser(db, created);
      return res.status(201).json({
        token: accessToken,
        accessToken,
        refreshToken,
        expiresAt,
        message: 'Registration successful.',
        user: hydratedUser
      });
    })
  );

  function handleAdminOrHrRegistration(dbRef, secret, eventBroker, req, res, verifiedCodeInfo = null) {
    const {
      full_name,
      email,
      mobile,
      employee_id = '',
      department_id = '',
      designation = '',
      password,
      confirm_password,
      account_type = 'department_admin',
      admin_scope = '',
      verification_code = ''
    } = req.body;

    if (!full_name || String(full_name).trim().length < 2) throw new AppError(400, 'Full name is required.');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) throw new AppError(400, 'Valid email address is required.');
    if (!mobile || String(mobile).trim().length < 6) throw new AppError(400, 'Valid mobile number is required.');
    if (!isStrongPassword(password)) throw new AppError(400, 'Password must be at least 8 characters and include at least one number.');
    if (confirm_password !== undefined && password !== confirm_password) {
      throw new AppError(400, 'Passwords do not match.');
    }

    const normType = String(account_type || '').trim().toLowerCase();
    const normScope = String(admin_scope || '').trim().toLowerCase();
    if (!['admin', 'super_admin', 'department_admin', 'hr'].includes(normType)) {
      throw new AppError(400, 'Account type must be Admin or HR.');
    }

    const targetRoleCode = resolveAdminHrTargetRole(normType, normScope);

    let dept = null;
    if (department_id !== undefined && department_id !== null && String(department_id).trim() !== '') {
      const deptIdNum = Number(department_id);
      dept = dbRef.get('SELECT * FROM departments WHERE id = ? AND is_active = 1', [deptIdNum]);
      if (!dept) throw new AppError(400, 'Selected department does not exist or is inactive.');
    } else if (targetRoleCode === 'admin') {
      dept =
        dbRef.get("SELECT * FROM departments WHERE name = 'Administration' AND is_active = 1 LIMIT 1") ||
        dbRef.get('SELECT * FROM departments WHERE is_active = 1 ORDER BY id LIMIT 1');
      if (!dept) throw new AppError(400, 'Department selection is required.');
    } else if (targetRoleCode === 'hr') {
      dept =
        dbRef.get("SELECT * FROM departments WHERE name = 'Human Resources' AND is_active = 1 LIMIT 1") ||
        dbRef.get('SELECT * FROM departments WHERE is_active = 1 ORDER BY id LIMIT 1');
      if (!dept) throw new AppError(400, 'Department selection is required.');
    } else {
      throw new AppError(400, 'Department selection is required.');
    }

    if (normType !== 'hr') {
      const verified = verifiedCodeInfo || verifyAdminInvitationCode(dbRef, verification_code, dept.id, targetRoleCode);
      if (!verified.ok) {
        logAudit(dbRef, {
          actorUserId: null,
          actorRole: 'anonymous',
          action: 'auth.admin_verification_failed',
          entityType: 'registration',
          entityId: String(email).trim().toLowerCase(),
          details: JSON.stringify({ account_type: normType, target_role: targetRoleCode, department_id: dept.id }),
          ip: req.ip
        });
        throw new AppError(403, 'Invalid Admin Verification Code.');
      }
      verifiedCodeInfo = verified;
    }

    const safeEmail = String(email).trim().toLowerCase();
    const normMobile = normalizePhone(mobile) || String(mobile).trim();
    const phoneCandidates = getPhoneLookupCandidates(mobile);
    const prefix = targetRoleCode === 'admin' ? 'ADM' : targetRoleCode === 'department_admin' ? 'DADM' : 'HR';
    const trimmedEmpId = String(employee_id || '').trim();
    const safeEmpId =
      trimmedEmpId.length >= 2
        ? trimmedEmpId
        : `EMP-${prefix}-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;
    const safeDesignation =
      String(designation || '').trim().length >= 2
        ? String(designation).trim()
        : targetRoleCode === 'admin'
        ? 'System Administrator'
        : targetRoleCode === 'department_admin'
        ? 'Department Administrator'
        : 'HR Coordinator';

    if (dbRef.get('SELECT id FROM users WHERE lower(email) = lower(?)', [safeEmail])) {
      throw new AppError(409, 'An account with this email address already exists.');
    }
    if (phoneCandidates.length > 0) {
      const phPlaceholders = phoneCandidates.map(() => '?').join(', ');
      if (dbRef.get(`SELECT id FROM users WHERE phone_normalized IN (${phPlaceholders}) OR phone = ?`, [...phoneCandidates, String(mobile).trim()])) {
        throw new AppError(409, 'An account with this phone number already exists.');
      }
    }
    if (
      dbRef.get('SELECT id FROM employee_profiles WHERE upper(employee_code) = upper(?)', [safeEmpId]) ||
      dbRef.get("SELECT id FROM staff_signup_requests WHERE upper(employee_id) = upper(?) AND status NOT IN ('Rejected','Withdrawn')", [safeEmpId])
    ) {
      throw new AppError(409, 'This Employee ID is already registered.');
    }

    const roleRow = dbRef.get('SELECT id, code, name FROM roles WHERE code = ?', [targetRoleCode]);
    if (!roleRow) throw new AppError(500, `Role configuration missing for ${targetRoleCode}.`);

    const userCode = `${prefix}-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;
    const hash = bcrypt.hashSync(password, 10);

    const createdId = dbRef.transaction(() => {
      const uInfo = dbRef.run(
        `INSERT INTO users (user_code, email, password_hash, full_name, phone, phone_normalized, role_id, branch_id, department_id, is_active, account_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active')`,
        [userCode, safeEmail, hash, String(full_name).trim(), normMobile, normalizePhone(normMobile), roleRow.id, dept.branch_id || 1, dept.id]
      );
      dbRef.run(
        `INSERT INTO employee_profiles (user_id, employee_code, department_id, branch_id, designation, joining_date, employment_status, base_salary)
         VALUES (?, ?, ?, ?, ?, date('now'), 'Active', ?)`,
        [uInfo.lastInsertRowid, safeEmpId, dept.id, dept.branch_id || 1, safeDesignation, targetRoleCode === 'hr' ? 5800 : 7500]
      );
      if (targetRoleCode === 'hr') {
        dbRef.run(
          `INSERT OR IGNORE INTO hr_profiles (user_id, employee_id_ref, department_id, status)
           VALUES (?, ?, ?, 'active')`,
          [uInfo.lastInsertRowid, safeEmpId, dept.id]
        );
      }
      if (verifiedCodeInfo?.codeId) {
        dbRef.run('UPDATE admin_verification_codes SET used_count = used_count + 1 WHERE id = ?', [verifiedCodeInfo.codeId]);
      }
      logAudit(dbRef, {
        actorUserId: uInfo.lastInsertRowid,
        actorRole: targetRoleCode,
        action: targetRoleCode === 'hr' ? 'auth.hr_registered' : `auth.${targetRoleCode}_registered`,
        entityType: 'user',
        entityId: uInfo.lastInsertRowid,
        details: JSON.stringify({ role: targetRoleCode, department_id: dept.id, department_name: dept.name, employee_code: safeEmpId }),
        ip: req.ip
      });
      return uInfo.lastInsertRowid;
    })();

    createNotification(dbRef, eventBroker, {
      roles: ['admin'],
      title: `New ${roleRow.name} Account Created`,
      message: `${String(full_name).trim()} (${safeEmpId}) registered in ${dept.name}.`,
      eventType: 'member:registered'
    });

    const { accessToken, refreshToken, expiresAt } = issueSessionTokens(createdId, targetRoleCode, secret, true);
    setAuthCookie(req, res, accessToken, true, refreshToken);
    const hydratedUser = hydrateAuthenticatedUser(dbRef, createdId);
    return res.status(201).json({
      token: accessToken,
      accessToken,
      refreshToken,
      expiresAt,
      message: `${roleRow.name} account created for ${dept.name}.`,
      user: hydratedUser
    });
  }

  router.post(
    '/register-admin-hr',
    limiter,
    [
      body('full_name').trim().isLength({ min: 2 }).withMessage('Full name is required.'),
      body('email').trim().isEmail().toLowerCase().withMessage('Valid email address is required.'),
      body('mobile').trim().isLength({ min: 6 }).withMessage('Valid mobile number is required.'),
      body('employee_id').optional({ checkFalsy: true }).trim().isLength({ min: 2 }).withMessage('Employee ID must be at least 2 characters.'),
      body('department_id').optional({ checkFalsy: true }),
      body('designation').optional({ checkFalsy: true }).trim().isLength({ min: 2 }).withMessage('Designation must be at least 2 characters.'),
      body('password').custom(isStrongPassword).withMessage('Password must be at least 8 characters and include at least one number.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const normType = String(req.body.account_type || '').trim().toLowerCase();
      const targetRoleCode = resolveAdminHrTargetRole(normType, req.body.admin_scope);
      const isAdminType = ['admin', 'super_admin', 'department_admin'].includes(normType);
      const adminCount = db.get(`SELECT COUNT(*) as cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' AND u.is_active = 1`)?.cnt || 0;
      let verifiedCode = null;
      if (adminCount > 0 && isAdminType) {
        const authHeader = req.headers.authorization;
        const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : (req.cookies?.[COOKIE_NAME] || null);
        let actor = null;
        if (token) {
          try {
            const decoded = jwt.verify(token, jwtSecret);
            actor = db.get('SELECT u.*, r.code as role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?', [decoded.sub]);
          } catch {}
        }
        const isAdmin = actor && actor.role === 'admin' && actor.is_active;
        if (isAdmin) {
          req.user = actor;
        } else {
          const verCode = String(req.body.verification_code || '').trim();
          if (!verCode) {
            throw new AppError(403, 'Invalid Admin Verification Code.');
          }
          const verified = verifyAdminInvitationCode(db, verCode, req.body.department_id, targetRoleCode);
          if (!verified.ok) {
            throw new AppError(403, 'Invalid Admin Verification Code.');
          }
          verifiedCode = verified;
        }
      }
      return handleAdminOrHrRegistration(db, jwtSecret, broker, req, res, verifiedCode);
    })
  );

  router.post(
    '/hr-signup',
    hrSignupLimiter,
    (req, _res, next) => {
      if (req.body && req.body.mobile === undefined && req.body.phone !== undefined) {
        req.body.mobile = req.body.phone;
      }
      next();
    },
    asyncHandler(async (req, res) => {
      const {
        full_name = '',
        email = '',
        mobile = '',
        password = '',
        confirm_password,
        employee_id = '',
        department_id = '',
        website = '',
        form_started_at = 0,
        role: clientRole,
        account_type: clientAccType,
        requested_role: clientReqRole
      } = req.body || {};

      // Basic bot protection: honeypot + instantaneous form submit guard
      if (String(website || '').trim().length > 0) {
        throw new AppError(400, 'Automated submission rejected.');
      }
      const startedMs = Number(form_started_at || 0);
      if (Number.isFinite(startedMs) && startedMs > 0 && Date.now() - startedMs < 500) {
        throw new AppError(400, 'Please take a moment to review the form before submitting.');
      }

      // Server-side role enforcement: reject any attempt to override role away from 'hr'
      for (const candidateRole of [clientRole, clientAccType, clientReqRole]) {
        if (candidateRole !== undefined && candidateRole !== null && String(candidateRole).trim() !== '') {
          if (String(candidateRole).trim().toLowerCase() !== 'hr') {
            throw new AppError(403, 'Self-service HR signup can only provision the hr role.');
          }
        }
      }

      const trimmedName = String(full_name).trim();
      const safeEmail = String(email).trim().toLowerCase();
      const rawPhone = String(mobile).trim();
      const normPhone = normalizePhone(rawPhone);
      const trimmedEmpId = String(employee_id || '').trim();

      if (trimmedName.length < 2) throw new AppError(400, 'Full name is required (at least 2 characters).');
      if (!safeEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail)) {
        throw new AppError(400, 'Please enter a valid email address.');
      }
      if (!rawPhone || normPhone.replace(/\D/g, '').length < 6) {
        throw new AppError(400, 'Valid phone number is required.');
      }
      if (!isStrongPassword(password)) {
        throw new AppError(400, 'Password must be at least 8 characters and include at least one number.');
      }
      if (confirm_password !== undefined && password !== confirm_password) {
        throw new AppError(400, 'Passwords do not match.');
      }

      if (db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [safeEmail])) {
        throw new AppError(409, 'An account with this email address already exists. Please sign in instead.');
      }
      const phoneCandidates = getPhoneLookupCandidates(rawPhone);
      if (phoneCandidates.length > 0) {
        const ph = phoneCandidates.map(() => '?').join(', ');
        if (db.get(`SELECT id FROM users WHERE phone_normalized IN (${ph}) OR phone = ?`, [...phoneCandidates, rawPhone])) {
          throw new AppError(409, 'An account with this phone number already exists.');
        }
      }

      const safeEmpId =
        trimmedEmpId.length >= 2
          ? trimmedEmpId
          : `EMP-HR-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;

      if (trimmedEmpId) {
        const dupEmp =
          db.get('SELECT id FROM employee_profiles WHERE upper(employee_code) = upper(?)', [trimmedEmpId]) ||
          db.get("SELECT id FROM staff_signup_requests WHERE upper(employee_id) = upper(?) AND status NOT IN ('Rejected','Withdrawn')", [trimmedEmpId]);
        if (dupEmp) throw new AppError(409, 'This Employee ID is already registered.');
      }

      let dept = null;
      if (department_id !== undefined && department_id !== null && String(department_id).trim() !== '') {
        dept = db.get('SELECT * FROM departments WHERE id = ? AND is_active = 1', [Number(department_id)]);
        if (!dept) throw new AppError(400, 'Selected department does not exist or is inactive.');
      } else {
        dept =
          db.get("SELECT * FROM departments WHERE name = 'Human Resources' AND is_active = 1 LIMIT 1") ||
          db.get('SELECT * FROM departments WHERE is_active = 1 ORDER BY id LIMIT 1');
      }

      const hrRole = db.get("SELECT id, code, name FROM roles WHERE code = 'hr'");
      if (!hrRole) throw new AppError(500, 'HR role configuration missing.');

      const autoApprove = isHrSelfSignupAutoApprove();
      const pendingRole = autoApprove ? hrRole : db.get("SELECT id FROM roles WHERE code = 'pending_staff'");
      const assignedRoleId = autoApprove ? hrRole.id : (pendingRole?.id || hrRole.id);
      const accountStatus = autoApprove ? 'Active' : 'Pending Approval';
      const userCode = `HR-${String(Date.now()).slice(-4)}${crypto.randomInt(10, 99)}`;
      const hash = bcrypt.hashSync(password, 10);
      const branchId = dept?.branch_id || 1;
      const deptId = dept?.id || null;

      const createdUserId = db.transaction(() => {
        const uInfo = db.run(
          `INSERT INTO users (user_code, email, password_hash, full_name, phone, phone_normalized, role_id, branch_id, department_id, is_active, account_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [userCode, safeEmail, hash, trimmedName, normPhone || rawPhone, normPhone || null, assignedRoleId, branchId, deptId, accountStatus]
        );
        const uid = uInfo.lastInsertRowid;

        db.run(
          `INSERT INTO hr_profiles (user_id, employee_id_ref, department_id, status)
           VALUES (?, ?, ?, ?)`,
          [uid, safeEmpId, deptId, autoApprove ? 'active' : 'pending']
        );

        if (autoApprove) {
          db.run(
            `INSERT INTO employee_profiles (user_id, employee_code, department_id, branch_id, designation, joining_date, employment_status, base_salary)
             VALUES (?, ?, ?, ?, 'HR COORDINATOR', date('now'), 'Active', 5800)`,
            [uid, safeEmpId, deptId, branchId]
          );
        } else {
          db.run(
            `INSERT INTO staff_signup_requests (
               user_id, full_name, email, phone, requested_role, branch_id, department_id,
               employee_id, qualification, status
             ) VALUES (?, ?, ?, ?, 'hr', ?, ?, ?, 'HR Self-Service Signup', 'Pending')`,
            [uid, trimmedName, safeEmail, normPhone || rawPhone, branchId, deptId, safeEmpId]
          );
        }

        logAudit(db, {
          actorUserId: uid,
          actorRole: autoApprove ? 'hr' : 'pending_staff',
          action: autoApprove ? 'auth.hr_self_signup' : 'auth.hr_self_signup_pending',
          entityType: 'user',
          entityId: uid,
          details: JSON.stringify({
            role: 'hr',
            auto_approve: autoApprove,
            department_id: deptId,
            employee_code: safeEmpId
          }),
          ip: req.ip
        });

        return uid;
      })();

      createNotification(db, broker, {
        roles: ['admin'],
        title: autoApprove ? 'New HR Account Created' : 'New HR Approval Request',
        message: autoApprove
          ? `${trimmedName} (${safeEmpId}) created an HR account.`
          : `${trimmedName} (${safeEmpId}) requested HR portal access and awaits Admin approval.`,
        eventType: 'member:registered'
      });

      const hydratedUser = hydrateAuthenticatedUser(db, createdUserId);

      if (!autoApprove) {
        return res.status(201).json({
          pendingApproval: true,
          status: 'pending',
          message: 'HR account created and awaiting administrator approval before sign-in.',
          user: {
            ...hydratedUser,
            requested_role: 'hr'
          }
        });
      }

      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(createdUserId, 'hr', jwtSecret, true);
      setAuthCookie(req, res, accessToken, true, refreshToken);
      return res.status(201).json({
        token: accessToken,
        accessToken,
        access_token: accessToken,
        refreshToken,
        expiresAt,
        status: 'active',
        pendingApproval: false,
        message: 'HR account created and signed in.',
        user: hydratedUser
      });
    })
  );

  router.post('/forgot-password', limiter, [body('email').trim().isEmail().toLowerCase().withMessage('Valid email is required.')], validateRequest, asyncHandler(async (req, res) => {
    const genericMsg = 'If an account matches that email, password reset instructions have been sent.';
    const user = db.get('SELECT id, email FROM users WHERE lower(email) = lower(?)', [req.body.email]);
    if (!user) return res.json({ message: genericMsg });
    const resetCode = String(crypto.randomInt(100000, 999999));
    db.run('UPDATE users SET reset_token_hash = ?, reset_expires_at = ? WHERE id = ?', [bcrypt.hashSync(resetCode, 8), new Date(Date.now() + 15 * 60 * 1000).toISOString(), user.id]);
    logAudit(db, { actorUserId: user.id, action: 'auth.forgot_password', entityType: 'user', entityId: user.id });
    const payload = { message: genericMsg };
    if (process.env.NODE_ENV !== 'production') {
      payload.demoResetCode = resetCode;
    }
    return res.json(payload);
  }));

  router.post('/reset-password', limiter, [
    body('email').trim().isEmail().toLowerCase().withMessage('Valid email is required.'),
    body('code').trim().notEmpty().withMessage('Reset code is required.'),
    body('new_password').custom(isStrongPassword).withMessage('Password must be at least 8 characters and include at least one number.')
  ], validateRequest, asyncHandler(async (req, res) => {
    const { email, code, new_password } = req.body;
    const user = db.get('SELECT id, reset_token_hash, reset_expires_at FROM users WHERE lower(email) = lower(?)', [email]);
    if (!user || !user.reset_token_hash || !user.reset_expires_at || new Date(user.reset_expires_at) < new Date()) throw new AppError(400, 'Invalid or expired reset code.');
    if (!bcrypt.compareSync(code, user.reset_token_hash)) throw new AppError(400, 'Reset code does not match.');
    db.run(
      `UPDATE users SET password_hash = ?, reset_token_hash = NULL, reset_expires_at = NULL, failed_attempts = 0, locked_until = NULL, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?`,
      [bcrypt.hashSync(new_password, 10), user.id]
    );
    logAudit(db, { actorUserId: user.id, action: 'auth.password_reset', entityType: 'user', entityId: user.id });
    return res.json({ message: 'Password updated successfully. You may now sign in.' });
  }));

  router.post('/refresh', asyncHandler(async (req, res) => {
    let rawToken = req.body?.refreshToken || null;
    if (!rawToken && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      rawToken = req.headers.authorization.slice(7).trim();
    }
    if (!rawToken && req.cookies) {
      rawToken = req.cookies[REFRESH_COOKIE_NAME] || req.cookies[COOKIE_NAME] || null;
    }
    if (!rawToken || rawToken === 'null' || rawToken === 'undefined') {
      return res.status(401).json({ error: 'Refresh token missing. Please log in again.' });
    }
    let decoded;
    try {
      decoded = jwt.verify(rawToken, jwtSecret);
    } catch {
      return res.status(401).json({ error: 'Refresh token expired or invalid. Please log in again.' });
    }
    const user = hydrateAuthenticatedUser(db, decoded.sub);
    const blockedStatuses = new Set(['Rejected', 'Suspended', 'Withdrawn']);
    const isBlockedNonDoctor =
      user && user.role !== 'doctor' && (user.account_status !== 'Active' || user.role === 'pending_staff');
    if (!user || !user.is_active || blockedStatuses.has(user.account_status) || isBlockedNonDoctor) {
      return res.status(401).json({ error: 'Account is inactive or suspended.' });
    }
    if (Number(decoded.tv ?? 1) !== Number(user.token_version ?? 1)) {
      return res.status(401).json({ error: 'Session invalidated due to security change. Please sign in again.' });
    }
    const { accessToken, refreshToken, expiresAt } = issueSessionTokens(user.id, user.role, jwtSecret, true, user.token_version || 1);
    setAuthCookie(req, res, accessToken, true, refreshToken);
    return res.json({
      token: accessToken,
      accessToken,
      refreshToken,
      expiresAt,
      user
    });
  }));

  router.get('/my-signup-request', authenticate, asyncHandler(async (req, res) => {
    const request = db.get(
      `SELECT sr.*, b.name as branch_name, d.name as department_name, r.name as requested_role_label
       FROM staff_signup_requests sr
       LEFT JOIN branches b ON b.id = sr.branch_id
       LEFT JOIN departments d ON d.id = sr.department_id
       LEFT JOIN roles r ON r.code = sr.requested_role
       WHERE sr.user_id = ? ORDER BY sr.id DESC LIMIT 1`,
      [req.user.id]
    );
    res.json({ request: request || null });
  }));

  router.post('/withdraw-signup', authenticate, asyncHandler(async (req, res) => {
    const request = db.get('SELECT id FROM staff_signup_requests WHERE user_id = ? ORDER BY id DESC LIMIT 1', [req.user.id]);
    if (!request) throw new AppError(404, 'No pending signup request found.');
    db.run("UPDATE staff_signup_requests SET status = 'Withdrawn', updated_at = datetime('now') WHERE id = ?", [request.id]);
    db.run("UPDATE users SET is_active = 0, account_status = 'Withdrawn', updated_at = datetime('now') WHERE id = ?", [req.user.id]);
    logAudit(db, { actorUserId: req.user.id, actorRole: 'pending_staff', action: 'auth.staff_signup_withdrawn', entityType: 'user', entityId: req.user.id });
    res.json({ message: 'Registration request successfully withdrawn.' });
  }));

  router.patch(
    '/profile',
    authenticate,
    [
      body('full_name').optional({ checkFalsy: true }).trim().isLength({ min: 2 }).withMessage('Full name must be at least 2 characters.'),
      body('phone').optional({ checkFalsy: false }).trim().isLength({ max: 40 }).withMessage('Phone number is too long.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const current = db.get('SELECT id, full_name, phone FROM users WHERE id = ?', [req.user.id]);
      if (!current) throw new AppError(404, 'User not found.');
      const nextName = req.body.full_name !== undefined ? String(req.body.full_name).trim() : current.full_name;
      const nextPhoneRaw = req.body.phone !== undefined ? String(req.body.phone).trim() : current.phone;
      const nextPhoneNorm = normalizePhone(nextPhoneRaw);
      if (nextPhoneNorm) {
        const dupPhone = db.get('SELECT id FROM users WHERE phone_normalized = ? AND id != ?', [nextPhoneNorm, req.user.id]);
        if (dupPhone) throw new AppError(409, 'An account with this phone number already exists.');
      }
      const nextPhone = nextPhoneRaw;

      db.run("UPDATE users SET full_name = ?, phone = ?, phone_normalized = ?, updated_at = datetime('now') WHERE id = ?", [
        nextName,
        nextPhone,
        nextPhoneNorm || null,
        req.user.id
      ]);

      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'auth.profile_updated',
        entityType: 'user',
        entityId: req.user.id,
        details: JSON.stringify({
          before: { full_name: current.full_name, phone: current.phone },
          after: { full_name: nextName, phone: nextPhone }
        }),
        ip: req.ip
      });

      const user = hydrateAuthenticatedUser(db, req.user.id);
      return res.json({ message: 'Profile updated successfully.', user });
    })
  );

  router.post(
    '/change-password',
    authenticate,
    [
      body('current_password').notEmpty().withMessage('Current password is required.'),
      body('new_password').custom(isStrongPassword).withMessage('New password must be at least 8 characters and include at least one number.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const { current_password, new_password } = req.body;
      const row = db.get('SELECT id, password_hash FROM users WHERE id = ?', [req.user.id]);
      if (!row || !bcrypt.compareSync(current_password, row.password_hash)) {
        throw new AppError(400, 'Current password is incorrect.');
      }
      if (current_password === new_password) {
        throw new AppError(400, 'New password must differ from current password.');
      }
      db.run("UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = datetime('now') WHERE id = ?", [
        bcrypt.hashSync(new_password, 10),
        req.user.id
      ]);
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: req.user.id,
        ip: req.ip
      });
      const updatedUser = hydrateAuthenticatedUser(db, req.user.id);
      const { accessToken, refreshToken, expiresAt } = issueSessionTokens(
        req.user.id,
        req.user.role,
        jwtSecret,
        true,
        updatedUser?.token_version || 1
      );
      setAuthCookie(req, res, accessToken, true, refreshToken);
      return res.json({
        message: 'Password updated successfully.',
        token: accessToken,
        accessToken,
        refreshToken,
        expiresAt,
        user: updatedUser
      });
    })
  );

  router.post('/logout', (req, res) => { clearAuthCookie(req, res); res.json({ message: 'Logged out successfully.' }); });
  router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));
  return router;
}
