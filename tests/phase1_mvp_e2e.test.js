import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { expireStaleSlotHolds } from '../routes/teleconsult.js';
import { startTestServer } from './helpers.js';

test('Phase 1 Item 1: Real OTP cooldown, expiry, 5-attempt lockout, reuse rejection, and token_version invalidation', async () => {
  const ctx = await startTestServer();
  try {
    const email = `otp.patient.${Date.now()}@example.com`;
    const regRes = await ctx.createClient().post('/api/auth/register', {
      account_type: 'patient',
      full_name: 'OTP Security Patient',
      email,
      mobile: '+1-555-7701',
      password: 'Password@123',
      consent: true
    });
    assert.equal(regRes.status, 201);
    const staleToken = regRes.data.accessToken;

    // 1. Send OTP in sandbox mode
    const anon = ctx.createClient();
    const send1 = await anon.post('/api/auth/send-otp', {
      channel: 'email',
      target: email,
      purpose: 'login'
    });
    assert.equal(send1.status, 200);
    assert.equal(send1.data.mode, 'Sandbox');
    assert.ok(/^\d{6}$/.test(send1.data.sandboxCode), 'Sandbox code should be 6 digits');

    // 2. Immediate resend hits 60s cooldown (429)
    const send2 = await anon.post('/api/auth/send-otp', {
      channel: 'email',
      target: email,
      purpose: 'login'
    });
    assert.equal(send2.status, 429);

    // 3. Five wrong OTP attempts trigger 15-min lockout (429)
    for (let i = 1; i <= 4; i++) {
      const bad = await anon.post('/api/auth/verify-otp', {
        channel: 'email',
        target: email,
        purpose: 'login',
        code: '000000'
      });
      assert.equal(bad.status, 400);
    }
    const fifth = await anon.post('/api/auth/verify-otp', {
      channel: 'email',
      target: email,
      purpose: 'login',
      code: '000000'
    });
    assert.equal(fifth.status, 429);

    // Even valid code fails while locked
    const whileLocked = await anon.post('/api/auth/verify-otp', {
      channel: 'email',
      target: email,
      purpose: 'login',
      code: send1.data.sandboxCode
    });
    assert.equal(whileLocked.status, 429);

    // 4. Fresh SMS OTP verify + reuse rejection
    const smsTarget = '+15557701999';
    const smsSend = await anon.post('/api/auth/send-otp', {
      channel: 'sms',
      target: smsTarget,
      purpose: 'signup'
    });
    assert.equal(smsSend.status, 200);
    const smsCode = smsSend.data.sandboxCode;

    const verifyOk = await anon.post('/api/auth/verify-otp', {
      channel: 'sms',
      target: smsTarget,
      purpose: 'signup',
      code: smsCode
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.data.verified, true);

    // Reuse must be rejected
    const reuse = await anon.post('/api/auth/verify-otp', {
      channel: 'sms',
      target: smsTarget,
      purpose: 'signup',
      code: smsCode
    });
    assert.equal(reuse.status, 400);

    // 5. Expired OTP check
    const expSend = await anon.post('/api/auth/send-otp', {
      channel: 'email',
      target: `exp.${email}`,
      purpose: 'signup'
    });
    assert.equal(expSend.status, 200);
    ctx.db.run(
      `UPDATE otp_verifications SET expires_at = datetime('now', '-5 minutes') WHERE target = ?`,
      [`exp.${email}`]
    );
    const expVerify = await anon.post('/api/auth/verify-otp', {
      channel: 'email',
      target: `exp.${email}`,
      purpose: 'signup',
      code: expSend.data.sandboxCode
    });
    assert.equal(expVerify.status, 400);

    // 6. Token version invalidation on password reset
    const meBefore = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${staleToken}` }
    });
    assert.equal(meBefore.status, 200);

    const forgot = await anon.post('/api/auth/forgot-password', { email });
    assert.equal(forgot.status, 200);
    const reset = await anon.post('/api/auth/reset-password', {
      email,
      code: forgot.data.demoResetCode,
      new_password: 'NewPassword@456'
    });
    assert.equal(reset.status, 200);

    const meAfterReset = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${staleToken}` }
    });
    assert.equal(meAfterReset.status, 401);

    const pat = ctx.createClient();
    const loginNew = await pat.login(email, 'NewPassword@456');
    assert.equal(loginNew.status, 200);
    const prevToken = loginNew.data.accessToken;

    // Token version invalidation on change-password too
    const chg = await pat.post('/api/auth/change-password', {
      current_password: 'NewPassword@456',
      new_password: 'ChangedPass@789'
    });
    assert.equal(chg.status, 200);
    assert.ok(chg.data.accessToken);

    const staleAfterChg = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${prevToken}` }
    });
    assert.equal(staleAfterChg.status, 401);

    const validAfterChg = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${chg.data.accessToken}` }
    });
    assert.equal(validAfterChg.status, 200);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Item 2: Teleconsult slot holds, expiry cleanup, late-payment refund flag, and cancel/reschedule window policy', async () => {
  const ctx = await startTestServer();
  try {
    const pat1 = ctx.createClient();
    await pat1.login('patient@demo.com', 'Patient@123');

    const reg2 = await ctx.createClient().post('/api/auth/register', {
      account_type: 'patient',
      full_name: 'Second Hold Patient',
      email: `hold.pat2.${Date.now()}@example.com`,
      mobile: '+1-555-7702',
      password: 'Password@123',
      consent: true
    });
    assert.equal(reg2.status, 201);
    const pat2 = ctx.createClient();
    await pat2.login(reg2.data.user.email, 'Password@123');

    const policyRes = await pat1.get('/api/teleconsult/policy');
    assert.equal(policyRes.status, 200);
    assert.equal(policyRes.data.slotHoldMinutes, 10);

    const docsRes = await pat1.get('/api/teleconsult/doctors');
    assert.equal(docsRes.status, 200);
    const doc = docsRes.data.doctors[0];
    assert.ok(doc);

    const dayFuture = new Date(Date.now() + 72 * 3600 * 1000).toISOString().slice(0, 10);
    const slot1Start = `${dayFuture}T10:00:00.000Z`;
    const slot1End = `${dayFuture}T10:30:00.000Z`;
    const slot2Start = `${dayFuture}T11:00:00.000Z`;
    const slot2End = `${dayFuture}T11:30:00.000Z`;

    // 1. Hold slot -> pending_payment + concurrent second hold blocked (409)
    const hold1 = await pat1.post('/api/teleconsult/holds', {
      doctor_id: doc.id,
      consultation_type: 'video',
      slot_start: slot1Start,
      slot_end: slot1End,
      health_issue: 'Migraine aura follow-up',
      consent_given: true
    });
    assert.equal(hold1.status, 201);
    assert.equal(hold1.data.hold.status, 'Active');
    assert.equal(hold1.data.appointment.status, 'pending_payment');

    const dupHold = await pat2.post('/api/teleconsult/holds', {
      doctor_id: doc.id,
      consultation_type: 'video',
      slot_start: slot1Start,
      slot_end: slot1End,
      health_issue: 'Compete for slot',
      consent_given: true
    });
    assert.equal(dupHold.status, 409);

    // 2. Release hold removes pending_payment appointment and allows pat2 to hold
    const relRes = await pat1.del(`/api/teleconsult/holds/${hold1.data.hold.hold_ref}`);
    assert.equal(relRes.status, 200);
    assert.equal(relRes.data.released, true);

    const hold2 = await pat2.post('/api/teleconsult/holds', {
      doctor_id: doc.id,
      consultation_type: 'audio',
      slot_start: slot1Start,
      slot_end: slot1End,
      health_issue: 'Chest congestion consultation',
      consent_given: true
    });
    assert.equal(hold2.status, 201);

    // 3. Confirm payment on hold -> status becomes confirmed + Paid
    const confirmPay = await pat2.post(`/api/teleconsult/appointments/${hold2.data.appointment.id}/confirm-payment`, {});
    assert.equal(confirmPay.status, 200);
    assert.equal(confirmPay.data.appointment.status, 'confirmed');
    assert.equal(confirmPay.data.appointment.payment_status, 'Paid');

    // 4. Stale hold expiry cleanup + late payment refund flag
    const hold3 = await pat1.post('/api/teleconsult/holds', {
      doctor_id: doc.id,
      consultation_type: 'video',
      slot_start: slot2Start,
      slot_end: slot2End,
      health_issue: 'Dermatology review',
      consent_given: true
    });
    assert.equal(hold3.status, 201);
    // Simulate expired hold timestamp and run cleanup sweep
    ctx.db.run(`UPDATE slot_holds SET expires_at = datetime('now', '-2 minutes') WHERE hold_ref = ?`, [hold3.data.hold.hold_ref]);
    const swept = expireStaleSlotHolds(ctx.db);
    assert.equal(swept.expiredCount, 1);

    // Another patient immediately books slot2 legitimately
    const pat2Book = await pat2.post('/api/teleconsult/appointments', {
      doctor_id: doc.id,
      consultation_type: 'in_person',
      slot_start: slot2Start,
      slot_end: slot2End,
      health_issue: 'Slot 2 booked after hold expiry'
    });
    assert.equal(pat2Book.status, 201);

    // Simulate late Razorpay webhook payment arriving for pat1's expired hold bill
    ctx.db.run(`UPDATE appointments SET status = 'confirmed' WHERE id = ?`, [pat2Book.data.appointment.id]);
    const webhookPayload = {
      id: `evt_late_${Date.now()}`,
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_late_${Date.now()}`,
            notes: { bill_id: String(hold3.data.billId) }
          }
        }
      }
    };
    const rawWebhook = JSON.stringify(webhookPayload);
    const sig = crypto.createHmac('sha256', 'medicore-sandbox-razorpay-webhook-key').update(rawWebhook).digest('hex');
    const rzpRes = await fetch(`${ctx.baseUrl}/api/integrations/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MediCore-HMS',
        'x-sandbox-mode': 'true',
        'x-razorpay-signature': sig
      },
      body: rawWebhook
    });
    assert.equal(rzpRes.status, 200);
    const rzpData = await rzpRes.json();
    assert.equal(rzpData.conflictAction, 'late_slot_refund_flagged');
    const flaggedPay = ctx.db.get(`SELECT late_payment_refund_needed FROM payments WHERE id = ?`, [hold3.data.billId]);
    assert.equal(flaggedPay.late_payment_refund_needed, 1);

    // 5. Configurable cancel/reschedule window enforcement for patients (45m out < 2h window)
    const soonStart = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    const soonEnd = new Date(Date.now() + 75 * 60 * 1000).toISOString();
    const soonBook = await pat1.post('/api/teleconsult/appointments', {
      doctor_id: doc.id,
      consultation_type: 'in_person',
      slot_start: soonStart,
      slot_end: soonEnd,
      health_issue: 'Urgent same-hour check'
    });
    assert.equal(soonBook.status, 201);

    const lateCancel = await pat1.patch(`/api/teleconsult/appointments/${soonBook.data.appointment.id}`, {
      status: 'cancelled'
    });
    assert.equal(lateCancel.status, 400);
    assert.match(lateCancel.data.error, /within 2 hour/i);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Item 3: Clinical records redaction, allergies/history CRUD, patient doc upload/download, and PDF/view audit', async () => {
  const ctx = await startTestServer();
  try {
    const doc = ctx.createClient();
    await doc.login('doctor@demo.com', 'Doctor@123');
    const pat = ctx.createClient();
    await pat.login('patient@demo.com', 'Patient@123');
    const lab = ctx.createClient();
    await lab.login('lab@demo.com', 'Lab@123');

    const regOther = await ctx.createClient().post('/api/auth/register', {
      account_type: 'patient',
      full_name: 'Unrelated Patient',
      email: `idor.pat.${Date.now()}@example.com`,
      mobile: '+1-555-7703',
      password: 'Password@123',
      consent: true
    });
    assert.equal(regOther.status, 201);
    const otherPat = ctx.createClient();
    await otherPat.login(regOther.data.user.email, 'Password@123');

    const patientsRes = await doc.get('/api/patients');
    const demoPat = patientsRes.data.patients.find((p) => p.email === 'patient@demo.com');
    assert.ok(demoPat);

    // 1. Insert unreleased lab & radiology orders + results/reports directly linked to demoPat, verify redaction for patient
    const labTest = ctx.db.get('SELECT id FROM lab_tests LIMIT 1');
    const labStaffUser = ctx.db.get(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code IN ('lab_staff','admin') ORDER BY u.id LIMIT 1`);
    const unreleasedLabRef = `LAB-UNREL-${Date.now()}`;
    const labOrdInfo = ctx.db.run(
      `INSERT INTO lab_orders (order_ref, patient_id, doctor_id, branch_id, test_id, status, ordered_by)
       VALUES (?, ?, 1, 1, ?, 'Completed', 1)`,
      [unreleasedLabRef, demoPat.id, labTest.id]
    );
    ctx.db.run(
      `INSERT INTO lab_results (order_id, result_value, unit, reference_range, abnormal_flag, notes, performed_by)
       VALUES (?, '18.2 g/dL SECRET', 'g/dL', '12-16', 'High', 'Internal pathologist draft note', ?)`,
      [labOrdInfo.lastInsertRowid, labStaffUser.id]
    );
    const unreleasedRadRef = `RAD-UNREL-${Date.now()}`;
    const radOrdInfo = ctx.db.run(
      `INSERT INTO radiology_orders (order_ref, patient_id, doctor_id, modality, study_name, status, ordered_by)
       VALUES (?, ?, 1, 'CT', 'CT Chest Secret', 'Completed', 1)`,
      [unreleasedRadRef, demoPat.id]
    );
    ctx.db.run(
      `INSERT INTO radiology_reports (order_id, findings, impression, reported_by)
       VALUES (?, 'Confidential unverified findings', 'Pending attending review', ?)`,
      [radOrdInfo.lastInsertRowid, labStaffUser.id]
    );

    const patRecRes = await pat.get(`/api/clinical/records/${demoPat.id}`);
    assert.equal(patRecRes.status, 200);
    const hiddenLab = patRecRes.data.labReports.find((l) => l.order_ref === unreleasedLabRef);
    const hiddenRad = patRecRes.data.radiologyReports.find((r) => r.order_ref === unreleasedRadRef);
    assert.ok(hiddenLab, 'Unreleased lab order should appear with Pending review status');
    assert.equal(hiddenLab.display_status, 'Pending review');
    assert.equal(hiddenLab.result_value, null);
    assert.equal(hiddenLab.notes, null);
    assert.ok(hiddenRad, 'Unreleased radiology order should appear with Pending review status');
    assert.equal(hiddenRad.display_status, 'Pending review');
    assert.equal(hiddenRad.findings, null);
    assert.equal(hiddenRad.impression, null);

    // Doctor still sees full findings for clinical review
    const docRecRes = await doc.get(`/api/clinical/records/${demoPat.id}`);
    assert.equal(docRecRes.status, 200);
    assert.equal(docRecRes.data.labReports.find((l) => l.order_ref === unreleasedLabRef).result_value, '18.2 g/dL SECRET');

    // Cross-patient access blocked (403)
    const idorRec = await otherPat.get(`/api/clinical/records/${demoPat.id}`);
    assert.equal(idorRec.status, 403);

    // Once released, patient sees results
    ctx.db.run(`UPDATE lab_orders SET status = 'Released' WHERE order_ref = ?`, [unreleasedLabRef]);
    const patAfterRelease = await pat.get(`/api/clinical/records/${demoPat.id}`);
    const releasedLab = patAfterRelease.data.labReports.find((l) => l.order_ref === unreleasedLabRef);
    assert.equal(releasedLab.display_status, 'Released');
    assert.equal(releasedLab.result_value, '18.2 g/dL SECRET');

    // 2. Allergies, Chronic Conditions, Family History CRUD
    const algAdd = await pat.post('/api/clinical/allergies', {
      allergen: 'Penicillin',
      reaction: 'Hives and urticaria',
      severity: 'High'
    });
    assert.equal(algAdd.status, 201);
    assert.equal(algAdd.data.allergy.allergen, 'Penicillin');

    const ccAdd = await pat.post('/api/clinical/chronic-conditions', {
      condition_name: 'Essential Hypertension',
      diagnosed_date: '2022-05-01',
      status: 'Managed',
      notes: 'Controlled on ACE inhibitor'
    });
    assert.equal(ccAdd.status, 201);

    const fhAdd = await pat.post('/api/clinical/family-history', {
      relation: 'Father',
      condition_name: 'Type 2 Diabetes',
      age_at_diagnosis: '52',
      notes: 'Managed with diet'
    });
    assert.equal(fhAdd.status, 201);

    const recWithHistory = await pat.get(`/api/clinical/records/${demoPat.id}`);
    assert.ok(recWithHistory.data.chronicConditions.some((c) => c.id === ccAdd.data.chronicCondition.id));
    assert.ok(recWithHistory.data.familyHistory.some((f) => f.id === fhAdd.data.familyHistoryItem.id));

    const delCc = await pat.del(`/api/clinical/chronic-conditions/${ccAdd.data.chronicCondition.id}`);
    assert.equal(delCc.status, 200);
    const delFh = await pat.del(`/api/clinical/family-history/${fhAdd.data.familyHistoryItem.id}`);
    assert.equal(delFh.status, 200);

    // 3. Health Wallet upload & download
    const fd = new FormData();
    fd.append('title', 'Outside Lipid Panel Report');
    fd.append('category', 'External Medical Report');
    fd.append('document', new Blob(['Total Cholesterol: 180 mg/dL'], { type: 'text/plain' }), 'lipid-panel.txt');
    const upRes = await pat.post('/api/patients/me/documents', fd);
    assert.equal(upRes.status, 201);
    assert.ok(upRes.data.document.attachment_id);

    const docsList = await pat.get('/api/patients/me/documents');
    assert.equal(docsList.status, 200);
    assert.ok(docsList.data.documents.some((d) => d.id === upRes.data.document.id));

    const dlRes = await pat.get(`/api/admin/attachments/${upRes.data.document.attachment_id}`);
    assert.equal(dlRes.status, 200);
    assert.match(String(dlRes.data), /180 mg\/dL/);

    // Other patient blocked from downloading attachment
    const otherDl = await otherPat.get(`/api/admin/attachments/${upRes.data.document.attachment_id}`);
    assert.equal(otherDl.status, 403);

    // 4. Record download audit
    const auditRes = await pat.post(`/api/clinical/records/${demoPat.id}/audit`, {
      action: 'clinical_records.lab_pdf_downloaded',
      entity_type: 'lab_order',
      entity_id: hiddenLab.id
    });
    assert.equal(auditRes.status, 200);
    const auditRow = ctx.db.get(
      `SELECT * FROM audit_logs WHERE action = 'clinical_records.lab_pdf_downloaded' ORDER BY id DESC LIMIT 1`
    );
    assert.ok(auditRow);

    // Lab role check unused lint prevention
    assert.ok(lab);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Items 4, 5 & 6: Billing webhooks, promos, overpayment guard, refunds, reconciliations, adjustments, cashier shift & Pharmacy refills + allergy safety check', async () => {
  const ctx = await startTestServer();
  try {
    const acc = ctx.createClient();
    await acc.login('accounts@demo.com', 'Accounts@123');
    const doc = ctx.createClient();
    await doc.login('doctor@demo.com', 'Doctor@123');
    const pat = ctx.createClient();
    await pat.login('patient@demo.com', 'Patient@123');
    const pharm = ctx.createClient();
    await pharm.login('pharmacy@demo.com', 'Pharmacy@123');

    const demoPat = (await doc.get('/api/patients')).data.patients.find((p) => p.email === 'patient@demo.com');
    assert.ok(demoPat);

    // === ITEMS 4 & 6: BILLING & ACCOUNTING ===
    // 1. Promo creation + apply
    const promoRes = await acc.post('/api/billing/promo-codes', {
      code: 'CARE20',
      description: '20% OPD Wellness Promo',
      discount_type: 'percent',
      discount_value: 20,
      min_bill_amount: 100
    });
    assert.equal(promoRes.status, 201);

    const billRes = await acc.post('/api/billing/bills', {
      patient_id: demoPat.id,
      bill_type: 'consultation',
      description: 'OPD Specialist Fee',
      amount: 1000
    });
    assert.equal(billRes.status, 201);
    const bill = billRes.data.bill;

    const applyPromo = await pat.post(`/api/billing/bills/${bill.id}/apply-promo`, { code: 'CARE20' });
    assert.equal(applyPromo.status, 200);
    assert.equal(applyPromo.data.discountAmount, 200);
    assert.equal(applyPromo.data.bill.amount, 800);

    // Duplicate promo on same bill rejected
    const dupPromo = await pat.post(`/api/billing/bills/${bill.id}/apply-promo`, { code: 'CARE20' });
    assert.equal(dupPromo.status, 409);

    // 2. Razorpay webhook settlement + replay idempotency + invalid signature rejected
    const evtId = `evt_rzp_${Date.now()}`;
    const whBody = JSON.stringify({
      id: evtId,
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_rzp_${Date.now()}`,
            notes: { bill_id: String(bill.id) }
          }
        }
      }
    });
    const badWh = await fetch(`${ctx.baseUrl}/api/integrations/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MediCore-HMS',
        'x-sandbox-mode': 'true',
        'x-razorpay-signature': 'deadbeef'
      },
      body: whBody
    });
    assert.equal(badWh.status, 401);

    const goodSig = crypto.createHmac('sha256', 'medicore-sandbox-razorpay-webhook-key').update(whBody).digest('hex');
    const okWh = await fetch(`${ctx.baseUrl}/api/integrations/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MediCore-HMS',
        'x-sandbox-mode': 'true',
        'x-razorpay-signature': goodSig
      },
      body: whBody
    });
    assert.equal(okWh.status, 200);
    const okWhData = await okWh.json();
    assert.equal(okWhData.settledBill, bill.id);
    assert.equal(okWhData.duplicate, false);

    // Replay same event ID -> idempotent
    const replayWh = await fetch(`${ctx.baseUrl}/api/integrations/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MediCore-HMS',
        'x-sandbox-mode': 'true',
        'x-razorpay-signature': goodSig
      },
      body: whBody
    });
    assert.equal(replayWh.status, 200);
    assert.equal((await replayWh.json()).duplicate, true);

    // 3. Overpayment guard on already paid bill
    const overpay = await acc.post(`/api/billing/bills/${bill.id}/confirm`, { decision: 'paid' });
    assert.equal(overpay.status, 409);

    // 4. Refund issuance
    const refundRes = await acc.post('/api/billing/refunds', {
      payment_id: bill.id,
      amount: 150,
      reason: 'Duplicate lab line adjustment'
    });
    assert.equal(refundRes.status, 201);
    assert.equal(refundRes.data.refund.amount, 150);

    // 5. Reconciliation, Income/Expense Statement, Financial Adjustments, Cashier Closing
    const reconRes = await acc.post('/api/billing/reconcile', {});
    assert.equal(reconRes.status, 201);
    assert.ok(reconRes.data.reconciliation.reconciliation_ref.startsWith('RECON-'));

    const stmtRes = await acc.get('/api/billing/statements/income-expense');
    assert.equal(stmtRes.status, 200);
    assert.ok(stmtRes.data.totalIncome >= 800);
    assert.ok(stmtRes.data.totalRefunds >= 150);

    const adjBad = await acc.post('/api/billing/adjustments', {
      invoice_id: bill.invoice_id,
      adjustment_type: 'Discount',
      amount: -50,
      reason: ''
    });
    assert.equal(adjBad.status, 400);

    const adjOk = await acc.post('/api/billing/adjustments', {
      invoice_id: bill.invoice_id,
      adjustment_type: 'Waiver',
      amount: -50,
      reason: 'Senior citizen courtesy waiver approved'
    });
    assert.equal(adjOk.status, 201);
    assert.ok(adjOk.data.adjustment.adjustment_ref.startsWith('ADJ-'));

    const shiftRes = await acc.post('/api/billing/cashier-reconciliation', {
      shift_date: new Date().toISOString().slice(0, 10),
      actual_cash: 800,
      notes: 'Evening shift drawer counted'
    });
    assert.equal(shiftRes.status, 201);
    assert.ok(shiftRes.data.closing.shift_ref.startsWith('SHIFT-'));

    // === ITEM 5: PATIENT PRESCRIPTION REFILLS + ALLERGY CROSS-CHECK ===
    // Ensure patient has Penicillin/Amoxicillin allergy recorded
    await pat.post('/api/clinical/allergies', {
      allergen: 'Amoxicillin',
      reaction: 'Skin rash',
      severity: 'High'
    });

    const rxCreate = await doc.post('/api/clinical/prescriptions', {
      patient_id: demoPat.id,
      diagnosis: 'Upper Respiratory Infection',
      medicines: [
        { name: 'Amoxicillin 500mg', dosage: '500mg', frequency: '1-0-1', duration: '5 days', instructions: 'After food' }
      ],
      advice: 'Hydrate well'
    });
    assert.equal(rxCreate.status, 201);
    const rxId = rxCreate.data.prescription.id;

    // First refill attempt blocked by automatic allergy cross-check
    const refillBlocked = await pat.post('/api/pharmacy/refills', {
      prescription_id: rxId,
      notes: 'Running low on tablets'
    });
    assert.equal(refillBlocked.status, 400);
    assert.equal(refillBlocked.data.requiresAcknowledgment, true);
    assert.match(refillBlocked.data.allergyWarning, /Amoxicillin/i);

    // Resubmit with explicit acknowledgment succeeds
    const refillOk = await pat.post('/api/pharmacy/refills', {
      prescription_id: rxId,
      notes: 'Doctor advised completing course',
      acknowledge_allergy: true
    });
    assert.equal(refillOk.status, 201);
    assert.equal(refillOk.data.refill.allergy_acknowledged, 1);

    // Patient cannot review/approve own refill (403)
    const patApprove = await pat.patch(`/api/pharmacy/refills/${refillOk.data.refill.id}`, {
      status: 'Approved'
    });
    assert.equal(patApprove.status, 403);

    // Pharmacist approves and marks Dispensed
    const pharmApprove = await pharm.patch(`/api/pharmacy/refills/${refillOk.data.refill.id}`, {
      status: 'Approved',
      pharmacist_notes: 'Verified with prescribing doctor; safe to dispense'
    });
    assert.equal(pharmApprove.status, 200);
    assert.equal(pharmApprove.data.refill.status, 'Approved');

    const pharmDispense = await pharm.patch(`/api/pharmacy/refills/${refillOk.data.refill.id}`, {
      status: 'Dispensed',
      pharmacist_notes: 'Picked up at counter #2'
    });
    assert.equal(pharmDispense.status, 200);
    assert.equal(pharmDispense.data.refill.status, 'Dispensed');

    const refillsList = await pat.get('/api/pharmacy/refills');
    assert.equal(refillsList.status, 200);
    assert.ok(refillsList.data.refills.some((r) => r.id === refillOk.data.refill.id && r.status === 'Dispensed'));
  } finally {
    await ctx.close();
  }
});
