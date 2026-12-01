import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHmsApp } from '../server.js';
import { startTestServer } from './helpers.js';

test('Audit Log Archival: Admin-only manual archival moves >90 day logs to archived_audit_logs and preserves recent logs', async () => {
  const srv = await startTestServer();
  try {
    const adminClient = srv.createClient();
    const hrClient = srv.createClient();
    await adminClient.login('admin@demo.com', 'Admin@123');
    await hrClient.login('hr@demo.com', 'Hr@123');

    // Insert synthetic old logs (>90 days) and recent logs (<90 days)
    const old1 = srv.db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('admin', 'test.legacy_action_1', 'user', '1', '{"note":"120 days old"}', datetime('now', '-120 days'))`
    ).lastInsertRowid;
    const old2 = srv.db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('doctor', 'test.legacy_action_2', 'patient', '2', '{"note":"95 days old"}', datetime('now', '-95 days'))`
    ).lastInsertRowid;
    const recent1 = srv.db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('nurse', 'test.recent_action', 'bed', '3', '{"note":"10 days old"}', datetime('now', '-10 days'))`
    ).lastInsertRowid;

    // Non-admin rejected
    const forbiddenArchive = await hrClient.post('/api/admin/audit-logs/archive', { retention_days: 90 });
    assert.equal(forbiddenArchive.status, 403);

    const forbiddenStats = await hrClient.get('/api/admin/audit-logs/archive-stats');
    assert.equal(forbiddenStats.status, 403);

    // Invalid retention_days rejected
    const invalidDays = await adminClient.post('/api/admin/audit-logs/archive', { retention_days: 0 });
    assert.equal(invalidDays.status, 400);

    // Stats before archive show 2 eligible logs
    const beforeStats = await adminClient.get('/api/admin/audit-logs/archive-stats');
    assert.equal(beforeStats.status, 200);
    assert.equal(beforeStats.data.stats.eligibleCount, 2);

    // Admin triggers manual archive
    const archiveRes = await adminClient.post('/api/admin/audit-logs/archive', { retention_days: 90, mode: 'archive' });
    assert.equal(archiveRes.status, 200);
    assert.equal(archiveRes.data.archivedCount, 2);
    assert.equal(archiveRes.data.deletedCount, 2);
    assert.equal(archiveRes.data.stats.eligibleCount, 0);
    assert.equal(archiveRes.data.stats.archivedCount, 2);

    // Verify old logs removed from active table and stored in archived_audit_logs
    assert.equal(srv.db.get('SELECT id FROM audit_logs WHERE id = ?', [old1]), undefined);
    assert.equal(srv.db.get('SELECT id FROM audit_logs WHERE id = ?', [old2]), undefined);
    assert.ok(srv.db.get('SELECT id FROM audit_logs WHERE id = ?', [recent1]));

    const archivedOld1 = srv.db.get('SELECT * FROM archived_audit_logs WHERE original_log_id = ?', [old1]);
    const archivedOld2 = srv.db.get('SELECT * FROM archived_audit_logs WHERE original_log_id = ?', [old2]);
    assert.ok(archivedOld1);
    assert.ok(archivedOld2);
    assert.equal(archivedOld1.action, 'test.legacy_action_1');
    assert.equal(archivedOld2.action, 'test.legacy_action_2');

    // Audit trail records the manual archival operation itself
    const auditRecord = srv.db.get("SELECT * FROM audit_logs WHERE action = 'admin.audit_logs_archived' ORDER BY id DESC LIMIT 1");
    assert.ok(auditRecord);
  } finally {
    await srv.close();
  }
});

test('Audit Log Archival: Automatic scheduled timer archives >90 day logs cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medicore-audit-timer-'));
  const dbPath = path.join(tmpDir, 'hms.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const dataDir = path.join(tmpDir, 'data');

  const { db } = createHmsApp({
    dbPath,
    uploadDir,
    dataDir,
    jwtSecret: 'medicore-timer-test-secret',
    seedDemo: false,
    enableNoShowTimer: false,
    enableReminderTimer: false,
    enableAuditArchiveTimer: true,
    auditArchiveIntervalMs: 40,
    auditRetentionDays: 90,
  });

  try {
    const oldId = db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('system', 'test.auto_archive_target', 'system', '99', '{"auto":true}', datetime('now', '-100 days'))`
    ).lastInsertRowid;

    // Wait briefly for the recurring timer to execute
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(db.get('SELECT id FROM audit_logs WHERE id = ?', [oldId]), undefined);
    const archived = db.get('SELECT * FROM archived_audit_logs WHERE original_log_id = ?', [oldId]);
    assert.ok(archived, 'Expected automatic archival timer to move >90 day log to archived_audit_logs');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Audit Log Archival: Respects Admin-configured audit_log_retention_days setting and returns deleted count', async () => {
  const srv = await startTestServer();
  try {
    const adminClient = srv.createClient();
    await adminClient.login('admin@demo.com', 'Admin@123');

    const updateSetting = await adminClient.put('/api/admin/settings', {
      key: 'audit_log_retention_days',
      value: '30',
    });
    assert.equal(updateSetting.status, 200);

    const age45 = srv.db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('admin', 'test.age_45_days', 'setting', 'audit_log_retention_days', '{"before":{"value":"90"},"after":{"value":"30"}}', datetime('now', '-45 days'))`
    ).lastInsertRowid;
    const age10 = srv.db.run(
      `INSERT INTO audit_logs (actor_role, action, entity_type, entity_id, details, created_at)
       VALUES ('admin', 'test.age_10_days', 'setting', 'other', '{}', datetime('now', '-10 days'))`
    ).lastInsertRowid;

    const res = await adminClient.post('/api/admin/audit-logs/archive', { mode: 'archive' });
    assert.equal(res.status, 200);
    assert.equal(res.data.retentionDays, 30);
    assert.equal(res.data.deletedCount, 1);
    assert.ok(res.data.message.includes('Deleted 1'));
    assert.equal(srv.db.get('SELECT id FROM audit_logs WHERE id = ?', [age45]), undefined);
    assert.ok(srv.db.get('SELECT id FROM audit_logs WHERE id = ?', [age10]));
  } finally {
    await srv.close();
  }
});

