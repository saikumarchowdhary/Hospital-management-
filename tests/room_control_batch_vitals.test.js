import assert from 'node:assert/strict';
import test from 'node:test';
import { BedNotificationBatcher } from '../services/bedNotificationBatcher.js';
import { startTestServer } from './helpers.js';

test('Patient EHR returns complete vital signs history without truncation', async () => {
  const ctx = await startTestServer();
  try {
    const doc = ctx.createClient();
    await doc.login('doctor@demo.com', 'Doctor@123');

    const pats = (await doc.get('/api/patients')).data.patients;
    assert.ok(pats.length > 0);
    const patient = pats[0];

    const beforeRes = await doc.get(`/api/patients/${patient.id}`);
    assert.equal(beforeRes.status, 200);
    const initialCount = beforeRes.data.clinical.vitals.length;

    // Insert 65 additional vital sign records directly via nursing endpoint
    for (let i = 0; i < 65; i += 1) {
      const res = await doc.post('/api/nursing/vitals', {
        patient_id: patient.id,
        encounter_type: i % 2 === 0 ? 'OPD' : 'IPD',
        blood_pressure: `${115 + (i % 15)}/${72 + (i % 10)}`,
        pulse: 68 + (i % 15),
        temperature: 36.5 + (i % 6) * 0.1,
        respiratory_rate: 15 + (i % 4),
        oxygen_saturation: 96 + (i % 4),
      });
      assert.equal(res.status, 201);
    }

    const afterRes = await doc.get(`/api/patients/${patient.id}`);
    assert.equal(afterRes.status, 200);
    assert.equal(
      afterRes.data.clinical.vitals.length,
      initialCount + 65,
      'GET /api/patients/:id must return all recorded vital signs without LIMIT 60 truncation'
    );
  } finally {
    await ctx.close();
  }
});

test('Room Control API: capability gating, light toggle, janitorial dispatch, and RBAC checks', async () => {
  const ctx = await startTestServer();
  try {
    const nurse = ctx.createClient();
    await nurse.login('nurse@demo.com', 'Nurse@123');
    const pat = ctx.createClient();
    await pat.login('patient@demo.com', 'Patient@123');

    const bedsRes = await nurse.get('/api/beds');
    assert.equal(bedsRes.status, 200);
    const supportedBed = bedsRes.data.beds.find((b) => b.room_control?.supported);
    assert.ok(supportedBed, 'Expected at least one bed with hardware-supported Room Control');

    // Toggle room light ON
    const lightOnRes = await nurse.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'toggle_light',
    });
    assert.equal(lightOnRes.status, 200);
    assert.equal(lightOnRes.data.room_control.light_on, true);

    // Toggle room light OFF
    const lightOffRes = await nurse.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'toggle_light',
    });
    assert.equal(lightOffRes.status, 200);
    assert.equal(lightOffRes.data.room_control.light_on, false);

    // Request janitorial service -> creates housekeeping task
    const janRes = await nurse.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'request_janitorial',
    });
    assert.equal(janRes.status, 200);
    assert.equal(janRes.data.room_control.janitorial_requested, true);
    assert.ok(janRes.data.housekeepingTask?.id);

    // Unsupported action -> 400
    const badAction = await nurse.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'unlock_vault',
    });
    assert.equal(badAction.status, 400);

    // Patient RBAC -> 403
    const patAttempt = await pat.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'toggle_light',
    });
    assert.equal(patAttempt.status, 403);

    // Unsupported room hardware -> 409 and GET /api/beds reflects supported: false
    ctx.db.run('UPDATE rooms SET hardware_supported = 0 WHERE id = ?', [supportedBed.room_id]);
    const refreshedBeds = await nurse.get('/api/beds');
    const nowUnsupported = refreshedBeds.data.beds.find((b) => b.id === supportedBed.id);
    assert.equal(nowUnsupported.room_control.supported, false);

    const blockedRes = await nurse.post(`/api/beds/${supportedBed.id}/room-control`, {
      action: 'toggle_light',
    });
    assert.equal(blockedRes.status, 409);
  } finally {
    await ctx.close();
  }
});

test('5-Minute Bed Notification Batching aggregates multiple bed updates into one summary notification', async () => {
  const ctx = await startTestServer();
  try {
    const nurse = ctx.createClient();
    await nurse.login('nurse@demo.com', 'Nurse@123');
    const pat = ctx.createClient();
    await pat.login('patient@demo.com', 'Patient@123');

    const beds = (await nurse.get('/api/beds')).data.beds.filter((b) => b.status === 'Available');
    assert.ok(beds.length >= 2, 'Need at least 2 available beds for batching test');

    const beforeNotifs = (await nurse.get('/api/notifications')).data.notifications.length;

    // Trigger 2 rapid bed status updates
    const patch1 = await nurse.patch(`/api/beds/${beds[0].id}/status`, { status: 'Cleaning' });
    assert.equal(patch1.status, 200);
    assert.equal(patch1.data.bedBatchStatus.pendingCount, 1);

    const patch2 = await nurse.patch(`/api/beds/${beds[1].id}/status`, { status: 'Maintenance' });
    assert.equal(patch2.status, 200);
    assert.equal(patch2.data.bedBatchStatus.pendingCount, 2);

    // Verify no individual notifications flooded the inbox while batched
    const midNotifs = (await nurse.get('/api/notifications')).data;
    assert.equal(midNotifs.notifications.length, beforeNotifs);
    assert.equal(midNotifs.bedBatchStatus.pendingCount, 2);

    // Patient cannot flush ward staff notification batch
    const patFlush = await pat.post('/api/notifications/bed-batch/flush', {});
    assert.equal(patFlush.status, 403);

    // Nurse manually flushes -> produces exactly 1 aggregated summary notification
    const flushRes = await nurse.post('/api/notifications/bed-batch/flush', {});
    assert.equal(flushRes.status, 200);
    assert.equal(flushRes.data.result.flushed, 2);
    assert.equal(flushRes.data.bedBatchStatus.pendingCount, 0);

    const afterNotifs = (await nurse.get('/api/notifications')).data;
    assert.equal(afterNotifs.notifications.length, beforeNotifs + 1);
    assert.match(afterNotifs.notifications[0].title, /Ward Bed Summary/);
    assert.equal(afterNotifs.notifications[0].link, '/#/beds');

    // Verify timer-driven auto-flush on BedNotificationBatcher with short test window
    const publishedEvents = [];
    const mockBroker = {
      publish(eventType, payload) {
        publishedEvents.push({ eventType, payload });
      },
    };
    const timerBatcher = new BedNotificationBatcher(ctx.db, mockBroker, { windowMs: 60 });
    timerBatcher.enqueue({
      bedId: beds[0].id,
      bedCode: beds[0].bed_code,
      wardId: beds[0].ward_id,
      wardName: beds[0].ward_name,
      roomNumber: beds[0].room_number,
      previousStatus: 'Cleaning',
      status: 'Available',
    });
    timerBatcher.enqueue({
      bedId: beds[1].id,
      bedCode: beds[1].bed_code,
      wardId: beds[1].ward_id,
      wardName: beds[1].ward_name,
      roomNumber: beds[1].room_number,
      previousStatus: 'Maintenance',
      status: 'Available',
    });
    await new Promise((r) => setTimeout(r, 150));
    const summaryEv = publishedEvents.find((e) => e.eventType === 'bed:summary_notification');
    assert.ok(summaryEv, 'Timer expiration must emit exactly one bed:summary_notification');
    assert.equal(timerBatcher.getStatus().pendingCount, 0);
    timerBatcher.destroy();
  } finally {
    await ctx.close();
  }
});
