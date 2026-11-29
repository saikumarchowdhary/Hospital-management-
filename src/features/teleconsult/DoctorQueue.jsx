import React, { useMemo, useState } from 'react';
import { Video, Phone, Clock, RefreshCw, AlertCircle, CheckCircle2, FileText } from 'lucide-react';
import { useAppointments } from './hooks/useAppointments';
import { useJoinWindow } from './hooks/useJoinWindow';

function DoctorQueueRow({ apt, serverNow, busy, onConfirm, onJoin, onPostNotes }) {
  const joinState = useJoinWindow(apt, serverNow);
  const statusLower = String(apt.status || '').toLowerCase();
  const isAudio = String(apt.consultation_type || '').toLowerCase() === 'audio';
  const slotTime = apt.slot_start
    ? new Date(apt.slot_start).toISOString().slice(11, 16)
    : apt.appointment_time || '--:--';

  return (
    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono font-bold text-slate-800 dark:text-slate-100 tabular-nums inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            {slotTime} UTC
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
            {isAudio ? <Phone className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
            {isAudio ? 'Audio' : 'Video'}
          </span>
          <span>·</span>
          <span className="font-mono text-blue-600 dark:text-blue-400 font-semibold">{apt.appointment_ref}</span>
          <span>·</span>
          <span className="capitalize font-semibold">{statusLower.replace('_', ' ')}</span>
        </div>

        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
          {apt.patient_name}{' '}
          <span className="font-normal text-xs text-slate-500 dark:text-slate-400">({apt.patient_code})</span>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-1">
          {apt.health_issue || apt.reason || 'Teleconsultation'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {statusLower === 'pending' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(apt)}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Confirm
          </button>
        )}

        {['confirmed', 'in_progress'].includes(statusLower) && (
          <button
            type="button"
            disabled={!joinState.canJoin || busy}
            onClick={() => onJoin(apt)}
            title={joinState.statusText}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums transition-colors ${
              joinState.canJoin
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-not-allowed'
            }`}
          >
            {isAudio ? <Phone className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
            <span>{joinState.canJoin ? 'Join' : joinState.label}</span>
          </button>
        )}

        {statusLower === 'in_progress' && (
          <button
            type="button"
            onClick={() => onPostNotes(apt)}
            className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
          >
            <FileText className="w-3.5 h-3.5" /> Finish &amp; Notes
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * @param {{
 *   refreshSignal?: number;
 *   onNavigate?: (path: string) => void;
 *   onNotify?: (msg: string, tone?: 'success' | 'error') => void;
 *   compact?: boolean;
 * }} props
 */
export function DoctorQueue({ refreshSignal = 0, onNavigate, onNotify, compact = false }) {
  const { appointments, serverNow, loading, error, reload, confirmAppointment } = useAppointments({
    refreshSignal,
  });
  const [busyId, setBusyId] = useState(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  const todaysQueue = useMemo(() => {
    return appointments
      .filter((apt) => {
        const type = String(apt.consultation_type || '').toLowerCase();
        if (!['audio', 'video'].includes(type)) return false;
        const status = String(apt.status || '').toLowerCase();
        if (['cancelled', 'no_show', 'completed'].includes(status)) return false;
        const datePart = apt.slot_start
          ? new Date(apt.slot_start).toISOString().slice(0, 10)
          : apt.appointment_date;
        return datePart === todayStr || status === 'in_progress' || !compact;
      })
      .sort((a, b) => String(a.slot_start || '').localeCompare(String(b.slot_start || '')));
  }, [appointments, todayStr, compact]);

  const handleConfirm = async (apt) => {
    setBusyId(apt.id);
    try {
      await confirmAppointment(apt.id);
      if (onNotify) onNotify('Teleconsultation confirmed and patient notified.', 'success');
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to confirm appointment.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base flex items-center gap-2">
            <Video className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Today&apos;s Teleconsultation Queue</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Audio &amp; video sessions scheduled for today with live server-time join readiness.
          </p>
        </div>

        <button
          type="button"
          onClick={reload}
          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {loading ? (
        <div className="space-y-2.5 animate-pulse">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800" />
          ))}
        </div>
      ) : error ? (
        <div className="p-5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-center space-y-2">
          <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
          <p className="text-xs font-semibold text-rose-800 dark:text-rose-200">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="px-3.5 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      ) : todaysQueue.length === 0 ? (
        <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
          No active teleconsultations in your queue right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {todaysQueue.map((apt) => (
            <DoctorQueueRow
              key={apt.id}
              apt={apt}
              serverNow={serverNow}
              busy={busyId === apt.id}
              onConfirm={handleConfirm}
              onJoin={(a) => onNavigate && onNavigate(`/appointments/${a.id}/precall`)}
              onPostNotes={(a) => onNavigate && onNavigate(`/appointments/${a.id}/notes`)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
