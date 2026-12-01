import assert from 'node:assert/strict';
import test from 'node:test';
import { markTeleconsultNoShows, processAppointmentReminders } from '../routes/teleconsult.js';
import { startTestServer } from './helpers.js';

test('Bed History endpoint returns real database turnover events after status updates', async () => {
  const ctx = await startTestServer();
  try {
    const admin = ctx.createClient();
    await admin.login('admin@demo.com', 'Admin@123');

    const bedsRes = await admin.get('/api/beds');
    assert.equal(bedsRes.status, 200);
    const availableBed = bedsRes.data.beds.find((b) => b.status === 'Available');
    assert.ok(availableBed, 'Expected at least one Available bed');

    const patch1 = await admin.patch(`/api/beds/${availableBed.id}/status`, {
      status: 'Maintenance',
      notes: 'Scheduled calibration check',
    });
    assert.equal(patch1.status, 200);

    const patch2 = await admin.patch(`/api/beds/${availableBed.id}/status`, {
      status: 'Available',
      notes: 'Calibration passed',
    });
    assert.equal(patch2.status, 200);

    const histRes = await admin.get(`/api/beds/${availableBed.id}/history`);
    assert.equal(histRes.status, 200);
    assert.ok(Array.isArray(histRes.data.history));
    assert.ok(histRes.data.history.length >= 2, 'Expected at least 2 recorded transitions');
    assert.equal(histRes.data.history[0].status, 'Available');
    assert.equal(histRes.data.history[1].status, 'Maintenance');
    assert.ok(histRes.data.history[0].assignee, 'Expected assignee name on history entry');
    assert.ok(histRes.data.history[0].timestamp, 'Expected timestamp on history entry');
  } finally {
    await ctx.close();
  }
});

test('Teleconsultation booking, consent requirement, double-booking conflict, and cross-user isolation', async () => {
  const ctx = await startTestServer();
  try {
    const patient1 = ctx.createClient();
    await patient1.login('patient@demo.com', 'Patient@123');

    // Register a second patient with its own client cookie jar to test double-booking and cross-user isolation
    const patient2 = ctx.createClient();
    const regRes = await patient2.post('/api/auth/register', {
      full_name: 'Second Teleconsult Patient',
      email: 'patient2.tc@demo.com',
      password: 'Password@123',
      role: 'patient',
      phone: '+15558899001',
      dob: '1991-04-12',
      gender: 'Female',
      address: '202 Clinic Ave',
      consent: true,
    });
    assert.equal(regRes.status, 201);

    await patient2.login('patient2.tc@demo.com', 'Password@123');

    const docsRes = await patient1.get('/api/teleconsult/doctors');
    assert.equal(docsRes.status, 200);
    assert.ok(docsRes.data.doctors.length > 0);
    const doctor = docsRes.data.doctors[0];

    const slotStart = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const slotEnd = new Date(Date.now() + 32 * 60 * 1000).toISOString();

    // First teleconsultation without consent must be rejected
    const noConsentRes = await patient1.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: slotStart,
      slot_end: slotEnd,
      health_issue: 'Persistent headache',
      consent_given: false,
    });
    assert.equal(noConsentRes.status, 400);

    // Booking with consent succeeds and never leaks room_id
    const bookRes = await patient1.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: slotStart,
      slot_end: slotEnd,
      health_issue: 'Persistent headache',
      consent_given: true,
    });
    assert.equal(bookRes.status, 201);
    const apt = bookRes.data.appointment;
    assert.equal(apt.status, 'pending');
    assert.equal(apt.consultation_type, 'video');
    assert.equal(apt.room_id, undefined, 'room_id must never be exposed to client');

    // Second patient attempting to book same doctor + slot_start gets 409 double-booking conflict
    const conflictRes = await patient2.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'audio',
      slot_start: slotStart,
      slot_end: slotEnd,
      health_issue: 'Seasonal cough',
      consent_given: true,
    });
    assert.equal(conflictRes.status, 409);
    assert.match(conflictRes.data.error, /taken|pick another/i);

    // Cross-user isolation: patient2 cannot read, cancel, or join patient1's appointment
    const otherRead = await patient2.get(`/api/teleconsult/appointments/${apt.id}`);
    assert.equal(otherRead.status, 403);

    const otherCancel = await patient2.patch(`/api/teleconsult/appointments/${apt.id}`, { status: 'cancelled' });
    assert.equal(otherCancel.status, 403);

    const otherJoin = await patient2.post('/api/teleconsult/join-consultation', { appointment_id: apt.id });
    assert.equal(otherJoin.status, 403);
  } finally {
    await ctx.close();
  }
});

test('Teleconsultation server-time window gating, doctor join notification, notes gate, and no-show sweep', async () => {
  const ctx = await startTestServer();
  try {
    const patient = ctx.createClient();
    await patient.login('patient@demo.com', 'Patient@123');

    const doctorClient = ctx.createClient();
    await doctorClient.login('doctor@demo.com', 'Doctor@123');

    const docsRes = await patient.get('/api/teleconsult/doctors');
    const docProfile = docsRes.data.doctors.find((d) => d.full_name.includes('Elena')) || docsRes.data.doctors[0];

    // 1) Too early slot (2 hours in future) -> join must fail WINDOW_NOT_OPEN
    const futureStart = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 2.5 * 60 * 60 * 1000).toISOString();
    const earlyAptRes = await patient.post('/api/teleconsult/appointments', {
      doctor_id: docProfile.id,
      consultation_type: 'audio',
      slot_start: futureStart,
      slot_end: futureEnd,
      health_issue: 'Medication refill review',
      consent_given: true,
    });
    assert.equal(earlyAptRes.status, 201);
    const earlyAptId = earlyAptRes.data.appointment.id;

    const confirmEarly = await doctorClient.patch(`/api/teleconsult/appointments/${earlyAptId}`, {
      status: 'confirmed',
    });
    assert.equal(confirmEarly.status, 200);

    const tooEarlyJoin = await patient.post('/api/teleconsult/join-consultation', {
      appointment_id: earlyAptId,
    });
    assert.equal(tooEarlyJoin.status, 403);
    assert.equal(tooEarlyJoin.data.code, 'WINDOW_NOT_OPEN');

    // 2) Active slot (starts in 2 minutes) -> doctor confirms & joins -> in_progress + "Doctor is waiting" notification
    const liveStart = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const liveEnd = new Date(Date.now() + 32 * 60 * 1000).toISOString();
    const liveAptRes = await patient.post('/api/teleconsult/appointments', {
      doctor_id: docProfile.id,
      consultation_type: 'video',
      slot_start: liveStart,
      slot_end: liveEnd,
      health_issue: 'Follow-up blood pressure check',
      consent_given: true,
    });
    assert.equal(liveAptRes.status, 201);
    const liveAptId = liveAptRes.data.appointment.id;

    // Cannot join while still pending
    const joinPending = await doctorClient.post('/api/teleconsult/join-consultation', {
      appointment_id: liveAptId,
    });
    assert.equal(joinPending.status, 409);

    await doctorClient.patch(`/api/teleconsult/appointments/${liveAptId}`, { status: 'confirmed' });

    const docJoin = await doctorClient.post('/api/teleconsult/join-consultation', {
      appointment_id: liveAptId,
    });
    assert.equal(docJoin.status, 200);
    assert.match(docJoin.data.roomName, /^careline-tc-[a-f0-9]{28}$/);
    assert.equal(docJoin.data.role, 'doctor');

    // Verify patient summary is accessible to assigned doctor
    const summaryRes = await doctorClient.get(`/api/teleconsult/appointments/${liveAptId}/patient-summary`);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.data.summary.full_name);

    // Patient receives "Doctor is waiting" notification
    const patNotifs = await patient.get('/api/notifications');
    assert.equal(patNotifs.status, 200);
    assert.ok(
      patNotifs.data.items.some((n) => n.title === 'Doctor is waiting'),
      'Expected "Doctor is waiting" notification after doctor first join'
    );

    // end-consultation without saved notes must be blocked (409)
    const endWithoutNotes = await doctorClient.post('/api/teleconsult/end-consultation', {
      appointment_id: liveAptId,
    });
    assert.equal(endWithoutNotes.status, 409);

    // Save notes, then end-consultation marks completed and computes duration_seconds
    const saveNotesRes = await doctorClient.put(`/api/teleconsult/appointments/${liveAptId}/notes`, {
      diagnosis: 'Controlled essential hypertension',
      notes: 'Continue current antihypertensive regimen and monitor home BP twice weekly.',
      prescription: 'Amlodipine 5mg OD',
      follow_up_date: '2026-12-15',
    });
    assert.equal(saveNotesRes.status, 200);

    const endRes = await doctorClient.post('/api/teleconsult/end-consultation', {
      appointment_id: liveAptId,
    });
    assert.equal(endRes.status, 200);
    assert.equal(endRes.data.appointment.status, 'completed');
    assert.ok(typeof endRes.data.appointment.duration_seconds === 'number');

    // Patient can view their saved notes
    const patNotes = await patient.get(`/api/teleconsult/appointments/${liveAptId}/notes`);
    assert.equal(patNotes.status, 200);
    assert.equal(patNotes.data.note.diagnosis, 'Controlled essential hypertension');

    // 3) No-show sweep marks confirmed appointments 15+ minutes past slot_start with no started_at
    const staleStart = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const staleEnd = new Date(Date.now() + 35 * 60 * 1000).toISOString();
    const staleRes = await patient.post('/api/teleconsult/appointments', {
      doctor_id: docProfile.id,
      consultation_type: 'video',
      slot_start: staleStart,
      slot_end: staleEnd,
      health_issue: 'Missed session test',
      consent_given: true,
    });
    assert.equal(staleRes.status, 201);
    const staleId = staleRes.data.appointment.id;
    await doctorClient.patch(`/api/teleconsult/appointments/${staleId}`, { status: 'confirmed' });

    const sweep = markTeleconsultNoShows(ctx.db, null, Date.now() + 25 * 60 * 1000);
    assert.ok(sweep.appointmentIds.includes(staleId), 'Expected stale appointment to be marked no_show');

    const staleCheck = await patient.get(`/api/teleconsult/appointments/${staleId}`);
    assert.equal(staleCheck.status, 200);
    assert.equal(staleCheck.data.appointment.status, 'no_show');
  } finally {
    await ctx.close();
  }
});
