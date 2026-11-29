import React, { useMemo, useState } from 'react';
import {
  Video,
  Phone,
  Building2,
  Calendar,
  Clock,
  FileText,
  X,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useAppointments } from './hooks/useAppointments';
import { useJoinWindow } from './hooks/useJoinWindow';
import { fetchAvailableSlots } from './services/teleconsultApi';

const STATUS_LABEL = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No Show',
  Booked: 'Pending',
  Confirmed: 'Confirmed',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
  'No Show': 'No Show',
};

const TYPE_META = {
  video: { label: 'Video', icon: Video },
  audio: { label: 'Audio', icon: Phone },
  in_person: { label: 'In-Person', icon: Building2 },
};

function AppointmentRowActions({
  apt,
  userRole,
  serverNow,
  onJoin,
  onCancel,
  onConfirm,
  onOpenReschedule,
  onOpenNotes,
  onPostCallNotes,
  busyId,
}) {
  const joinState = useJoinWindow(apt, serverNow);
  const statusLower = String(apt.status || '').toLowerCase();
  const isTeleconsult = ['audio', 'video'].includes(String(apt.consultation_type || '').toLowerCase());
  const isActive = ['pending', 'confirmed', 'in_progress', 'booked'].includes(statusLower);
  const isBusy = busyId === apt.id;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {isTeleconsult && ['confirmed', 'in_progress'].includes(statusLower) && (
        <button
          type="button"
          disabled={!joinState.canJoin || isBusy}
          onClick={() => onJoin(apt)}
          title={joinState.statusText}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors tabular-nums ${
            joinState.canJoin
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
          }`}
        >
          {apt.consultation_type === 'audio' ? <Phone className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
          <span>{joinState.label}</span>
        </button>
      )}

      {userRole !== 'patient' && ['pending', 'booked'].includes(statusLower) && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onConfirm(apt)}
          className="px-2.5 py-1.5 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-lg text-xs font-semibold"
        >
          Confirm
        </button>
      )}

      {userRole !== 'patient' && ['pending', 'confirmed', 'booked'].includes(statusLower) && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onOpenReschedule(apt)}
          className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold"
        >
          Reschedule
        </button>
      )}

      {userRole === 'doctor' && statusLower === 'in_progress' && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onPostCallNotes(apt)}
          className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-semibold"
        >
          Complete &amp; Notes
        </button>
      )}

      {statusLower === 'completed' && (
        <button
          type="button"
          onClick={() => onOpenNotes(apt)}
          className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{apt.has_notes ? 'Notes & Rx' : 'Summary'}</span>
        </button>
      )}

      {isActive && ['pending', 'confirmed', 'booked'].includes(statusLower) && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onCancel(apt)}
          className="px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 rounded-lg text-xs font-semibold"
        >
          Cancel
        </button>
      )}
    </div>
  );
}

export function MyAppointments({
  userRole = 'patient',
  searchQuery = '',
  refreshSignal = 0,
  onNavigate,
  onNotify,
}) {
  const {
    appointments,
    serverNow,
    loading,
    error,
    reload,
    cancelAppointment,
    confirmAppointment,
    rescheduleAppointment,
  } = useAppointments({ refreshSignal });

  const [tab, setTab] = useState('upcoming');
  const [busyId, setBusyId] = useState(null);
  const [notesModalApt, setNotesModalApt] = useState(null);
  const [rescheduleApt, setRescheduleApt] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rescheduleSlots, setRescheduleSlots] = useState([]);
  const [rescheduleSelected, setRescheduleSelected] = useState(null);
  const [rescheduleErr, setRescheduleErr] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return appointments.filter((apt) => {
      const statusLower = String(apt.status || '').toLowerCase();
      const isUpcoming = ['pending', 'confirmed', 'in_progress', 'booked', 'rescheduled', 'checked in'].includes(statusLower);
      if (tab === 'upcoming' && !isUpcoming) return false;
      if (tab === 'past' && isUpcoming) return false;
      if (!q) return true;
      return [apt.appointment_ref, apt.doctor_name, apt.patient_name, apt.department_name, apt.health_issue, apt.status]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [appointments, tab, searchQuery]);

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

  const handleCancel = async (apt) => {
    setBusyId(apt.id);
    try {
      await cancelAppointment(apt.id);
      if (onNotify) onNotify('Appointment cancelled.', 'success');
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to cancel appointment.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirm = async (apt) => {
    setBusyId(apt.id);
    try {
      await confirmAppointment(apt.id);
      if (onNotify) onNotify('Appointment confirmed and patient notified.', 'success');
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to confirm appointment.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('upcoming')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              tab === 'upcoming'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Upcoming
          </button>
          <button
            type="button"
            onClick={() => setTab('past')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              tab === 'past'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Past
          </button>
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
        <div className="space-y-3 animate-pulse">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 h-24"
            />
          ))}
        </div>
      ) : error ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-800 p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            No {tab} appointments found
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tab === 'upcoming'
              ? 'Book an In-Person, Audio, or Video consultation to see it here.'
              : 'Completed, cancelled, or past appointments will appear in this tab.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((apt) => {
            const typeKey = String(apt.consultation_type || 'in_person').toLowerCase();
            const typeMeta = TYPE_META[typeKey] || TYPE_META.in_person;
            const TypeIcon = typeMeta.icon;
            const statusLabel = STATUS_LABEL[apt.status] || apt.status;
            const slotDisplay = apt.slot_start
              ? `${new Date(apt.slot_start).toISOString().slice(0, 10)} · ${new Date(apt.slot_start).toISOString().slice(11, 16)} UTC`
              : `${apt.appointment_date} · ${apt.appointment_time}`;

            return (
              <div
                key={apt.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                      {apt.appointment_ref}
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                      <TypeIcon className="w-3.5 h-3.5" />
                      {typeMeta.label}
                    </span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">{slotDisplay}</span>
                    <span>·</span>
                    <span
                      className={`font-semibold ${
                        statusLabel === 'Confirmed' || statusLabel === 'In Progress'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : statusLabel === 'Cancelled' || statusLabel === 'No Show'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {userRole === 'doctor' ? apt.patient_name : apt.doctor_name}{' '}
                    <span className="font-normal text-slate-500 dark:text-slate-400 text-xs">
                      · {apt.department_name || apt.specialty_name}
                      {apt.fee ? ` · $${apt.fee}` : ''}
                    </span>
                  </div>

                  {(apt.health_issue || apt.reason) && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {apt.health_issue || apt.reason}
                    </p>
                  )}

                  {apt.duration_seconds !== null && apt.duration_seconds !== undefined && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Call duration: {Math.floor(apt.duration_seconds / 60)}m {apt.duration_seconds % 60}s
                    </div>
                  )}
                </div>

                <AppointmentRowActions
                  apt={apt}
                  userRole={userRole}
                  serverNow={serverNow}
                  busyId={busyId}
                  onJoin={(a) => onNavigate && onNavigate(`/appointments/${a.id}/precall`)}
                  onCancel={handleCancel}
                  onConfirm={handleConfirm}
                  onOpenReschedule={handleOpenReschedule}
                  onOpenNotes={(a) => setNotesModalApt(a)}
                  onPostCallNotes={(a) => onNavigate && onNavigate(`/appointments/${a.id}/notes`)}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Post-Completion Notes & Prescription Modal */}
      {notesModalApt && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                  Consultation Summary &amp; Prescription
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {notesModalApt.appointment_ref} · {notesModalApt.doctor_name}
                </p>
              </div>
              <button type="button" onClick={() => setNotesModalApt(null)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {notesModalApt.has_notes ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl">
                  <div className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Diagnosis</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {notesModalApt.note_diagnosis || 'Not recorded'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl">
                  <div className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Clinical Notes</div>
                  <div className="text-slate-700 dark:text-slate-200 mt-1 whitespace-pre-wrap">
                    {notesModalApt.note_body || 'No additional notes'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl">
                  <div className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Prescription</div>
                  <div className="text-slate-700 dark:text-slate-200 mt-1 whitespace-pre-wrap">
                    {notesModalApt.note_prescription || 'No medication prescribed'}
                  </div>
                </div>
                {notesModalApt.note_follow_up_date && (
                  <div className="flex items-center justify-between p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl text-blue-800 dark:text-blue-200">
                    <span className="font-semibold">Recommended Follow-up</span>
                    <span className="font-mono font-bold">{notesModalApt.note_follow_up_date}</span>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                Consultation notes have not been finalized yet.
              </p>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setNotesModalApt(null)}
                className="px-4 py-2 bg-slate-900 dark:bg-slate-800 text-white rounded-xl text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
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
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Available Slots (UTC)</label>
              <div className="grid grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                {rescheduleSlots.map((slot) => (
                  <button
                    key={slot.slot_start}
                    type="button"
                    disabled={slot.is_booked}
                    onClick={() => setRescheduleSelected(slot)}
                    className={`py-2 px-2 rounded-lg text-xs font-mono font-semibold border ${
                      slot.is_booked
                        ? 'bg-slate-100 dark:bg-slate-800/40 text-slate-400 border-slate-200 dark:border-slate-800 line-through cursor-not-allowed'
                        : rescheduleSelected?.slot_start === slot.slot_start
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {slot.label}
                  </button>
                ))}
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
