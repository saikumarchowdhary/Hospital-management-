import React, { useMemo, useState } from 'react';
import {
  Video,
  Phone,
  Clock,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  FileText,
  Paperclip,
  Calendar,
  X,
  XCircle,
} from 'lucide-react';
import { useAppointments } from './hooks/useAppointments';
import { useJoinWindow } from './hooks/useJoinWindow';
import { fetchAvailableSlots } from './services/teleconsultApi';

function formatLocalSlotDisplay(isoString) {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  const datePart = d.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const timePart = d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart}, ${timePart}`;
}

function DoctorQueueRow({
  apt,
  serverNow,
  busy,
  onConfirm,
  onCancel,
  onOpenReschedule,
  onJoin,
  onPostNotes,
}) {
  const joinState = useJoinWindow(apt, serverNow);
  const statusLower = String(apt.status || '').toLowerCase();
  const isAudio = String(apt.consultation_type || '').toLowerCase() === 'audio';
  const localTime = apt.slot_start ? formatLocalSlotDisplay(apt.slot_start) : `${apt.appointment_date} · ${apt.appointment_time}`;

  let attachedFiles = [];
  try {
    if (apt.attachments_json) {
      attachedFiles = JSON.parse(apt.attachments_json);
    }
  } catch {}

  return (
    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="min-w-0 space-y-1.5 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono font-bold text-slate-800 dark:text-slate-100 tabular-nums inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            {localTime}
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
            {isAudio ? <Phone className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
            {isAudio ? 'Audio' : 'Video'}
          </span>
          <span>·</span>
          <span className="font-mono text-blue-600 dark:text-blue-400 font-semibold">{apt.appointment_ref}</span>
          <span>·</span>
          <span
            className={`font-semibold capitalize ${
              statusLower === 'confirmed' || statusLower === 'in_progress'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            {statusLower.replace('_', ' ')}
          </span>
        </div>

        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
          {apt.patient_name}{' '}
          <span className="font-normal text-xs text-slate-500 dark:text-slate-400">({apt.patient_code})</span>
        </div>

        {/* Full health issue description so doctor can read prior to consultation */}
        <div className="text-xs text-slate-700 dark:text-slate-200 bg-white/70 dark:bg-slate-900/60 p-2.5 rounded-lg border border-slate-200/60 dark:border-slate-700/60">
          <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px] block mb-0.5">
            Patient Health Issue / Symptoms:
          </span>
          <p className="whitespace-pre-wrap">{apt.health_issue || apt.reason || 'Routine consultation'}</p>
        </div>

        {Array.isArray(attachedFiles) && attachedFiles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold inline-flex items-center gap-1">
              <Paperclip className="w-3 h-3 text-blue-500" />
              {attachedFiles.length} Report{attachedFiles.length > 1 ? 's' : ''}:
            </span>
            {attachedFiles.map((file, idx) => (
              <span
                key={idx}
                className="px-2 py-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded text-[10px] font-mono truncate max-w-xs"
              >
                {file.name || `Attachment ${idx + 1}`}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0 self-end lg:self-center">
        {statusLower === 'pending' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(apt)}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Confirm
          </button>
        )}

        {['pending', 'confirmed'].includes(statusLower) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onOpenReschedule(apt)}
            className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold"
          >
            Reschedule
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

        {['confirmed', 'in_progress'].includes(statusLower) && (
          <button
            type="button"
            onClick={() => onPostNotes(apt)}
            className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
          >
            <FileText className="w-3.5 h-3.5" /> Finish &amp; Notes
          </button>
        )}

        {['pending', 'confirmed'].includes(statusLower) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancel(apt)}
            className="px-2 py-1.5 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
          >
            <XCircle className="w-3.5 h-3.5" /> Cancel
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
  const {
    appointments,
    serverNow,
    loading,
    error,
    reload,
    confirmAppointment,
    cancelAppointment,
    rescheduleAppointment,
  } = useAppointments({
    refreshSignal,
  });
  const [busyId, setBusyId] = useState(null);

  // Reschedule modal state
  const [rescheduleApt, setRescheduleApt] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rescheduleSlots, setRescheduleSlots] = useState([]);
  const [rescheduleSelected, setRescheduleSelected] = useState(null);
  const [rescheduleErr, setRescheduleErr] = useState('');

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

  const handleCancel = async (apt) => {
    setBusyId(apt.id);
    try {
      await cancelAppointment(apt.id);
      if (onNotify) onNotify('Consultation cancelled and patient notified.', 'success');
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to cancel consultation.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenReschedule = async (apt) => {
    const baseDate = apt.slot_start
      ? new Date(apt.slot_start).toISOString().slice(0, 10)
      : apt.appointment_date || new Date().toISOString().slice(0, 10);
    setRescheduleApt(apt);
    setRescheduleDate(baseDate);
    setRescheduleSelected(null);
    setRescheduleErr('');
    try {
      const res = await fetchAvailableSlots(apt.doctor_id, baseDate);
      setRescheduleSlots(res.slots || []);
    } catch {
      setRescheduleSlots([]);
    }
  };

  const handleLoadRescheduleDate = async (nextDate) => {
    setRescheduleDate(nextDate);
    setRescheduleSelected(null);
    if (!rescheduleApt) return;
    try {
      const res = await fetchAvailableSlots(rescheduleApt.doctor_id, nextDate);
      setRescheduleSlots(res.slots || []);
    } catch {
      setRescheduleSlots([]);
    }
  };

  const handleSaveReschedule = async (e) => {
    e.preventDefault();
    if (!rescheduleApt || !rescheduleSelected) return;
    setRescheduleErr('');
    setBusyId(rescheduleApt.id);
    try {
      await rescheduleAppointment(rescheduleApt.id, rescheduleSelected.slot_start, rescheduleSelected.slot_end);
      if (onNotify) onNotify('Appointment rescheduled and patient notified.', 'success');
      setRescheduleApt(null);
    } catch (err) {
      setRescheduleErr(err?.message || 'Unable to reschedule slot.');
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
              onCancel={handleCancel}
              onOpenReschedule={handleOpenReschedule}
              onJoin={(a) => onNavigate && onNavigate(`/appointments/${a.id}/precall`)}
              onPostNotes={(a) => onNavigate && onNavigate(`/appointments/${a.id}/notes`)}
            />
          ))}
        </div>
      )}

      {/* Doctor Reschedule Modal */}
      {rescheduleApt && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveReschedule}
            className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Reschedule Consultation</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {rescheduleApt.appointment_ref} · {rescheduleApt.patient_name}
                </p>
              </div>
              <button type="button" onClick={() => setRescheduleApt(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            {rescheduleErr && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-200">
                {rescheduleErr}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">New Date</label>
              <input
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                value={rescheduleDate}
                onChange={(e) => handleLoadRescheduleDate(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Available Time Slots</label>
                <span className="text-[11px] text-slate-400">Local time</span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                {rescheduleSlots.map((slot) => {
                  const isTaken = slot.is_booked || slot.is_past;
                  const localSlotTime = new Date(slot.slot_start).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <button
                      key={slot.slot_start}
                      type="button"
                      disabled={isTaken}
                      onClick={() => setRescheduleSelected(slot)}
                      className={`py-2 px-2 rounded-lg text-xs font-mono font-semibold border ${
                        isTaken
                          ? 'bg-slate-100 dark:bg-slate-800/40 text-slate-400 border-slate-200 dark:border-slate-800 line-through cursor-not-allowed'
                          : rescheduleSelected?.slot_start === slot.slot_start
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {localSlotTime}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleApt(null)}
                className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!rescheduleSelected || busyId === rescheduleApt.id}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirm Reschedule</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
