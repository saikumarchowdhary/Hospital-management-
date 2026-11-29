import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchServerTime } from '../services/teleconsultApi';

export function useJoinWindow(appointment, initialServerNow = null) {
  const [offsetMs, setOffsetMs] = useState(() => {
    if (!initialServerNow) return 0;
    const srv = new Date(initialServerNow).getTime();
    return Number.isFinite(srv) ? srv - Date.now() : 0;
  });
  const [tick, setTick] = useState(0);

  const syncServerClock = useCallback(async () => {
    try {
      const res = await fetchServerTime();
      if (res?.serverNow) {
        const srvMs = new Date(res.serverNow).getTime();
        if (Number.isFinite(srvMs)) {
          setOffsetMs(srvMs - Date.now());
        }
      }
    } catch {
      // Keep last known server offset if transient network failure occurs
    } finally {
      setTick((t) => t + 1);
    }
  }, []);

  useEffect(() => {
    syncServerClock();
    const timer = setInterval(syncServerClock, 30000);
    return () => clearInterval(timer);
  }, [syncServerClock]);

  return useMemo(() => {
    const serverNowMs = Date.now() + offsetMs;
    const statusLower = String(appointment?.status || '').toLowerCase();
    const isTeleconsult = ['audio', 'video'].includes(String(appointment?.consultation_type || '').toLowerCase());
    const slotStartRaw =
      appointment?.slot_start ||
      (appointment?.appointment_date && appointment?.appointment_time
        ? `${appointment.appointment_date}T${appointment.appointment_time}:00.000Z`
        : null);
    const slotEndRaw =
      appointment?.slot_end ||
      (slotStartRaw ? new Date(new Date(slotStartRaw).getTime() + 30 * 60 * 1000).toISOString() : null);

    const slotStartMs = slotStartRaw ? new Date(slotStartRaw).getTime() : NaN;
    const slotEndMs = slotEndRaw ? new Date(slotEndRaw).getTime() : NaN;
    const openMs = slotStartMs - 10 * 60 * 1000;

    if (!isTeleconsult || !Number.isFinite(slotStartMs) || !Number.isFinite(slotEndMs)) {
      return {
        canJoin: false,
        label: 'In-Person Visit',
        statusText: 'Online room not applicable',
        isBeforeWindow: false,
        isAfterWindow: false,
        minsUntilOpen: null,
        serverNowMs,
        tick,
      };
    }

    if (!['confirmed', 'in_progress'].includes(statusLower)) {
      const statusText =
        statusLower === 'pending'
          ? 'Awaiting doctor confirmation'
          : statusLower === 'completed'
          ? 'Consultation completed'
          : statusLower === 'cancelled'
          ? 'Cancelled'
          : statusLower === 'no_show'
          ? 'Marked no-show'
          : `Status: ${appointment?.status || 'Unknown'}`;
      return {
        canJoin: false,
        label: 'Unavailable',
        statusText,
        isBeforeWindow: false,
        isAfterWindow: false,
        minsUntilOpen: null,
        serverNowMs,
        tick,
      };
    }

    if (serverNowMs < openMs) {
      const minsUntilOpen = Math.max(1, Math.ceil((openMs - serverNowMs) / 60000));
      return {
        canJoin: false,
        label: `Opens in ${minsUntilOpen} min`,
        statusText: `Opens 10 min before start`,
        isBeforeWindow: true,
        isAfterWindow: false,
        minsUntilOpen,
        serverNowMs,
        tick,
      };
    }

    if (serverNowMs > slotEndMs) {
      return {
        canJoin: false,
        label: 'Slot ended',
        statusText: 'Consultation time window closed',
        isBeforeWindow: false,
        isAfterWindow: true,
        minsUntilOpen: 0,
        serverNowMs,
        tick,
      };
    }

    return {
      canJoin: true,
      label: statusLower === 'in_progress' ? 'Rejoin Call' : 'Join Call',
      statusText: 'Call window open',
      isBeforeWindow: false,
      isAfterWindow: false,
      minsUntilOpen: 0,
      serverNowMs,
      tick,
    };
  }, [appointment, offsetMs, tick]);
}
