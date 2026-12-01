import crypto from 'node:crypto';
import { AppError } from '../middleware/errors.js';
import { logAudit } from './audit.js';
import { recordPaymentTx } from './billing.js';
import { createNotification } from './notifications.js';

import net from 'node:net';
import tls from 'node:tls';

export function getIntegrationsStatus() {
  const hasStripe = Boolean(process.env.STRIPE_SECRET_KEY);
  const hasRazorpay = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
  const hasWebhookSecret = Boolean(process.env.PAYMENT_WEBHOOK_SECRET || process.env.RAZORPAY_WEBHOOK_SECRET);
  const hasTwilio = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER);
  const hasMsg91 = Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);
  const hasEmail = Boolean(process.env.SENDGRID_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS));
  const hasWhatsapp = Boolean(process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const hasPacs = Boolean(process.env.PACS_DICOMWEB_URL);
  const hasFhir = Boolean(process.env.FHIR_BASE_URL);
  const hasMaps = Boolean(process.env.GOOGLE_MAPS_API_KEY);

  return {
    paymentGateway: { status: hasStripe || hasRazorpay ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: true },
    razorpay: { status: hasRazorpay ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: true },
    paymentWebhook: { status: hasWebhookSecret ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: true },
    sms: { status: hasTwilio || hasMsg91 ? 'CONFIGURED' : 'NOT CONFIGURED', provider: hasTwilio ? 'Twilio' : hasMsg91 ? 'MSG91' : 'Sandbox', sandboxSupported: true },
    email: { status: hasEmail ? 'CONFIGURED' : 'NOT CONFIGURED', provider: process.env.SENDGRID_API_KEY ? 'SendGrid' : process.env.SMTP_HOST ? 'SMTP' : 'Sandbox', sandboxSupported: true },
    whatsapp: { status: hasWhatsapp ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: true },
    pacsDicom: { status: hasPacs ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: false },
    hl7Fhir: { status: hasFhir ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: false },
    mapsAmbulance: { status: hasMaps ? 'CONFIGURED' : 'NOT CONFIGURED', sandboxSupported: false }
  };
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = String(signatureHeader).replace(/^sha256=/, '').trim();
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
}

export function processPaymentWebhookTx(db, broker, { rawBody, signature, event, sandboxSecret = null }) {
  const configuredSecret = process.env.PAYMENT_WEBHOOK_SECRET || sandboxSecret;
  if (!configuredSecret) {
    throw new AppError(503, 'Payment webhook secret is NOT CONFIGURED on server.');
  }
  if (!verifyWebhookSignature(rawBody, signature, configuredSecret)) {
    throw new AppError(401, 'Invalid payment webhook signature.');
  }
  if (!event || !event.id || !event.type) {
    throw new AppError(400, 'Malformed webhook event payload (id and type required).');
  }

  return db.transaction(() => {
    const existing = db.get('SELECT * FROM webhook_events WHERE event_id = ?', [String(event.id)]);
    if (existing) {
      return { ok: true, duplicate: true, eventId: event.id, status: existing.status };
    }

    let processingResult = { reconciled: false };
    if (event.type === 'payment.succeeded' && event.data && event.data.invoice_id && event.data.amount) {
      const systemActor = db.get("SELECT u.id, r.code as role FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' ORDER BY u.id LIMIT 1");
      processingResult = recordPaymentTx(db, broker, {
        invoiceId: Number(event.data.invoice_id),
        amount: Number(event.data.amount),
        method: event.data.method || (process.env.PAYMENT_WEBHOOK_SECRET ? 'Gateway Webhook' : 'Sandbox Webhook'),
        idempotencyKey: `wh-${event.id}`,
        actor: systemActor || { id: 1, role: 'admin' }
      });
    }

    db.run(
      `INSERT INTO webhook_events (provider, event_id, event_type, signature_valid, payload_json, status)
       VALUES (?, ?, ?, 1, ?, 'Processed')`,
      [event.provider || 'stripe_sandbox', String(event.id), String(event.type), JSON.stringify(event)]
    );

    logAudit(db, {
      actorUserId: null,
      actorRole: 'webhook',
      action: 'integration.payment_webhook_processed',
      entityType: 'webhook_event',
      entityId: String(event.id),
      details: JSON.stringify({ type: event.type, mode: process.env.PAYMENT_WEBHOOK_SECRET ? 'Live' : 'Sandbox' })
    });

    return { ok: true, duplicate: false, eventId: event.id, mode: process.env.PAYMENT_WEBHOOK_SECRET ? 'Live' : 'Sandbox', processingResult };
  })();
}

export function processRazorpayWebhookTx(db, broker, { rawBody, signature, eventIdHeader = null, event, sandboxSecret = null }) {
  const configuredSecret = process.env.RAZORPAY_WEBHOOK_SECRET || sandboxSecret;
  if (!configuredSecret) {
    throw new AppError(503, 'Razorpay webhook secret is NOT CONFIGURED on server.');
  }
  if (!verifyWebhookSignature(rawBody, signature, configuredSecret)) {
    throw new AppError(401, 'Invalid Razorpay webhook signature.');
  }
  const evtType = String(event?.event || event?.type || '');
  const payEntity = event?.payload?.payment?.entity || event?.data || {};
  const evtId = String(eventIdHeader || event?.id || (payEntity?.id ? `rzp-${evtType}-${payEntity.id}` : ''));
  if (!evtType || !evtId) {
    throw new AppError(400, 'Malformed Razorpay webhook payload.');
  }

  return db.transaction(() => {
    const existing = db.get('SELECT * FROM webhook_events WHERE event_id = ?', [evtId]);
    if (existing) {
      return { ok: true, duplicate: true, eventId: evtId, status: existing.status };
    }

    let settledBill = null;
    let conflictAction = null;
    if (evtType === 'payment.captured' || evtType === 'order.paid') {
      const orderId = payEntity.order_id || event?.payload?.order?.entity?.id || null;
      const noteBillId = payEntity?.notes?.bill_id ? Number(payEntity.notes.bill_id) : null;
      const paymentId = payEntity.id || evtId;
      const bill = (orderId && db.get('SELECT * FROM payments WHERE razorpay_order_id = ? LIMIT 1', [orderId])) ||
        (noteBillId && db.get('SELECT * FROM payments WHERE id = ? LIMIT 1', [noteBillId])) || null;

      if (bill) {
        const lowerStatus = String(bill.status || '').toLowerCase();
        if (lowerStatus !== 'paid') {
          const inv = db.get('SELECT * FROM invoices WHERE id = ?', [bill.invoice_id]);
          if (inv && Number(inv.balance_due) <= 0) {
            db.run(
              `UPDATE payments SET late_payment_refund_needed = 1, verification_notes = 'Overpayment via webhook - refund required', updated_at = datetime('now') WHERE id = ?`,
              [bill.id]
            );
            conflictAction = 'overpayment_refund_flagged';
          } else {
            // Check linked slot hold expiration / slot conflict
            const hold = db.get('SELECT * FROM slot_holds WHERE bill_id = ? ORDER BY id DESC LIMIT 1', [bill.id]);
            if (hold && (hold.status === 'Expired' || new Date(hold.expires_at) <= new Date())) {
              const slotTaken = db.get(
                `SELECT id FROM appointments WHERE doctor_id = ? AND slot_start = ? AND id != COALESCE(?, -1) AND lower(status) NOT IN ('cancelled','rescheduled') LIMIT 1`,
                [hold.doctor_id, hold.slot_start, hold.appointment_id]
              );
              if (slotTaken) {
                db.run(
                  `UPDATE payments SET status = 'paid', transaction_id = ?, payment_method = 'Razorpay Webhook', method = 'Razorpay',
                          late_payment_refund_needed = 1, paid_at = datetime('now'), verified_at = datetime('now'),
                          verification_notes = 'Late payment after hold expiry — slot reassigned; refund required', updated_at = datetime('now')
                   WHERE id = ?`,
                  [paymentId, bill.id]
                );
                if (hold.appointment_id) {
                  db.run(`UPDATE appointments SET status = 'cancelled', payment_status = 'Refund Needed', updated_at = datetime('now') WHERE id = ?`, [hold.appointment_id]);
                }
                const pat = db.get('SELECT user_id FROM patient_profiles WHERE id = ?', [bill.patient_id]);
                if (pat) {
                  createNotification(db, broker, {
                    userId: pat.user_id,
                    roles: ['accountant', 'admin'],
                    title: 'Late Payment — Refund Required',
                    message: `Slot hold ${hold.hold_ref} expired before payment completed; slot is taken and a refund for ${bill.payment_ref} is queued.`,
                    category: 'warning',
                    eventType: 'bill:late_refund_needed'
                  });
                }
                conflictAction = 'late_slot_refund_flagged';
              }
            }

            if (!conflictAction) {
              const receiptNo = bill.receipt_number && bill.receipt_number.startsWith('RCPT-')
                ? bill.receipt_number
                : `RCPT-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
              db.run(
                `UPDATE payments
                 SET status = 'paid', receipt_number = ?, transaction_id = ?, payment_method = 'Razorpay',
                     method = 'Razorpay', paid_at = datetime('now'), verified_at = datetime('now'),
                     verification_notes = 'Razorpay Webhook verified', updated_at = datetime('now')
                 WHERE id = ?`,
                [receiptNo, paymentId, bill.id]
              );
              if (inv) {
                const sumPaid = db.get(`SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE invoice_id = ? AND LOWER(status) = 'paid'`, [inv.id]).s;
                const nextBal = Math.max(0, Number((inv.total_amount - sumPaid).toFixed(2)));
                db.run(`UPDATE invoices SET paid_amount = ?, balance_due = ?, status = ?, updated_at = datetime('now') WHERE id = ?`, [sumPaid, nextBal, nextBal <= 0 ? 'Paid' : 'Processing', inv.id]);
              }
              const systemActor = db.get("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'admin' ORDER BY u.id LIMIT 1");
              const txActorId = bill.created_by || bill.recorded_by || systemActor?.id || 1;
              db.run(
                `INSERT INTO financial_transactions (tx_ref, tx_type, reference_table, reference_id, amount, actor_id, notes)
                 VALUES (?, 'Payment', 'payments', ?, ?, ?, ?)`,
                [`TX-RZP-${Date.now()}`, bill.id, bill.amount, txActorId, `Razorpay webhook (${paymentId})`]
              );
              if (hold) {
                db.run(`UPDATE slot_holds SET status = 'Confirmed', updated_at = datetime('now') WHERE id = ?`, [hold.id]);
                if (hold.appointment_id) {
                  db.run(`UPDATE appointments SET status = 'confirmed', payment_status = 'Paid', updated_at = datetime('now') WHERE id = ?`, [hold.appointment_id]);
                }
              }
              settledBill = bill.id;
            }
          }
        }
      }
    }

    db.run(
      `INSERT INTO webhook_events (provider, event_id, event_type, signature_valid, payload_json, status)
       VALUES ('razorpay', ?, ?, 1, ?, 'Processed')`,
      [evtId, evtType, JSON.stringify(event)]
    );
    logAudit(db, {
      actorUserId: null,
      actorRole: 'webhook',
      action: 'integration.razorpay_webhook_processed',
      entityType: 'webhook_event',
      entityId: evtId,
      details: JSON.stringify({ event: evtType, settledBill, conflictAction })
    });

    return { ok: true, duplicate: false, eventId: evtId, settledBill, conflictAction, mode: process.env.RAZORPAY_WEBHOOK_SECRET ? 'Live' : 'Sandbox' };
  })();
}

function sendSmtpEmailRaw({ host, port = 587, user, pass, from, to, subject, text }) {
  return new Promise((resolve, reject) => {
    const secure = Number(port) === 465;
    const socket = secure
      ? tls.connect({ host, port: Number(port), rejectUnauthorized: true })
      : net.connect({ host, port: Number(port) });
    socket.setTimeout(8000);
    let buffer = '';
    const steps = [];
    const sendCmd = (cmd) => {
      socket.write(`${cmd}\r\n`);
    };
    let state = 'GREET';
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('SMTP connection timed out'));
    });
    socket.on('error', (err) => reject(err));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!buffer.endsWith('\n')) return;
      const lines = buffer.trim().split('\n');
      const last = lines[lines.length - 1];
      if (last.length >= 4 && last[3] === '-') return;
      const code = Number(last.slice(0, 3));
      buffer = '';
      steps.push(last);
      if (code >= 400) {
        socket.end();
        reject(new Error(`SMTP error ${last}`));
        return;
      }
      if (state === 'GREET') {
        state = 'EHLO';
        sendCmd(`EHLO careline-hms.local`);
      } else if (state === 'EHLO') {
        state = 'AUTH';
        sendCmd('AUTH LOGIN');
      } else if (state === 'AUTH') {
        state = 'USER';
        sendCmd(Buffer.from(user).toString('base64'));
      } else if (state === 'USER') {
        state = 'PASS';
        sendCmd(Buffer.from(pass).toString('base64'));
      } else if (state === 'PASS') {
        state = 'MAIL';
        sendCmd(`MAIL FROM:<${from}>`);
      } else if (state === 'MAIL') {
        state = 'RCPT';
        sendCmd(`RCPT TO:<${to}>`);
      } else if (state === 'RCPT') {
        state = 'DATA';
        sendCmd('DATA');
      } else if (state === 'DATA') {
        state = 'BODY';
        const payload = `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n.`;
        sendCmd(payload);
      } else if (state === 'BODY') {
        state = 'QUIT';
        sendCmd('QUIT');
        socket.end();
        resolve({ accepted: true });
      }
    });
  });
}

export async function dispatchOtpDelivery(db, { channel, recipient, code, purpose = 'signup', actorUserId = null }) {
  const normChannel = String(channel).toLowerCase();
  const safeRecipient = String(recipient).trim();
  const textBody = `Your CareLine HMS verification code for ${purpose} is ${code}. It expires in 5 minutes.`;

  if (normChannel === 'sms') {
    if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER) {
      const sid = process.env.TWILIO_ACCOUNT_SID;
      const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
      const bodyParams = new URLSearchParams({
        To: safeRecipient,
        From: process.env.TWILIO_FROM_NUMBER,
        Body: textBody
      });
      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: bodyParams.toString()
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        db.run(
          `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, error_message, actor_user_id)
           VALUES ('sms', ?, 'OTP Verification', 'OTP SMS failed', 'Live', 'Failed', ?, ?)`,
          [safeRecipient, errData?.message || `Twilio HTTP ${resp.status}`, actorUserId]
        );
        throw new AppError(502, 'Failed to deliver SMS verification code.');
      }
      const data = await resp.json().catch(() => ({}));
      const ref = data.sid || `TWL-${Date.now()}`;
      db.run(
        `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
         VALUES ('sms', ?, 'OTP Verification', 'One-time verification code dispatched via Twilio (valid 5 minutes).', 'Live', 'Delivered', ?, ?)`,
        [safeRecipient, ref, actorUserId]
      );
      return { mode: 'Live', provider: 'Twilio', providerRef: ref };
    }

    if (process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID) {
      const resp = await fetch('https://control.msg91.com/api/v5/otp', {
        method: 'POST',
        headers: { authkey: process.env.MSG91_AUTH_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: process.env.MSG91_TEMPLATE_ID,
          mobile: safeRecipient.replace(/\D/g, ''),
          otp: code
        })
      });
      if (!resp.ok) {
        db.run(
          `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, error_message, actor_user_id)
           VALUES ('sms', ?, 'OTP Verification', 'MSG91 OTP failed', 'Live', 'Failed', ?, ?)`,
          [safeRecipient, `MSG91 HTTP ${resp.status}`, actorUserId]
        );
        throw new AppError(502, 'Failed to deliver SMS verification code.');
      }
      const ref = `MSG91-${Date.now()}`;
      db.run(
        `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
         VALUES ('sms', ?, 'OTP Verification', 'One-time verification code dispatched via MSG91 (valid 5 minutes).', 'Live', 'Delivered', ?, ?)`,
        [safeRecipient, ref, actorUserId]
      );
      return { mode: 'Live', provider: 'MSG91', providerRef: ref };
    }
  }

  if (normChannel === 'email') {
    const fromEmail = process.env.SENDGRID_FROM_EMAIL || process.env.SMTP_USER || 'no-reply@carelinehms.local';
    if (process.env.SENDGRID_API_KEY) {
      const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: safeRecipient }] }],
          from: { email: fromEmail, name: process.env.HOSPITAL_NAME || 'CareLine HMS' },
          subject: 'CareLine HMS Verification Code',
          content: [{ type: 'text/plain', value: textBody }]
        })
      });
      if (!resp.ok) {
        db.run(
          `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, error_message, actor_user_id)
           VALUES ('email', ?, 'CareLine HMS Verification Code', 'SendGrid OTP failed', 'Live', 'Failed', ?, ?)`,
          [safeRecipient, `SendGrid HTTP ${resp.status}`, actorUserId]
        );
        throw new AppError(502, 'Failed to deliver email verification code.');
      }
      const ref = resp.headers.get('x-message-id') || `SG-${Date.now()}`;
      db.run(
        `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
         VALUES ('email', ?, 'CareLine HMS Verification Code', 'One-time verification code dispatched via SendGrid (valid 5 minutes).', 'Live', 'Delivered', ?, ?)`,
        [safeRecipient, ref, actorUserId]
      );
      return { mode: 'Live', provider: 'SendGrid', providerRef: ref };
    }

    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      try {
        await sendSmtpEmailRaw({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
          from: fromEmail,
          to: safeRecipient,
          subject: 'CareLine HMS Verification Code',
          text: textBody
        });
        const ref = `SMTP-${Date.now()}`;
        db.run(
          `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
           VALUES ('email', ?, 'CareLine HMS Verification Code', 'One-time verification code dispatched via SMTP (valid 5 minutes).', 'Live', 'Delivered', ?, ?)`,
          [safeRecipient, ref, actorUserId]
        );
        return { mode: 'Live', provider: 'SMTP', providerRef: ref };
      } catch (err) {
        db.run(
          `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, error_message, actor_user_id)
           VALUES ('email', ?, 'CareLine HMS Verification Code', 'SMTP OTP failed', 'Live', 'Failed', ?, ?)`,
          [safeRecipient, err?.message || 'SMTP failure', actorUserId]
        );
        throw new AppError(502, 'Failed to deliver email verification code via SMTP.');
      }
    }
  }

  // Sandbox fallback when provider credentials are not configured
  const ref = `OTP-SBX-${Date.now()}`;
  db.run(
    `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
     VALUES (?, ?, 'MediCore Verification Code', 'One-time verification code dispatched (valid 5 minutes).', 'Sandbox', 'Delivered (Sandbox)', ?, ?)`,
    [normChannel, safeRecipient, ref, actorUserId]
  );
  return { mode: 'Sandbox', provider: 'Sandbox', providerRef: ref };
}

export function sendIntegrationMessage(db, { channel, recipient, subject = '', message, actor, sandbox = true }) {
  const normalized = String(channel || '').toLowerCase();
  if (!['sms', 'email', 'whatsapp'].includes(normalized)) {
    throw new AppError(400, 'Unsupported channel. Allowed: sms, email, whatsapp.');
  }
  if (!recipient || !String(recipient).trim()) {
    throw new AppError(400, 'Recipient is required.');
  }
  if (!message || !String(message).trim()) {
    throw new AppError(400, 'Message body is required.');
  }
  if (normalized === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(recipient).trim())) {
    throw new AppError(400, 'Valid recipient email address is required.');
  }
  if ((normalized === 'sms' || normalized === 'whatsapp') && String(recipient).replace(/[^0-9+]/g, '').length < 7) {
    throw new AppError(400, 'Valid recipient phone number is required.');
  }

  const statuses = getIntegrationsStatus();
  const isLiveConfigured = statuses[normalized]?.status === 'CONFIGURED';

  if (!isLiveConfigured && !sandbox) {
    db.run(
      `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, error_message, actor_user_id)
       VALUES (?, ?, ?, ?, 'Live', 'Blocked - Not Configured', ?, ?)`,
      [normalized, recipient.trim(), subject, message.trim(), `${normalized.toUpperCase()} credentials NOT CONFIGURED`, actor?.id || null]
    );
    throw new AppError(503, `${normalized.toUpperCase()} live credentials are NOT CONFIGURED.`);
  }

  const mode = isLiveConfigured && !sandbox ? 'Live' : 'Sandbox';
  const ref = `SBX-${normalized.toUpperCase()}-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;
  const info = db.run(
    `INSERT INTO integration_deliveries (channel, recipient, subject, message, mode, status, provider_ref, actor_user_id)
     VALUES (?, ?, ?, ?, ?, 'Delivered (Sandbox)', ?, ?)`,
    [normalized, recipient.trim(), subject || null, message.trim(), mode, ref, actor?.id || null]
  );

  return db.get('SELECT * FROM integration_deliveries WHERE id = ?', [info.lastInsertRowid]);
}
