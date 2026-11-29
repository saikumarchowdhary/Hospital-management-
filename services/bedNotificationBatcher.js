import { createNotification } from './notifications.js';

export const DEFAULT_BED_BATCH_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const WARD_STAFF_ROLES = [
  'admin',
  'department_admin',
  'doctor',
  'nurse',
  'receptionist',
  'case_manager',
  'housekeeping',
  'housekeeping_supervisor',
];

export class BedNotificationBatcher {
  constructor(db, broker, options = {}) {
    this.db = db;
    this.broker = broker;
    this.windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : DEFAULT_BED_BATCH_WINDOW_MS;
    this.pendingUpdates = [];
    this.windowStartedAt = null;
    this.windowEndsAt = null;
    this.timer = null;
  }

  enqueue(update) {
    if (!update || !update.bedCode || !update.status) return this.getStatus();
    if (update.previousStatus && update.previousStatus === update.status) {
      return this.getStatus();
    }

    const now = Date.now();
    this.pendingUpdates.push({
      bedId: update.bedId ?? null,
      bedCode: String(update.bedCode),
      wardId: update.wardId ?? null,
      wardName: String(update.wardName || 'Hospital Ward'),
      roomNumber: String(update.roomNumber || ''),
      previousStatus: String(update.previousStatus || 'Unknown'),
      status: String(update.status),
      actorName: update.actorName ? String(update.actorName) : null,
      timestamp: update.timestamp || new Date(now).toISOString(),
    });

    if (!this.timer) {
      this.windowStartedAt = now;
      this.windowEndsAt = now + this.windowMs;
      this.timer = setTimeout(() => {
        this.flush({ reason: 'timer' });
      }, this.windowMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }

    const status = this.getStatus();
    if (this.broker) {
      this.broker.publish(
        'bed:batch_queued',
        {
          ...status,
          latestUpdate: this.pendingUpdates[this.pendingUpdates.length - 1],
        },
        { roles: WARD_STAFF_ROLES }
      );
    }
    return status;
  }

  getStatus() {
    return {
      pendingCount: this.pendingUpdates.length,
      windowMs: this.windowMs,
      windowStartedAt: this.windowStartedAt,
      windowEndsAt: this.windowEndsAt,
      updates: this.pendingUpdates.slice(-20),
    };
  }

  buildSummary(updates) {
    const byStatus = new Map();
    const wards = new Set();
    const netPerBed = new Map();

    for (const u of updates) {
      if (u.wardName) wards.add(u.wardName);
      if (!netPerBed.has(u.bedCode)) {
        netPerBed.set(u.bedCode, {
          bedCode: u.bedCode,
          wardName: u.wardName,
          roomNumber: u.roomNumber,
          initialStatus: u.previousStatus,
          finalStatus: u.status,
          changes: 1,
        });
      } else {
        const entry = netPerBed.get(u.bedCode);
        entry.finalStatus = u.status;
        entry.changes += 1;
      }
    }

    for (const bedSummary of netPerBed.values()) {
      const list = byStatus.get(bedSummary.finalStatus) || [];
      list.push(bedSummary.bedCode);
      byStatus.set(bedSummary.finalStatus, list);
    }

    const uniqueBedCount = netPerBed.size;
    const wardCount = wards.size;
    const statusParts = [];
    for (const [st, codes] of byStatus.entries()) {
      const preview = codes.slice(0, 4).join(', ') + (codes.length > 4 ? ` +${codes.length - 4}` : '');
      statusParts.push(`${codes.length} ${st} (${preview})`);
    }

    if (updates.length === 1) {
      const single = updates[0];
      return {
        title: `Bed Status Summary: ${single.bedCode} → ${single.status}`,
        message: `${single.bedCode} in ${single.wardName}${single.roomNumber ? ` (Room ${single.roomNumber})` : ''} changed from ${single.previousStatus} to ${single.status}.`,
        uniqueBedCount: 1,
        wardCount,
      };
    }

    const title = `Ward Bed Summary (${updates.length} updates · ${uniqueBedCount} ${uniqueBedCount === 1 ? 'bed' : 'beds'})`;
    const wardLabel = wardCount === 1 ? Array.from(wards)[0] : `${wardCount} wards`;
    const message = `5-min batch across ${wardLabel}: ${statusParts.join('; ')}.`;
    return { title, message, uniqueBedCount, wardCount };
  }

  flush({ reason = 'timer' } = {}) {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const updates = this.pendingUpdates.splice(0, this.pendingUpdates.length);
    this.windowStartedAt = null;
    this.windowEndsAt = null;

    if (updates.length === 0) {
      return { flushed: 0, title: null, message: null };
    }

    const summary = this.buildSummary(updates);
    createNotification(this.db, this.broker, {
      roles: WARD_STAFF_ROLES,
      title: summary.title,
      message: summary.message,
      category: 'info',
      link: '/#/beds',
      eventType: 'bed:summary_notification',
    });

    if (this.broker) {
      this.broker.publish(
        'bed:batch_queued',
        {
          pendingCount: 0,
          windowMs: this.windowMs,
          windowStartedAt: null,
          windowEndsAt: null,
          updates: [],
          flushedReason: reason,
        },
        { roles: WARD_STAFF_ROLES }
      );
    }

    return {
      flushed: updates.length,
      title: summary.title,
      message: summary.message,
      uniqueBedCount: summary.uniqueBedCount,
      wardCount: summary.wardCount,
      reason,
    };
  }

  destroy() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingUpdates = [];
    this.windowStartedAt = null;
    this.windowEndsAt = null;
  }
}
