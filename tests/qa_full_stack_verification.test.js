import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_USERS } from '../db/seed.js';
import { markTeleconsultNoShows } from '../routes/teleconsult.js';
import { startTestServer } from './helpers.js';

test('QA Full-Stack Verification: Multi-Role Matrix, RBAC, Form Validation, Security & Persistence', async () => {
  const ctx = await startTestServer();
  try {
    // ------------------------------------------------------------------------
    // 1. Multi-Role Authentication Matrix
    // ------------------------------------------------------------------------
    const clients = {};
    for (const u of DEMO_USERS) {
      const client = ctx.createClient();
      const loginRes = await client.login(u.email, u.pass);
      assert.equal(loginRes.status, 200, `Expected 200 login for role: ${u.role} (${u.email})`);
      assert.ok(loginRes.data.user, `Expected user object for ${u.role}`);
      assert.equal(loginRes.data.user.role, u.role);
      clients[u.role] = client;
    }

    // Unauthenticated client
    const anon = ctx.createClient();

    // ------------------------------------------------------------------------
    // 2. Authentication & Authorization Negative Tests
    // ------------------------------------------------------------------------
    // Wrong password test
    const badPassRes = await anon.login('admin@demo.com', 'CompletelyWrongPass!99');
    assert.equal(badPassRes.status, 401);
    assert.match(badPassRes.data.error, /invalid credentials/i);

    // Logged-out access to protected routes
    const anonApts = await anon.get('/api/teleconsult/appointments');
    assert.equal(anonApts.status, 401);

    const anonAdmin = await anon.get('/api/admin/system-events');
    assert.equal(anonAdmin.status, 401);

    // Cross-role privilege enforcement
    const patientAdminAccess = await clients.patient.get('/api/admin/system-events');
    assert.equal(patientAdminAccess.status, 403);

    const nurseHrAccess = await clients.nurse.get('/api/hr/employees');
    assert.equal(nurseHrAccess.status, 403);

    const docPharmacyBatch = await clients.doctor.post('/api/pharmacy/batches', {
      medicine_id: 1,
      batch_number: 'ILLEGAL-01',
      quantity: 100,
    });
    assert.equal(docPharmacyBatch.status, 403);

    // ------------------------------------------------------------------------
    // 3. Form Validation, XSS Neutralization & Edge Cases
    // ------------------------------------------------------------------------
    const docRes = await clients.patient.get('/api/teleconsult/doctors');
    assert.equal(docRes.status, 200);
    const doctor = docRes.data.doctors.find((d) => d.full_name && d.full_name.includes('Elena')) || docRes.data.doctors[0];

    // Empty required fields
    const emptyBooking = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: null,
      consultation_type: '',
      slot_start: '',
      health_issue: '',
    });
    assert.equal(emptyBooking.status, 400);

    // Very long text (> 500 chars)
    const longText = 'A'.repeat(600);
    const overlongBooking = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: new Date(Date.now() + 3600000).toISOString(),
      health_issue: longText,
      consent_given: true,
    });
    assert.equal(overlongBooking.status, 400);

    // Teleconsultation without consent
    const futureSlotStart = new Date(Date.now() + 7200000).toISOString();
    const futureSlotEnd = new Date(Date.now() + 7200000 + 1800000).toISOString();
    const noConsentBooking = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: futureSlotStart,
      slot_end: futureSlotEnd,
      health_issue: 'Ear discomfort <script>alert("xss")</script>',
      consent_given: false,
    });
    assert.equal(noConsentBooking.status, 400);
    assert.match(noConsentBooking.data.error, /consent is required/i);

    // Valid booking with XSS payload in health issue
    const validBooking = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: futureSlotStart,
      slot_end: futureSlotEnd,
      health_issue: 'Ear discomfort <script>alert("xss")</script>',
      consent_given: true,
    });
    assert.equal(validBooking.status, 201);
    const apt = validBooking.data.appointment;
    assert.equal(apt.status, 'pending');
    assert.equal(apt.room_id, undefined, 'room_id must NEVER be exposed in response payload');

    // Double-booking conflict (same doctor + slot_start)
    const secondPatient = ctx.createClient();
    await secondPatient.post('/api/auth/register', {
      full_name: 'QA Patient Two',
      email: 'qa.patient2@demo.com',
      password: 'Password@123',
      role: 'patient',
      phone: '+15557788990',
      dob: '1993-08-20',
      gender: 'Male',
      address: '777 QA Blvd',
      consent: true,
    });
    await secondPatient.login('qa.patient2@demo.com', 'Password@123');

    const doubleBooking = await secondPatient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'audio',
      slot_start: futureSlotStart,
      slot_end: futureSlotEnd,
      health_issue: 'Conflicting appointment attempt',
      consent_given: true,
    });
    assert.equal(doubleBooking.status, 409);
    assert.match(doubleBooking.data.error, /taken|pick another/i);

    // Cross-user read isolation
    const otherRead = await secondPatient.get(`/api/teleconsult/appointments/${apt.id}`);
    assert.equal(otherRead.status, 403);

    // ------------------------------------------------------------------------
    // 4. Server-Time Window Gating & Call Flow
    // ------------------------------------------------------------------------
    // Confirm the appointment first
    await clients.doctor.patch(`/api/teleconsult/appointments/${apt.id}`, { status: 'confirmed' });

    // Too early (slot is 2 hours away) -> WINDOW_NOT_OPEN
    const earlyJoin = await clients.patient.post('/api/teleconsult/join-consultation', {
      appointment_id: apt.id,
    });
    assert.equal(earlyJoin.status, 403);
    assert.equal(earlyJoin.data.code, 'WINDOW_NOT_OPEN');

    // Create an active slot (starts in 3 minutes)
    const activeStart = new Date(Date.now() + 3 * 60 * 1000).toISOString();
    const activeEnd = new Date(Date.now() + 33 * 60 * 1000).toISOString();
    const activeAptRes = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'video',
      slot_start: activeStart,
      slot_end: activeEnd,
      health_issue: 'Routine follow-up',
      consent_given: true,
    });
    assert.equal(activeAptRes.status, 201);
    const activeAptId = activeAptRes.data.appointment.id;

    // Doctor confirms
    await clients.doctor.patch(`/api/teleconsult/appointments/${activeAptId}`, { status: 'confirmed' });

    // Doctor joins call room
    const docJoin = await clients.doctor.post('/api/teleconsult/join-consultation', {
      appointment_id: activeAptId,
    });
    assert.equal(docJoin.status, 200);
    assert.match(docJoin.data.roomName, /^careline-tc-[a-f0-9]{28}$/);
    assert.equal(docJoin.data.role, 'doctor');

    // Patient receives "Doctor is waiting" notification
    const patNotifs = await clients.patient.get('/api/notifications');
    assert.equal(patNotifs.status, 200);
    assert.ok(patNotifs.data.items.some((n) => n.title === 'Doctor is waiting'));

    // Attempting end-consultation before saving notes must return 409
    const prematureEnd = await clients.doctor.post('/api/teleconsult/end-consultation', {
      appointment_id: activeAptId,
    });
    assert.equal(prematureEnd.status, 409);
    assert.match(prematureEnd.data.error, /save clinical diagnosis and consultation notes/i);

    // Save clinical notes
    const saveNotes = await clients.doctor.put(`/api/teleconsult/appointments/${activeAptId}/notes`, {
      diagnosis: 'Seasonal allergic rhinitis',
      notes: 'Advised saline irrigation and cetirizine 10mg as needed.',
      prescription: 'Cetirizine 10mg tablet once daily for 5 days',
      follow_up_date: '2026-12-10',
    });
    assert.equal(saveNotes.status, 200);
    assert.equal(saveNotes.data.note.diagnosis, 'Seasonal allergic rhinitis');

    // End consultation completes successfully
    const completedEnd = await clients.doctor.post('/api/teleconsult/end-consultation', {
      appointment_id: activeAptId,
    });
    assert.equal(completedEnd.status, 200);
    assert.equal(completedEnd.data.appointment.status, 'completed');
    assert.ok(typeof completedEnd.data.appointment.duration_seconds === 'number');

    // ------------------------------------------------------------------------
    // 5. Persistence Across Refresh
    // ------------------------------------------------------------------------
    const reloadedApt = await clients.patient.get(`/api/teleconsult/appointments/${activeAptId}`);
    assert.equal(reloadedApt.status, 200);
    assert.equal(reloadedApt.data.appointment.status, 'completed');
    assert.equal(reloadedApt.data.appointment.note_diagnosis, 'Seasonal allergic rhinitis');
    assert.equal(reloadedApt.data.appointment.note_prescription, 'Cetirizine 10mg tablet once daily for 5 days');

    // ------------------------------------------------------------------------
    // 6. No-Show Auto-Sweep
    // ------------------------------------------------------------------------
    const upcomingStart = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const upcomingEnd = new Date(Date.now() + 32 * 60 * 1000).toISOString();
    const overdueRes = await clients.patient.post('/api/teleconsult/appointments', {
      doctor_id: doctor.id,
      consultation_type: 'audio',
      slot_start: upcomingStart,
      slot_end: upcomingEnd,
      health_issue: 'Missed check-in',
      consent_given: true,
    });
    assert.equal(overdueRes.status, 201);
    const overdueId = overdueRes.data.appointment.id;
    await clients.doctor.patch(`/api/teleconsult/appointments/${overdueId}`, { status: 'confirmed' });

    const sweep = markTeleconsultNoShows(ctx.db, null, Date.now() + 25 * 60 * 1000);
    assert.ok(sweep.appointmentIds.includes(overdueId));

    const checkedNoShow = await clients.patient.get(`/api/teleconsult/appointments/${overdueId}`);
    assert.equal(checkedNoShow.status, 200);
    assert.equal(checkedNoShow.data.appointment.status, 'no_show');
  } finally {
    await ctx.close();
  }
});
