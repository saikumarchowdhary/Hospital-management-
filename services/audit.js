export const DEFAULT_AUDIT_RETENTION_DAYS = 90;

export function normalizeRetentionDays(value = DEFAULT_AUDIT_RETENTION_DAYS) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return DEFAULT_AUDIT_RETENTION_DAYS;
  return Math.min(3650, Math.floor(num));
}

export function getConfiguredAuditRetentionDays(db, fallback = DEFAULT_AUDIT_RETENTION_DAYS) {
  try {
    const row = db.get("SELECT value FROM settings WHERE key = 'audit_log_retention_days'");
    if (row && row.value !== undefined && row.value !== null && String(row.value).trim() !== '') {
      const parsed = Number(row.value);
      if (Number.isFinite(parsed) && parsed >= 1) {
        return normalizeRetentionDays(parsed);
      }
    }
  } catch {
    // Ignore if settings table is not yet populated
  }
  const envVal = Number(process.env.AUDIT_LOG_RETENTION_DAYS);
  if (Number.isFinite(envVal) && envVal >= 1) {
    return normalizeRetentionDays(envVal);
  }
  return normalizeRetentionDays(fallback);
}

export function logAudit(db, { actorUserId = null, actorRole = null, action, entityType, entityId = null, details = null, ip = null }) {
  const detailStr = typeof details === 'string' ? details : details ? JSON.stringify(details) : null;
  db.run(
    `INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [actorUserId, actorRole, action, entityType, entityId !== null ? String(entityId) : null, detailStr, ip]
  );
}

export function getAuditArchiveStats(db, retentionDays) {
  const safeDays =
    retentionDays !== undefined && retentionDays !== null
      ? normalizeRetentionDays(retentionDays)
      : getConfiguredAuditRetentionDays(db);
  const cutoffModifier = `-${safeDays} days`;

  const activeRow = db.get('SELECT COUNT(*) as count FROM audit_logs');
  const archivedRow = db.get('SELECT COUNT(*) as count, MAX(archived_at) as last_archived_at FROM archived_audit_logs');
  const eligibleRow = db.get(
    `SELECT COUNT(*) as count FROM audit_logs WHERE datetime(created_at) < datetime('now', ?)`,
    [cutoffModifier]
  );

  return {
    activeCount: Number(activeRow?.count || 0),
    archivedCount: Number(archivedRow?.count || 0),
    eligibleCount: Number(eligibleRow?.count || 0),
    retentionDays: safeDays,
    lastArchivedAt: archivedRow?.last_archived_at || null,
  };
}

export function archiveOldAuditLogs(
  db,
  {
    retentionDays,
    actorUserId = null,
    actorRole = 'system',
    mode = 'archive',
    broker = null,
    ip = null,
  } = {}
) {
  const safeDays =
    retentionDays !== undefined && retentionDays !== null
      ? normalizeRetentionDays(retentionDays)
      : getConfiguredAuditRetentionDays(db);
  const safeMode = mode === 'purge' ? 'purge' : 'archive';
  const cutoffModifier = `-${safeDays} days`;

  const result = db.transaction(() => {
    const eligibleRow = db.get(
      `SELECT COUNT(*) as count FROM audit_logs WHERE datetime(created_at) < datetime('now', ?)`,
      [cutoffModifier]
    );
    const eligibleCount = Number(eligibleRow?.count || 0);

    let archivedCount = 0;
    if (safeMode === 'archive' && eligibleCount > 0) {
      const insertInfo = db.run(
        `INSERT OR IGNORE INTO archived_audit_logs (
           original_log_id, actor_user_id, actor_role, action, entity_type, entity_id, details, ip_address, created_at, archived_by
         )
         SELECT id, actor_user_id, actor_role, action, entity_type, entity_id, details, ip_address, created_at, ?
         FROM audit_logs
         WHERE datetime(created_at) < datetime('now', ?)`,
        [actorUserId, cutoffModifier]
      );
      archivedCount = Number(insertInfo?.changes || 0);
    }

    let deletedCount = 0;
    if (eligibleCount > 0) {
      const delInfo = db.run(
        `DELETE FROM audit_logs WHERE datetime(created_at) < datetime('now', ?)`,
        [cutoffModifier]
      );
      deletedCount = Number(delInfo?.changes || 0);
    }

    if (deletedCount > 0 || actorUserId !== null) {
      logAudit(db, {
        actorUserId,
        actorRole: actorRole || (actorUserId ? 'admin' : 'system'),
        action: actorUserId ? 'admin.audit_logs_archived' : 'system.audit_logs_archived',
        entityType: 'audit_log',
        entityId: safeMode,
        details: {
          mode: safeMode,
          retention_days: safeDays,
          archived_count: archivedCount,
          deleted_count: deletedCount,
        },
        ip,
      });
    }

    const remainingRow = db.get('SELECT COUNT(*) as count FROM audit_logs');
    const totalArchivedRow = db.get('SELECT COUNT(*) as count FROM archived_audit_logs');

    return {
      mode: safeMode,
      retentionDays: safeDays,
      archivedCount,
      deletedCount,
      remainingCount: Number(remainingRow?.count || 0),
      totalArchivedCount: Number(totalArchivedRow?.count || 0),
      executedAt: new Date().toISOString(),
    };
  })();

  if (broker && result.deletedCount > 0 && actorUserId) {
    broker.publish(
      'audit:archived',
      {
        title: 'Audit Logs Archived',
        message: `Archived and deleted ${result.deletedCount} audit log record(s) older than ${result.retentionDays} days.`,
        ...result,
      },
      { roles: ['admin'] }
    );
  }

  return result;
}
