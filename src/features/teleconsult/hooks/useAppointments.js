import { useCallback, useEffect, useState } from 'react';
import {
  fetchAppointments,
  updateAppointmentStatus,
} from '../services/teleconsultApi';

export function useAppointments({ refreshSignal = 0, consultationType = '' } = {}) {
  const [appointments, setAppointments] = useState([]);
  const [hasConsent, setHasConsent] = useState(false);
  const [serverNow, setServerNow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAppointments({ consultationType });
      setAppointments(res.appointments || []);
      setHasConsent(Boolean(res.hasConsent));
      setServerNow(res.serverNow || new Date().toISOString());
    } catch (err) {
      setError(err?.message || 'Unable to load appointments.');
    } finally {
      setLoading(false);
    }
  }, [consultationType]);

  useEffect(() => {
    reload();
  }, [reload, refreshSignal]);

  const cancelAppointment = useCallback(async (id) => {
    await updateAppointmentStatus(id, { status: 'cancelled' });
    await reload();
  }, [reload]);

  const confirmAppointment = useCallback(async (id) => {
    await updateAppointmentStatus(id, { status: 'confirmed' });
    await reload();
  }, [reload]);

  const rescheduleAppointment = useCallback(async (id, slotStart, slotEnd) => {
    await updateAppointmentStatus(id, {
      status: 'confirmed',
      slot_start: slotStart,
      slot_end: slotEnd,
    });
    await reload();
  }, [reload]);

  return {
    appointments,
    hasConsent,
    serverNow,
    loading,
    error,
    reload,
    cancelAppointment,
    confirmAppointment,
    rescheduleAppointment,
  };
}
