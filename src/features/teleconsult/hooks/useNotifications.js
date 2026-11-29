import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchNotifications,
  markNotificationRead,
  subscribeTeleconsultRealtime,
} from '../services/teleconsultApi';

/**
 * @param {{
 *   userId?: number | string | null;
 *   refreshSignal?: number;
 *   onRealtimeUpdate?: (() => void) | null;
 * }} [options]
 */
export function useNotifications({ userId = null, refreshSignal = 0, onRealtimeUpdate = null } = {}) {
  const [notifications, setNotifications] = useState(/** @type {any[]} */ ([]));
  const [loading, setLoading] = useState(false);
  const [latestToast, setLatestToast] = useState(/** @type {{ id: any; title: string; message: string } | null} */ (null));

  const reload = useCallback(async () => {
    if (!userId) {
      setNotifications([]);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchNotifications();
      setNotifications(res.items || []);
    } catch {
      // Keep previous notifications on transient failure
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    reload();
  }, [reload, refreshSignal]);

  useEffect(() => {
    if (!userId) return undefined;
    const unsubscribe = subscribeTeleconsultRealtime({
      userId,
      onAppointmentChange: () => {
        reload();
        if (onRealtimeUpdate) onRealtimeUpdate();
      },
      onNotification: (item) => {
        setNotifications((prev) => [item, ...prev]);
        setLatestToast({
          id: item.id || Date.now(),
          title: item.title || 'Teleconsultation Update',
          message: item.message || item.body || '',
        });
        if (onRealtimeUpdate) onRealtimeUpdate();
      },
    });
    return () => unsubscribe();
  }, [userId, reload, onRealtimeUpdate]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications]
  );

  const markRead = useCallback(async (id) => {
    try {
      await markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
      );
    } catch {}
  }, []);

  const dismissToast = useCallback(() => setLatestToast(null), []);

  return {
    notifications,
    unreadCount,
    loading,
    reload,
    markRead,
    latestToast,
    dismissToast,
  };
}
