import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Video, Phone, Building2, CheckCircle2, AlertCircle, ShieldCheck } from 'lucide-react';
import {
  createAppointment,
  fetchAvailableSlots,
  fetchDepartments,
  fetchDoctors,
} from './services/teleconsultApi';

const CONSULT_TYPES = [
  { id: 'in_person', label: 'In-Person', icon: Building2, desc: 'Clinic visit' },
  { id: 'audio', label: 'Audio Call', icon: Phone, desc: 'Voice teleconsult' },
  { id: 'video', label: 'Video Call', icon: Video, desc: 'HD video session' },
];

/**
 * @param {{
 *   userRole?: string;
 *   patients?: any[];
 *   hasConsent?: boolean;
 *   initialDoctorId?: string;
 *   onBooked?: (apt: any) => void;
 *   onNotify?: (msg: string, tone?: 'success' | 'error') => void;
 *   onCancel?: () => void;
 * }} props
 */
export function BookingForm({
  userRole = 'patient',
  patients = [],
  hasConsent = false,
  initialDoctorId = '',
  onBooked,
  onNotify,
  onCancel,
}) {
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [slots, setSlots] = useState([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState(initialDoctorId ? String(initialDoctorId) : '');
  const [patientId, setPatientId] = useState(patients[0]?.id ? String(patients[0].id) : '');
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [consultationType, setConsultationType] = useState('video');
  const [healthIssue, setHealthIssue] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);

  const loadDirectory = async () => {
    setLoadingInit(true);
    setErrorMsg('');
    try {
      const [depts, docs] = await Promise.all([fetchDepartments(), fetchDoctors()]);
      setDepartments(depts);
      setDoctors(docs);
      if (initialDoctorId) {
        const matched = docs.find((d) => String(d.id) === String(initialDoctorId));
        if (matched) {
          setDepartmentId(String(matched.department_id));
          setDoctorId(String(matched.id));
        }
      } else if (docs[0]) {
        setDepartmentId(String(docs[0].department_id || ''));
        setDoctorId(String(docs[0].id));
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load clinical departments and doctors.');
    } finally {
      setLoadingInit(false);
    }
  };

  useEffect(() => {
    loadDirectory();
  }, [initialDoctorId]);

  const filteredDoctors = useMemo(() => {
    if (!departmentId) return doctors;
    return doctors.filter((d) => String(d.department_id) === String(departmentId));
  }, [doctors, departmentId]);

  const selectedDoctor = useMemo(
    () => doctors.find((d) => String(d.id) === String(doctorId)) || null,
    [doctors, doctorId]
  );

  // Auto-switch consultation type if selected doctor doesn't offer current choice
  useEffect(() => {
    if (!selectedDoctor) return;
    if (consultationType === 'video' && !selectedDoctor.offers_video) {
      setConsultationType(selectedDoctor.offers_audio ? 'audio' : 'in_person');
    } else if (consultationType === 'audio' && !selectedDoctor.offers_audio) {
      setConsultationType(selectedDoctor.offers_video ? 'video' : 'in_person');
    }
  }, [selectedDoctor, consultationType]);

  const loadSlots = async (targetDocId, targetDate) => {
    if (!targetDocId || !targetDate) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    try {
      const res = await fetchAvailableSlots(targetDocId, targetDate);
      const list = res.slots || [];
      setSlots(list);
      setSelectedSlot((prev) => {
        if (prev && list.some((s) => s.slot_start === prev.slot_start && !s.is_booked)) return prev;
        return list.find((s) => !s.is_booked) || null;
      });
    } catch {
      setSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  };

  useEffect(() => {
    loadSlots(doctorId, dateStr);
  }, [doctorId, dateStr]);

  const isTeleconsult = consultationType === 'audio' || consultationType === 'video';
  const requiresConsent = isTeleconsult && !hasConsent;

  const currentFee = useMemo(() => {
    if (!selectedDoctor) return 0;
    if (consultationType === 'audio') return Number(selectedDoctor.fee_audio ?? 40);
    if (consultationType === 'video') return Number(selectedDoctor.fee_video ?? 60);
    return Number(selectedDoctor.fee_in_person ?? selectedDoctor.consultation_fee ?? 50);
  }, [selectedDoctor, consultationType]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!doctorId || !selectedSlot) {
      setErrorMsg('Please select a doctor and an available time slot.');
      return;
    }
    if (!healthIssue.trim()) {
      setErrorMsg('Please briefly describe your health issue.');
      return;
    }
    if (requiresConsent && !consentChecked) {
      setErrorMsg('Please acknowledge the teleconsultation consent before booking.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createAppointment({
        doctor_id: Number(doctorId),
        patient_id: userRole !== 'patient' && patientId ? Number(patientId) : undefined,
        department_id: selectedDoctor?.department_id,
        slot_start: selectedSlot.slot_start,
        slot_end: selectedSlot.slot_end,
        consultation_type: consultationType,
        health_issue: healthIssue.trim(),
        consent_given: hasConsent || consentChecked,
      });
      if (onNotify) onNotify('Consultation booked and doctor notified.', 'success');
      if (onBooked) onBooked(res.appointment);
    } catch (err) {
      const msg = err?.message || 'Booking failed.';
      if (err?.status === 409 || msg.toLowerCase().includes('taken') || msg.toLowerCase().includes('booked')) {
        setErrorMsg('This slot was just taken, please pick another.');
        loadSlots(doctorId, dateStr);
      } else {
        setErrorMsg(msg);
      }
      if (onNotify) onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingInit) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 space-y-4 animate-pulse">
        <div className="h-5 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="h-10 bg-slate-100 dark:bg-slate-800 rounded-xl" />
          <div className="h-10 bg-slate-100 dark:bg-slate-800 rounded-xl" />
        </div>
        <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl" />
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>Book Consultation</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Choose In-Person, Audio, or HD Video consultation based on doctor availability.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
          >
            Close
          </button>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {userRole !== 'patient' && patients.length > 0 && (
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Patient
          </label>
          <select
            required
            value={patientId}
            onChange={(e) => setPatientId(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
          >
            <option value="">Select patient...</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name} ({p.patient_code})
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Department
          </label>
          <select
            value={departmentId}
            onChange={(e) => {
              const nextDept = e.target.value;
              setDepartmentId(nextDept);
              const firstDoc = doctors.find((d) => !nextDept || String(d.department_id) === String(nextDept));
              setDoctorId(firstDoc ? String(firstDoc.id) : '');
            }}
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
          >
            <option value="">All Departments</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Doctor
          </label>
          <select
            required
            value={doctorId}
            onChange={(e) => setDoctorId(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
          >
            <option value="">Select doctor...</option>
            {filteredDoctors.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.full_name} · {doc.specialty_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Date
          </label>
          <input
            type="date"
            required
            min={new Date().toISOString().slice(0, 10)}
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Consultation Type Selection with Doctor Fee Matrix */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Consultation Type &amp; Fee
          </label>
          {selectedDoctor && (
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
              Selected Fee: ${currentFee}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {CONSULT_TYPES.map((type) => {
            const Icon = type.icon;
            const offered =
              !selectedDoctor ||
              type.id === 'in_person' ||
              (type.id === 'audio' && Boolean(selectedDoctor.offers_audio)) ||
              (type.id === 'video' && Boolean(selectedDoctor.offers_video));
            const fee = selectedDoctor
              ? type.id === 'audio'
                ? Number(selectedDoctor.fee_audio ?? 40)
                : type.id === 'video'
                ? Number(selectedDoctor.fee_video ?? 60)
                : Number(selectedDoctor.fee_in_person ?? selectedDoctor.consultation_fee ?? 50)
              : null;
            const isSelected = consultationType === type.id;

            return (
              <button
                key={type.id}
                type="button"
                disabled={!offered}
                onClick={() => setConsultationType(type.id)}
                className={`p-3 rounded-xl border text-left transition-all ${
                  !offered
                    ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed'
                    : isSelected
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                    <Icon className="w-4 h-4" />
                    <span>{type.label}</span>
                  </span>
                  <span className={`text-xs font-mono font-bold tabular-nums ${isSelected ? 'text-blue-100' : ''}`}>
                    {offered && fee !== null ? `$${fee}` : 'Unavailable'}
                  </span>
                </div>
                <div className={`text-[11px] mt-1 ${isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>
                  {offered ? type.desc : 'Not offered by doctor'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Time Slots Grid */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Time Slot (UTC)
          </label>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {slots.filter((s) => !s.is_booked).length} slots available
          </span>
        </div>
        {loadingSlots ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 animate-pulse">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-9 bg-slate-100 dark:bg-slate-800 rounded-lg" />
            ))}
          </div>
        ) : slots.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 text-center">
            No slots available for this doctor on {dateStr}.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {slots.map((slot) => {
              const active = selectedSlot?.slot_start === slot.slot_start;
              return (
                <button
                  key={slot.slot_start}
                  type="button"
                  disabled={slot.is_booked}
                  onClick={() => setSelectedSlot(slot)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border font-mono tabular-nums inline-flex items-center justify-center gap-1 transition-all ${
                    slot.is_booked
                      ? 'bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600 border-slate-200 dark:border-slate-800 line-through cursor-not-allowed'
                      : active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>{slot.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Health Issue */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
          Health Issue / Reason for Visit
        </label>
        <textarea
          required
          rows={2}
          maxLength={500}
          value={healthIssue}
          onChange={(e) => setHealthIssue(e.target.value)}
          placeholder="Briefly describe symptoms, duration, or follow-up need..."
          className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
        />
      </div>

      {/* Teleconsultation Consent Checkbox (required before first teleconsult) */}
      {requiresConsent && (
        <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800 cursor-pointer text-xs text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="leading-relaxed">
            <strong className="inline-flex items-center gap-1 text-blue-900 dark:text-blue-200">
              <ShieldCheck className="w-3.5 h-3.5" /> Teleconsultation Consent:
            </strong>{' '}
            I understand that remote audio/video consultations are intended for non-emergency care, no call video/audio recordings are stored, and I agree to share relevant health information with the attending doctor.
          </span>
        </label>
      )}

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={submitting || !selectedSlot || !doctorId}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{submitting ? 'Booking Consultation...' : 'Confirm Consultation Booking'}</span>
        </button>
      </div>
    </form>
  );
}
