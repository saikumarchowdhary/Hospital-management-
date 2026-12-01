import crypto from 'node:crypto';
import express from 'express';
import { body } from 'express-validator';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { requirePermission } from '../middleware/roles.js';
import { validateRequest } from '../middleware/validation.js';
import { logAudit } from '../services/audit.js';
import { createInvoiceTx, processRefundTx, recordPaymentTx } from '../services/billing.js';
import { createNotification } from '../services/notifications.js';

const STAFF_BILL_CREATORS = new Set([
  'admin',
  'department_admin',
  'accountant',
  'receptionist',
  'pharmacist',
  'lab_staff',
  'radiologist',
  'nurse',
  'doctor',
  'case_manager'
]);

const STAFF_PAYMENT_CONFIRMERS = new Set([
  'admin',
  'department_admin',
  'accountant',
  'receptionist',
  'case_manager',
  'pharmacist',
  'lab_staff',
  'nurse'
]);

const ALLOWED_BILL_TYPES = new Set(['consultation', 'lab test', 'medicine', 'room', 'other']);

function getBillingPublicConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  return {
    hospitalName: process.env.HOSPITAL_NAME || 'CareLine HMS',
    hospitalAddress: process.env.HOSPITAL_ADDRESS || '100 Medical Center Pkwy, Metro City',
    hospitalPhone: process.env.HOSPITAL_PHONE || '+1-555-0100',
    upiId: process.env.HOSPITAL_UPI_ID || 'carelinehms@upi',
    currency: 'INR',
    razorpayEnabled: Boolean(keyId && keySecret),
    razorpayKeyId: keyId || null
  };
}

function hydrateBillRow(db, row) {
  if (!row) return null;
  const items = db.all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC', [row.invoice_id]);
  const normalizedStatus = String(row.status || 'pending').toLowerCase();
  return {
    ...row,
    status: normalizedStatus,
    payment_method: row.payment_method || row.method || 'UPI QR',
    description: row.description || row.invoice_description || 'Hospital Bill',
    items
  };
}

function queryBills(db, { where = ['1=1'], params = [], limit = 200 }) {
  const rows = db.all(
    `SELECT p.*,
            i.invoice_number, i.description as invoice_description, i.total_amount as invoice_total,
            i.paid_amount as invoice_paid, i.balance_due as invoice_balance, i.status as invoice_status,
            pu.full_name as patient_name, pu.email as patient_email, pu.phone as patient_phone,
            pat.patient_code, pat.gender as patient_gender, pat.dob as patient_dob,
            cu.full_name as created_by_name, vu.full_name as verified_by_name
     FROM payments p
     JOIN invoices i ON i.id = p.invoice_id
     JOIN patient_profiles pat ON pat.id = p.patient_id
     JOIN users pu ON pu.id = pat.user_id
     LEFT JOIN users cu ON cu.id = COALESCE(p.created_by, p.recorded_by)
     LEFT JOIN users vu ON vu.id = p.verified_by
     WHERE ${where.join(' AND ')}
     ORDER BY p.id DESC LIMIT ?`,
    [...params, limit]
  );
  return rows.map((r) => hydrateBillRow(db, r));
}

export function createBillingRouter(db, broker, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/config', asyncHandler(async (_req, res) => {
    res.json({ config: getBillingPublicConfig() });
  }));

  router.get('/bills', asyncHandler(async (req, res) => {
    const where = ['1=1'];
    const params = [];

    if (req.user.role === 'patient') {
      if (!req.user.patient_id) throw new AppError(403, 'Patient profile not linked.');
      where.push('p.patient_id = ?');
      params.push(req.user.patient_id);
    } else if (STAFF_BILL_CREATORS.has(req.user.role)) {
      if (req.query.patient_id) {
        where.push('p.patient_id = ?');
        params.push(Number(req.query.patient_id));
      }
    } else {
      throw new AppError(403, 'Access denied to hospital bills.');
    }

    if (req.query.status && req.query.status !== 'All') {
      where.push('LOWER(p.status) = LOWER(?)');
      params.push(String(req.query.status).trim());
    }
    if (req.query.bill_type && req.query.bill_type !== 'All') {
      where.push('LOWER(p.bill_type) = LOWER(?)');
      params.push(String(req.query.bill_type).trim());
    }
    if (req.query.from_date) {
      where.push('date(p.created_at) >= date(?)');
      params.push(String(req.query.from_date));
    }
    if (req.query.to_date) {
      where.push('date(p.created_at) <= date(?)');
      params.push(String(req.query.to_date));
    }
    if (req.query.q && String(req.query.q).trim()) {
      const like = `%${String(req.query.q).trim()}%`;
      where.push(`(p.payment_ref LIKE ? OR COALESCE(p.transaction_id,'') LIKE ? OR COALESCE(p.description,'') LIKE ? OR pu.full_name LIKE ? OR pat.patient_code LIKE ?)`);
      params.push(like, like, like, like, like);
    }

    const bills = queryBills(db, { where, params, limit: 200 });
    res.json({ bills, config: getBillingPublicConfig() });
  }));

  router.post(
    '/bills',
    [
      body('patient_id').isInt().withMessage('Patient is required.'),
      body('bill_type').trim().notEmpty().withMessage('Bill type is required.'),
      body('description').trim().notEmpty().withMessage('Bill description is required.'),
      body('amount').isFloat({ min: 1 }).withMessage('Bill amount must be greater than zero.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      if (!STAFF_BILL_CREATORS.has(req.user.role)) {
        throw new AppError(403, 'Only hospital staff or admins can create patient bills.');
      }
      const pid = Number(req.body.patient_id);
      const billType = String(req.body.bill_type).trim().toLowerCase();
      if (!ALLOWED_BILL_TYPES.has(billType)) {
        throw new AppError(400, 'Invalid bill type. Allowed: consultation, lab test, medicine, room, other.');
      }
      const description = String(req.body.description).trim();
      const amount = Number(Number(req.body.amount).toFixed(2));

      const billId = db.transaction(() => {
        const pat = db.get(
          'SELECT p.id, p.user_id, u.branch_id FROM patient_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?',
          [pid]
        );
        if (!pat) throw new AppError(404, 'Patient not found.');

        const suffix = `${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
        const invNo = `INV-${new Date().getFullYear()}-${suffix}`;
        const payRef = `BILL-${suffix}`;
        const pendReceipt = `PEND-${suffix}`;

        const invInfo = db.run(
          `INSERT INTO invoices (
             invoice_number, patient_id, branch_id, description,
             consultation_charges, lab_charges, pharmacy_charges, admission_charges,
             discount, tax, total_amount, paid_amount, balance_due, status, created_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 'Pending', ?)`,
          [
            invNo,
            pat.id,
            pat.branch_id || req.user.branch_id || 1,
            description,
            billType === 'consultation' ? amount : 0,
            billType === 'lab test' ? amount : 0,
            billType === 'medicine' ? amount : 0,
            billType === 'room' ? amount : 0,
            amount,
            amount,
            req.user.id
          ]
        );

        db.run(
          `INSERT INTO invoice_items (invoice_id, category, description, quantity, unit_price, line_total)
           VALUES (?, ?, ?, 1, ?, ?)`,
          [invInfo.lastInsertRowid, billType, description, amount, amount]
        );

        const pInfo = db.run(
          `INSERT INTO payments (
             payment_ref, receipt_number, invoice_id, patient_id, amount, method, payment_method,
             bill_type, description, is_simulated, status, recorded_by, created_by, paid_at
           ) VALUES (?, ?, ?, ?, ?, 'UPI QR', 'UPI QR', ?, ?, 0, 'pending', ?, ?, '')`,
          [payRef, pendReceipt, invInfo.lastInsertRowid, pat.id, amount, billType, description, req.user.id, req.user.id]
        );

        createNotification(db, broker, {
          userId: pat.user_id,
          title: 'New Hospital Bill Generated',
          message: `${payRef} (${billType}) for ₹${amount.toFixed(2)} is ready for UPI payment.`,
          eventType: 'bill:created'
        });

        logAudit(db, {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'bill.created',
          entityType: 'payment',
          entityId: pInfo.lastInsertRowid,
          details: { payment_ref: payRef, patient_id: pat.id, bill_type: billType, amount }
        });

        return pInfo.lastInsertRowid;
      })();

      const [bill] = queryBills(db, { where: ['p.id = ?'], params: [billId], limit: 1 });
      res.status(201).json({ bill });
    })
  );

  router.post(
    '/bills/:id/submit-upi',
    [
      body('transaction_id')
        .trim()
        .isLength({ min: 6, max: 80 })
        .withMessage('Enter a valid UPI Transaction ID / UTR (minimum 6 characters).')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const billId = Number(req.params.id);
      const existing = db.get('SELECT * FROM payments WHERE id = ?', [billId]);
      if (!existing) throw new AppError(404, 'Bill not found.');

      if (req.user.role === 'patient') {
        if (existing.patient_id !== req.user.patient_id) {
          throw new AppError(403, 'You can only submit payment references for your own bills.');
        }
      } else if (!STAFF_BILL_CREATORS.has(req.user.role)) {
        throw new AppError(403, 'Not authorized to submit UPI reference.');
      }

      const currentStatus = String(existing.status || '').toLowerCase();
      if (currentStatus === 'paid') {
        throw new AppError(409, 'This bill has already been verified and paid.');
      }

      const txnId = String(req.body.transaction_id).trim();
      if (!/^[a-zA-Z0-9._-]{6,80}$/.test(txnId)) {
        throw new AppError(400, 'Transaction ID may only contain letters, numbers, dots, underscores, or hyphens.');
      }

      db.transaction(() => {
        db.run(
          `UPDATE payments
           SET transaction_id = ?, payment_method = 'UPI QR', method = 'UPI QR',
               status = 'verification_pending', upi_submitted_at = datetime('now'),
               updated_at = datetime('now')
           WHERE id = ?`,
          [txnId, billId]
        );
        db.run(
          `UPDATE invoices SET status = 'Processing', updated_at = datetime('now') WHERE id = ? AND status != 'Paid'`,
          [existing.invoice_id]
        );
        logAudit(db, {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'bill.upi_submitted',
          entityType: 'payment',
          entityId: billId,
          details: { before: { status: existing.status }, after: { status: 'verification_pending', transaction_id: txnId } }
        });
      })();

      createNotification(db, broker, {
        roles: ['admin', 'accountant', 'receptionist'],
        title: 'UPI Payment Verification Pending',
        message: `Bill ${existing.payment_ref} submitted with UTR/Txn ID ${txnId}. Please verify.`,
        eventType: 'bill:verification_pending'
      });

      const [bill] = queryBills(db, { where: ['p.id = ?'], params: [billId], limit: 1 });
      res.json({ bill, message: 'Transaction ID submitted. Waiting for hospital staff verification.' });
    })
  );

  router.post(
    '/bills/:id/confirm',
    [
      body('decision')
        .optional()
        .isIn(['paid', 'failed'])
        .withMessage('Decision must be either paid or failed.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      if (!STAFF_PAYMENT_CONFIRMERS.has(req.user.role)) {
        throw new AppError(403, 'Only authorized hospital staff or admins can verify and confirm payments.');
      }

      const billId = Number(req.params.id);
      const decision = String(req.body.decision || 'paid').toLowerCase();
      const notes = String(req.body.notes || '').trim();
      const existing = db.get('SELECT * FROM payments WHERE id = ?', [billId]);
      if (!existing) throw new AppError(404, 'Bill not found.');

      const currentStatus = String(existing.status || '').toLowerCase();
      if (currentStatus === 'paid') {
        throw new AppError(409, 'This bill is already marked as paid.');
      }

      const pat = db.get('SELECT user_id FROM patient_profiles WHERE id = ?', [existing.patient_id]);

      db.transaction(() => {
        if (decision === 'paid') {
          const inv = db.get('SELECT * FROM invoices WHERE id = ?', [existing.invoice_id]);
          if (inv && (inv.balance_due <= 0 || Number(existing.amount) > Number(inv.balance_due) + 0.01)) {
            throw new AppError(409, `Overpayment prevented: remaining invoice balance is ₹${Number(inv.balance_due || 0).toFixed(2)}.`);
          }
          const receiptNo = existing.receipt_number && existing.receipt_number.startsWith('RCPT-')
            ? existing.receipt_number
            : `RCPT-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
          const txnRef = existing.transaction_id || String(req.body.transaction_id || '').trim() || existing.payment_ref;

          db.run(
            `UPDATE payments
             SET status = 'paid', receipt_number = ?, transaction_id = ?,
                 paid_at = datetime('now'), verified_by = ?, verified_at = datetime('now'),
                 verification_notes = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [receiptNo, txnRef, req.user.id, notes || 'Verified by hospital staff', billId]
          );

          const sumPaid = db.get(
            `SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE invoice_id = ? AND LOWER(status) = 'paid'`,
            [existing.invoice_id]
          ).s;
          const nextBalance = Math.max(0, Number((inv.total_amount - sumPaid).toFixed(2)));
          db.run(
            `UPDATE invoices
             SET paid_amount = ?, balance_due = ?, status = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [sumPaid, nextBalance, nextBalance <= 0 ? 'Paid' : 'Processing', existing.invoice_id]
          );

          const linkedHold = db.get(`SELECT * FROM slot_holds WHERE bill_id = ? ORDER BY id DESC LIMIT 1`, [billId]);
          if (linkedHold?.appointment_id) {
            const apt = db.get('SELECT * FROM appointments WHERE id = ?', [linkedHold.appointment_id]);
            if (apt && linkedHold.status === 'Expired') {
              const taken = db.get(
                `SELECT id FROM appointments WHERE doctor_id = ? AND id != ? AND slot_start = ? AND lower(status) NOT IN ('cancelled','rescheduled','pending_payment')`,
                [apt.doctor_id, apt.id, apt.slot_start]
              );
              if (taken) {
                db.run(`UPDATE payments SET late_payment_refund_needed = 1, verification_notes = COALESCE(verification_notes,'') || ' [Late payment after hold expiry — refund required]' WHERE id = ?`, [billId]);
              } else {
                db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
                db.run(`UPDATE slot_holds SET status = 'Converted', released_at = datetime('now') WHERE id = ?`, [linkedHold.id]);
              }
            } else if (apt) {
              db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
              db.run(`UPDATE slot_holds SET status = 'Converted', released_at = datetime('now') WHERE id = ?`, [linkedHold.id]);
            }
          }

          db.run(
            `INSERT INTO financial_transactions (tx_ref, tx_type, reference_table, reference_id, amount, actor_id, notes)
             VALUES (?, 'Payment', 'payments', ?, ?, ?, ?)`,
            [`TX-${Date.now()}-${crypto.randomInt(10, 99)}`, billId, existing.amount, req.user.id, `UPI verified (${txnRef})`]
          );

          if (pat) {
            createNotification(db, broker, {
              userId: pat.user_id,
              title: 'Payment Verified & Receipt Ready',
              message: `Payment of ₹${Number(existing.amount).toFixed(2)} for ${existing.payment_ref} is confirmed.`,
              eventType: 'bill:paid'
            });
          }
        } else {
          db.run(
            `UPDATE payments
             SET status = 'failed', verified_by = ?, verified_at = datetime('now'),
                 verification_notes = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [req.user.id, notes || 'Transaction ID could not be verified', billId]
          );
          db.run(
            `UPDATE invoices SET status = 'Pending', updated_at = datetime('now') WHERE id = ? AND status != 'Paid'`,
            [existing.invoice_id]
          );
          if (pat) {
            createNotification(db, broker, {
              userId: pat.user_id,
              title: 'Payment Verification Failed',
              message: `Verification failed for ${existing.payment_ref}. Please check your transaction ID and resubmit.`,
              eventType: 'bill:failed'
            });
          }
        }

        logAudit(db, {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: `bill.payment_${decision}`,
          entityType: 'payment',
          entityId: billId,
          details: { before: { status: existing.status }, after: { status: decision, notes } }
        });
      })();

      const [bill] = queryBills(db, { where: ['p.id = ?'], params: [billId], limit: 1 });
      res.json({ bill });
    })
  );

  router.post('/bills/:id/create-razorpay-order', asyncHandler(async (req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    if (!keyId || !keySecret) {
      throw new AppError(503, 'Razorpay test mode is not configured on this server. Please complete payment via UPI QR.');
    }

    const billId = Number(req.params.id);
    const bill = db.get('SELECT * FROM payments WHERE id = ?', [billId]);
    if (!bill) throw new AppError(404, 'Bill not found.');
    if (req.user.role === 'patient' && bill.patient_id !== req.user.patient_id) {
      throw new AppError(403, 'Access denied to this bill.');
    }
    if (String(bill.status).toLowerCase() === 'paid') {
      throw new AppError(409, 'Bill is already paid.');
    }

    const amountPaise = Math.round(Number(bill.amount) * 100);
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: bill.payment_ref,
        notes: { bill_id: String(bill.id), patient_id: String(bill.patient_id) }
      })
    });
    const orderData = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || !orderData.id) {
      throw new AppError(502, orderData?.error?.description || 'Failed to initialize Razorpay order.');
    }

    db.run(`UPDATE payments SET razorpay_order_id = ?, updated_at = datetime('now') WHERE id = ?`, [orderData.id, billId]);
    res.json({
      orderId: orderData.id,
      amountPaise,
      currency: 'INR',
      keyId
    });
  }));

  router.post(
    '/bills/:id/verify-razorpay',
    [
      body('razorpay_order_id').trim().notEmpty(),
      body('razorpay_payment_id').trim().notEmpty(),
      body('razorpay_signature').trim().notEmpty()
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
      if (!keySecret) {
        throw new AppError(503, 'Razorpay secret key is not configured on the server.');
      }

      const billId = Number(req.params.id);
      const existing = db.get('SELECT * FROM payments WHERE id = ?', [billId]);
      if (!existing) throw new AppError(404, 'Bill not found.');
      if (req.user.role === 'patient' && existing.patient_id !== req.user.patient_id) {
        throw new AppError(403, 'Access denied to this bill.');
      }

      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
      if (existing.razorpay_order_id && existing.razorpay_order_id !== razorpay_order_id) {
        throw new AppError(400, 'Razorpay order mismatch.');
      }

      const expectedHex = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      const sigBuf = Buffer.from(String(razorpay_signature), 'utf8');
      const expBuf = Buffer.from(expectedHex, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        logAudit(db, {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'bill.razorpay_signature_invalid',
          entityType: 'payment',
          entityId: billId
        });
        throw new AppError(400, 'Invalid Razorpay signature.');
      }

      db.transaction(() => {
        const inv = db.get('SELECT * FROM invoices WHERE id = ?', [existing.invoice_id]);
        if (String(existing.status).toLowerCase() === 'paid' || (inv && inv.balance_due <= 0)) {
          throw new AppError(409, 'Overpayment prevented: this invoice has already been fully paid.');
        }
        if (inv && Number(existing.amount) > Number(inv.balance_due) + 0.01) {
          throw new AppError(409, `Overpayment prevented: amount exceeds remaining balance of ₹${Number(inv.balance_due).toFixed(2)}.`);
        }
        const receiptNo = existing.receipt_number && existing.receipt_number.startsWith('RCPT-')
          ? existing.receipt_number
          : `RCPT-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${crypto.randomInt(10, 99)}`;
        db.run(
          `UPDATE payments
           SET status = 'paid', receipt_number = ?, transaction_id = ?, payment_method = 'Razorpay',
               method = 'Razorpay', razorpay_order_id = ?, paid_at = datetime('now'),
               verified_at = datetime('now'), verification_notes = 'Razorpay HMAC-SHA256 verified',
               updated_at = datetime('now')
           WHERE id = ?`,
          [receiptNo, razorpay_payment_id, razorpay_order_id, billId]
        );
        const sumPaid = db.get(
          `SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE invoice_id = ? AND LOWER(status) = 'paid'`,
          [existing.invoice_id]
        ).s;
        const nextBalance = Math.max(0, Number((inv.total_amount - sumPaid).toFixed(2)));
        db.run(
          `UPDATE invoices SET paid_amount = ?, balance_due = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          [sumPaid, nextBalance, nextBalance <= 0 ? 'Paid' : 'Processing', existing.invoice_id]
        );
        const linkedHold = db.get(`SELECT * FROM slot_holds WHERE bill_id = ? ORDER BY id DESC LIMIT 1`, [billId]);
        if (linkedHold?.appointment_id) {
          const apt = db.get('SELECT * FROM appointments WHERE id = ?', [linkedHold.appointment_id]);
          if (apt && linkedHold.status === 'Expired') {
            const taken = db.get(
              `SELECT id FROM appointments WHERE doctor_id = ? AND id != ? AND slot_start = ? AND lower(status) NOT IN ('cancelled','rescheduled','pending_payment')`,
              [apt.doctor_id, apt.id, apt.slot_start]
            );
            if (taken) {
              db.run(`UPDATE payments SET late_payment_refund_needed = 1, verification_notes = COALESCE(verification_notes,'') || ' [Late payment after hold expiry — refund required]' WHERE id = ?`, [billId]);
            } else {
              db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
              db.run(`UPDATE slot_holds SET status = 'Converted', released_at = datetime('now') WHERE id = ?`, [linkedHold.id]);
            }
          } else if (apt) {
            db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [apt.id]);
            db.run(`UPDATE slot_holds SET status = 'Converted', released_at = datetime('now') WHERE id = ?`, [linkedHold.id]);
          }
        }
        db.run(
          `INSERT INTO financial_transactions (tx_ref, tx_type, reference_table, reference_id, amount, actor_id, notes)
           VALUES (?, 'Payment', 'payments', ?, ?, ?, ?)`,
          [`TX-${Date.now()}-${crypto.randomInt(10, 99)}`, billId, existing.amount, req.user.id, `Razorpay verified (${razorpay_payment_id})`]
        );
        logAudit(db, {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'bill.razorpay_verified',
          entityType: 'payment',
          entityId: billId,
          details: { razorpay_order_id, razorpay_payment_id }
        });
      })();

      const [bill] = queryBills(db, { where: ['p.id = ?'], params: [billId], limit: 1 });
      res.json({ bill });
    })
  );

  router.get('/invoices', asyncHandler(async (req, res) => {
    let where = '1=1';
    const params = [];
    if (req.user.role === 'patient') {
      where = 'i.patient_id = ?';
      params.push(req.user.patient_id);
    } else if (!['admin', 'accountant', 'receptionist', 'case_manager', 'pharmacist'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to billing records.');
    }

    const invoices = db.all(
      `SELECT i.*, pu.full_name as patient_name, p.patient_code
       FROM invoices i
       JOIN patient_profiles p ON p.id = i.patient_id
       JOIN users pu ON pu.id = p.user_id
       WHERE ${where} ORDER BY i.id DESC LIMIT 100`,
      params
    );
    for (const inv of invoices) {
      inv.items = db.all('SELECT * FROM invoice_items WHERE invoice_id = ?', [inv.id]);
      inv.payments = db.all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY id DESC', [inv.id]);
    }
    res.json({ invoices });
  }));

  router.post(
    '/invoices',
    requirePermission('finance.manage'),
    [
      body('patient_id').isInt().withMessage('Patient is required.'),
      body('description').trim().notEmpty().withMessage('Description is required.'),
      body('items').isArray({ min: 1 }).withMessage('At least one line item is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      const invoice = createInvoiceTx(db, broker, {
        patientId: Number(req.body.patient_id),
        branchId: req.body.branch_id ? Number(req.body.branch_id) : req.user.branch_id,
        description: req.body.description,
        items: req.body.items,
        discount: Number(req.body.discount || 0),
        actor: req.user
      });
      res.status(201).json({ invoice });
    })
  );

  router.post(
    '/payments',
    [
      body('invoice_id').isInt().withMessage('Invoice is required.'),
      body('amount').isFloat({ min: 0.01 }).withMessage('Payment amount must be positive.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      if (req.user.role !== 'patient' && !req.user.permissions.includes('finance.manage') && req.user.role !== 'admin') {
        throw new AppError(403, 'Not authorized to record payments.');
      }
      const result = recordPaymentTx(db, broker, {
        invoiceId: Number(req.body.invoice_id),
        amount: Number(req.body.amount),
        method: req.body.method || 'Demo Simulation Card',
        idempotencyKey: req.body.idempotency_key || null,
        actor: req.user
      });
      res.status(201).json(result);
    })
  );

  router.get('/refunds', requirePermission('finance.manage'), asyncHandler(async (_req, res) => {
    const refunds = db.all(
      `SELECT r.*, p.payment_ref, i.invoice_number, pu.full_name as patient_name, u.full_name as processed_by_name
       FROM refunds r
       JOIN payments p ON p.id = r.payment_id
       JOIN invoices i ON i.id = r.invoice_id
       JOIN patient_profiles pat ON pat.id = p.patient_id
       JOIN users pu ON pu.id = pat.user_id
       LEFT JOIN users u ON u.id = r.processed_by
       ORDER BY r.id DESC LIMIT 100`
    );
    res.json({ refunds });
  }));

  router.post('/refunds', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const paymentId = Number(req.body.payment_id || req.body.bill_id);
    if (!paymentId) throw new AppError(400, 'payment_id or bill_id is required.');
    const refund = processRefundTx(db, broker, {
      paymentId,
      amount: req.body.amount ? Number(req.body.amount) : null,
      reason: String(req.body.reason || 'Billing refund').trim(),
      actor: req.user
    });
    res.status(201).json({ refund });
  }));

  router.get('/promo-codes', asyncHandler(async (req, res) => {
    const where = req.user.role === 'patient'
      ? `is_active = 1 AND (expires_at IS NULL OR date(expires_at) >= date('now'))`
      : '1=1';
    const promoCodes = db.all(`SELECT * FROM promo_codes WHERE ${where} ORDER BY id DESC`);
    res.json({ promoCodes });
  }));

  router.post('/promo-codes', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const {
      code,
      description = '',
      discount_type = 'percent',
      discount_value,
      min_bill_amount = 0,
      max_uses = null,
      expires_at = null
    } = req.body;
    const normCode = String(code || '').trim().toUpperCase();
    const val = Number(discount_value);
    if (!normCode || !Number.isFinite(val) || val <= 0) {
      throw new AppError(400, 'Valid promo code and positive discount value are required.');
    }
    if (!['percent', 'flat'].includes(discount_type)) {
      throw new AppError(400, 'discount_type must be percent or flat.');
    }
    if (discount_type === 'percent' && val > 100) {
      throw new AppError(400, 'Percentage discount cannot exceed 100%.');
    }
    const existing = db.get('SELECT id FROM promo_codes WHERE upper(code) = ?', [normCode]);
    if (existing) throw new AppError(409, `Promo code ${normCode} already exists.`);

    const info = db.run(
      `INSERT INTO promo_codes (code, description, discount_type, discount_value, min_bill_amount, max_uses, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [normCode, String(description || '').trim(), discount_type, val, Number(min_bill_amount || 0), max_uses ? Number(max_uses) : null, expires_at || null, req.user.id]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'billing.promo_created',
      entityType: 'promo_code',
      entityId: info.lastInsertRowid,
      details: { code: normCode, discount_type, discount_value: val }
    });
    res.status(201).json({ promoCode: db.get('SELECT * FROM promo_codes WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.post('/bills/:id/apply-promo', asyncHandler(async (req, res) => {
    const billId = Number(req.params.id);
    const code = String(req.body.code || '').trim().toUpperCase();
    if (!code) throw new AppError(400, 'Promo code is required.');

    const bill = db.get('SELECT * FROM payments WHERE id = ?', [billId]);
    if (!bill) throw new AppError(404, 'Bill not found.');
    if (req.user.role === 'patient' && bill.patient_id !== req.user.patient_id) {
      throw new AppError(403, 'Access denied to this bill.');
    }
    if (String(bill.status || '').toLowerCase() === 'paid') {
      throw new AppError(409, 'Cannot apply promo code to an already paid bill.');
    }
    if (bill.promo_code) {
      throw new AppError(409, `Promo code ${bill.promo_code} has already been applied to this bill.`);
    }

    const promo = db.get('SELECT * FROM promo_codes WHERE upper(code) = ? AND is_active = 1', [code]);
    if (!promo) throw new AppError(404, 'Invalid or inactive promo code.');
    if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
      throw new AppError(400, 'This promo code has expired.');
    }
    if (promo.max_uses && Number(promo.used_count || 0) >= Number(promo.max_uses)) {
      throw new AppError(400, 'Promo code redemption limit reached.');
    }
    const baseAmount = Number(bill.amount);
    if (baseAmount < Number(promo.min_bill_amount || 0)) {
      throw new AppError(400, `Minimum bill amount of ₹${Number(promo.min_bill_amount).toFixed(2)} required for ${promo.code}.`);
    }

    const rawDiscount = promo.discount_type === 'percent'
      ? (baseAmount * Number(promo.discount_value)) / 100
      : Number(promo.discount_value);
    const discountAmount = Math.min(Number(rawDiscount.toFixed(2)), Math.max(0, Number((baseAmount - 1).toFixed(2))));
    const finalAmount = Number((baseAmount - discountAmount).toFixed(2));

    db.transaction(() => {
      db.run(
        `UPDATE payments SET amount = ?, promo_code = ?, discount_amount = ?, updated_at = datetime('now') WHERE id = ?`,
        [finalAmount, promo.code, discountAmount, bill.id]
      );
      const inv = db.get('SELECT * FROM invoices WHERE id = ?', [bill.invoice_id]);
      if (inv) {
        const nextTotal = Math.max(1, Number((inv.total_amount - discountAmount).toFixed(2)));
        const nextBal = Math.max(0, Number((nextTotal - inv.paid_amount).toFixed(2)));
        db.run(
          `UPDATE invoices SET discount = COALESCE(discount, 0) + ?, total_amount = ?, balance_due = ?, updated_at = datetime('now') WHERE id = ?`,
          [discountAmount, nextTotal, nextBal, inv.id]
        );
      }
      db.run(`UPDATE promo_codes SET used_count = COALESCE(used_count, 0) + 1 WHERE id = ?`, [promo.id]);
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'billing.promo_applied',
        entityType: 'payment',
        entityId: bill.id,
        details: { code: promo.code, discountAmount, beforeAmount: baseAmount, afterAmount: finalAmount }
      });
    })();

    const [updated] = queryBills(db, { where: ['p.id = ?'], params: [bill.id], limit: 1 });
    res.json({ bill: updated, discountAmount });
  }));

  router.post('/reconcile', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const billsChecked = db.get(`SELECT COUNT(*) as cnt FROM payments`)?.cnt || 0;
    const paidSum = db.get(`SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE LOWER(status) = 'paid'`)?.s || 0;
    const invoicePaidSum = db.get(`SELECT COALESCE(SUM(paid_amount), 0) as s FROM invoices`)?.s || 0;
    const lateRefunds = db.get(`SELECT COUNT(*) as cnt FROM payments WHERE late_payment_refund_needed = 1`)?.cnt || 0;
    const mismatchRows = db.all(
      `SELECT i.id, i.invoice_number, i.paid_amount,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id AND LOWER(p.status) = 'paid'), 0) as payment_sum
       FROM invoices i
       WHERE ABS(COALESCE(i.paid_amount, 0) - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id AND LOWER(p.status) = 'paid'), 0)) > 0.05`
    );
    const mismatchesFound = mismatchRows.length + lateRefunds;
    const notes = mismatchesFound === 0
      ? `Reconciliation clean: ₹${Number(paidSum).toFixed(2)} across ${billsChecked} bills.`
      : `${mismatchRows.length} invoice/payment discrepancy(s), ${lateRefunds} late-payment refund flag(s).`;

    const ref = `RECON-${Date.now().toString().slice(-6)}`;
    const info = db.run(
      `INSERT INTO bill_reconciliations (reconciliation_ref, bills_checked, mismatches_found, gateway_total, ledger_total, notes, run_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ref, billsChecked, mismatchesFound, Number(paidSum.toFixed(2)), Number(invoicePaidSum.toFixed(2)), notes, req.user.id]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'billing.reconciliation_run',
      entityType: 'bill_reconciliation',
      entityId: info.lastInsertRowid,
      details: { ref, billsChecked, mismatchesFound, lateRefunds }
    });
    res.status(201).json({
      reconciliation: db.get('SELECT * FROM bill_reconciliations WHERE id = ?', [info.lastInsertRowid]),
      mismatches: mismatchRows,
      latePaymentRefundFlags: lateRefunds
    });
  }));

  router.get('/reconciliations', requirePermission('finance.manage'), asyncHandler(async (_req, res) => {
    const reconciliations = db.all(
      `SELECT br.*, u.full_name as run_by_name
       FROM bill_reconciliations br LEFT JOIN users u ON u.id = br.run_by
       ORDER BY br.id DESC LIMIT 30`
    );
    res.json({ reconciliations });
  }));

  router.get('/statements/income-expense', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const fromDate = req.query.from_date ? String(req.query.from_date) : null;
    const toDate = req.query.to_date ? String(req.query.to_date) : null;
    const payDateFilter = [fromDate ? 'date(COALESCE(paid_at, created_at)) >= date(?)' : null, toDate ? 'date(COALESCE(paid_at, created_at)) <= date(?)' : null].filter(Boolean);
    const payParams = [fromDate, toDate].filter(Boolean);
    const expDateFilter = [fromDate ? 'date(expense_date) >= date(?)' : null, toDate ? 'date(expense_date) <= date(?)' : null].filter(Boolean);
    const expParams = [fromDate, toDate].filter(Boolean);
    const refDateFilter = [fromDate ? 'date(created_at) >= date(?)' : null, toDate ? 'date(created_at) <= date(?)' : null].filter(Boolean);

    const incomeByCategory = db.all(
      `SELECT COALESCE(bill_type, 'other') as category, COUNT(*) as count, COALESCE(SUM(amount), 0) as total
       FROM payments
       WHERE LOWER(status) IN ('paid', 'refunded', 'partially_refunded') ${payDateFilter.length ? `AND ${payDateFilter.join(' AND ')}` : ''}
       GROUP BY COALESCE(bill_type, 'other')
       ORDER BY total DESC`,
      payParams
    );
    const expensesByCategory = db.all(
      `SELECT category, COUNT(*) as count, COALESCE(SUM(amount), 0) as total
       FROM expenses
       ${expDateFilter.length ? `WHERE ${expDateFilter.join(' AND ')}` : ''}
       GROUP BY category
       ORDER BY total DESC`,
      expParams
    );
    const totalIncome = incomeByCategory.reduce((s, r) => s + Number(r.total || 0), 0);
    const totalExpenses = expensesByCategory.reduce((s, r) => s + Number(r.total || 0), 0);
    const totalRefunds = db.get(
      `SELECT COALESCE(SUM(amount), 0) as s FROM refunds ${refDateFilter.length ? `WHERE ${refDateFilter.join(' AND ')}` : ''}`,
      payParams
    )?.s || 0;

    res.json({
      period: { fromDate, toDate },
      totalIncome: Number(totalIncome.toFixed(2)),
      totalRefunds: Number(totalRefunds.toFixed(2)),
      totalExpenses: Number(totalExpenses.toFixed(2)),
      netPosition: Number((totalIncome - totalRefunds - totalExpenses).toFixed(2)),
      incomeByCategory,
      expensesByCategory
    });
  }));

  router.get('/adjustments', requirePermission('finance.manage'), asyncHandler(async (_req, res) => {
    const adjustments = db.all(
      `SELECT fa.*, i.invoice_number, p.payment_ref, u.full_name as approved_by_name
       FROM financial_adjustments fa
       LEFT JOIN invoices i ON i.id = fa.invoice_id
       LEFT JOIN payments p ON p.id = fa.payment_id
       LEFT JOIN users u ON u.id = fa.approved_by
       ORDER BY fa.id DESC LIMIT 100`
    );
    res.json({ adjustments });
  }));

  router.post('/adjustments', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const { payment_id = null, invoice_id = null, adjustment_type = 'Write-off', amount, reason } = req.body;
    const val = Number(amount);
    const cleanReason = String(reason || '').trim();
    if (!cleanReason || cleanReason.length < 4) {
      throw new AppError(400, 'Detailed financial adjustment reason is mandatory.');
    }
    if (!Number.isFinite(val) || val === 0) {
      throw new AppError(400, 'Non-zero adjustment amount is required.');
    }
    const result = db.transaction(() => {
      let targetInvId = invoice_id ? Number(invoice_id) : null;
      let targetPayId = payment_id ? Number(payment_id) : null;
      if (targetPayId && !targetInvId) {
        const pay = db.get('SELECT invoice_id FROM payments WHERE id = ?', [targetPayId]);
        if (pay) targetInvId = pay.invoice_id;
      }
      const ref = `ADJ-${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
      const info = db.run(
        `INSERT INTO financial_adjustments (adjustment_ref, invoice_id, payment_id, adjustment_type, amount, reason, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [ref, targetInvId, targetPayId, String(adjustment_type || 'Write-off'), val, cleanReason, req.user.id]
      );
      if (targetInvId) {
        const inv = db.get('SELECT * FROM invoices WHERE id = ?', [targetInvId]);
        if (inv) {
          const nextTotal = Math.max(0, Number((inv.total_amount + val).toFixed(2)));
          const nextBal = Math.max(0, Number((nextTotal - inv.paid_amount).toFixed(2)));
          db.run(`UPDATE invoices SET total_amount = ?, balance_due = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
            [nextTotal, nextBal, nextBal <= 0 ? 'Paid' : inv.status, inv.id]);
        }
      }
      logAudit(db, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'billing.financial_adjustment',
        entityType: 'financial_adjustment',
        entityId: info.lastInsertRowid,
        details: { ref, invoice_id: targetInvId, payment_id: targetPayId, adjustment_type, amount: val, reason: cleanReason }
      });
      return db.get('SELECT * FROM financial_adjustments WHERE id = ?', [info.lastInsertRowid]);
    })();
    res.status(201).json({ adjustment: result });
  }));

  router.get('/cashier-reconciliation', requirePermission('finance.manage'), asyncHandler(async (_req, res) => {
    const closings = db.all(
      `SELECT cr.*, u.full_name as cashier_name
       FROM cashier_reconciliations cr LEFT JOIN users u ON u.id = cr.cashier_user_id
       ORDER BY cr.id DESC LIMIT 50`
    );
    const todayCollected = db.get(
      `SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE LOWER(status) = 'paid' AND date(COALESCE(paid_at, created_at)) = date('now')`
    )?.s || 0;
    res.json({ closings, todayCollected: Number(todayCollected.toFixed(2)) });
  }));

  router.post('/cashier-reconciliation', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const { shift_date, actual_cash, notes = '' } = req.body;
    const shiftDate = String(shift_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const actualCashNum = Number(actual_cash);
    if (!Number.isFinite(actualCashNum) || actualCashNum < 0) {
      throw new AppError(400, 'Valid non-negative actual cash count is required.');
    }
    const expectedCash = db.get(
      `SELECT COALESCE(SUM(amount), 0) as s FROM payments
       WHERE LOWER(status) = 'paid' AND date(COALESCE(paid_at, created_at)) = date(?)`,
      [shiftDate]
    )?.s || 0;
    const variance = Number((actualCashNum - expectedCash).toFixed(2));
    const status = Math.abs(variance) < 0.05 ? 'Balanced' : 'Variance Flagged';
    const ref = `SHIFT-${shiftDate.replace(/-/g, '')}-${crypto.randomInt(100, 999)}`;
    const info = db.run(
      `INSERT INTO cashier_reconciliations (shift_ref, cashier_user_id, shift_date, expected_cash, actual_cash, variance, notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [ref, req.user.id, shiftDate, Number(expectedCash.toFixed(2)), actualCashNum, variance, String(notes || '').trim(), status]
    );
    logAudit(db, {
      actorUserId: req.user.id,
      actorRole: req.user.role,
      action: 'billing.cashier_shift_closed',
      entityType: 'cashier_reconciliation',
      entityId: info.lastInsertRowid,
      details: { ref, shiftDate, expectedCash, actualCash: actualCashNum, variance, status }
    });
    res.status(201).json({ closing: db.get('SELECT * FROM cashier_reconciliations WHERE id = ?', [info.lastInsertRowid]) });
  }));

  router.get('/ledger', requirePermission('finance.manage'), asyncHandler(async (_req, res) => {
    const payments = db.all(
      `SELECT p.*, i.invoice_number, pu.full_name as patient_name
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
       JOIN patient_profiles pat ON pat.id = p.patient_id JOIN users pu ON pu.id = pat.user_id
       ORDER BY p.id DESC LIMIT 50`
    );
    const expenses = db.all(
      `SELECT e.*, d.name as department_name FROM expenses e LEFT JOIN departments d ON d.id = e.department_id ORDER BY e.id DESC LIMIT 50`
    );
    const refunds = db.all('SELECT * FROM refunds ORDER BY id DESC LIMIT 50');
    const transactions = db.all('SELECT * FROM financial_transactions ORDER BY id DESC LIMIT 50');

    const totals = {
      totalInvoiced: db.get('SELECT COALESCE(SUM(total_amount),0) as s FROM invoices').s,
      totalCollected: db.get("SELECT COALESCE(SUM(amount),0) as s FROM payments WHERE LOWER(status) = 'paid'").s,
      totalOutstanding: db.get("SELECT COALESCE(SUM(balance_due),0) as s FROM invoices WHERE status IN ('Pending','Processing')").s,
      totalExpenses: db.get('SELECT COALESCE(SUM(amount),0) as s FROM expenses').s,
      totalRefunds: db.get('SELECT COALESCE(SUM(amount),0) as s FROM refunds').s
    };

    res.json({ totals, payments, expenses, refunds, transactions });
  }));

  router.post('/expenses', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
    const { category, description, amount, department_id = null, expense_date } = req.body;
    const ref = `EXP-${Date.now().toString().slice(-6)}`;
    const info = db.run(
      `INSERT INTO expenses (expense_ref, department_id, category, description, amount, expense_date, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ref, department_id ? Number(department_id) : null, category, description, Number(amount), expense_date || new Date().toISOString().slice(0, 10), req.user.id]
    );
    res.status(201).json({ expense: db.get('SELECT * FROM expenses WHERE id = ?', [info.lastInsertRowid]) });
  }));

  return router;
}
