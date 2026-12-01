import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  Video,
  Phone,
  Building2,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Paperclip,
  Trash2,
  Download,
  ArrowRight,
  ArrowLeft,
  FileText,
  User,
  Stethoscope,
  Info,
  CreditCard,
  Lock,
} from 'lucide-react';
import {
  confirmAppointmentPayment,
  createAppointment,
  createSlotHold,
  fetchAvailableSlots,
  fetchDepartments,
  fetchDoctors,
  fetchTeleconsultPolicy,
  releaseSlotHold,
} from './services/teleconsultApi';
import { downloadAppointmentReceiptPdf } from '../../lib/pdfGenerators';

const CONSULT_TYPES = [
  { id: 'in_person', label: 'In-Person', icon: Building2, desc: 'Clinic visit at hospital' },
  { id: 'audio', label: 'Audio Call', icon: Phone, desc: 'Direct voice teleconsultation' },
  { id: 'video', label: 'Video Call', icon: Video, desc: 'Encrypted HD video consultation' },
];

const STEPS = [
  { id: 1, title: 'Department & Doctor', label: 'Doctor' },
  { id: 2, title: 'Date & Time Slot', label: 'Time Slot' },
  { id: 3, title: 'Consultation Details', label: 'Details' },
  { id: 4, title: 'Confirmation', label: 'Confirmation' },
];

/**
 * Format ISO slot into user's local time string: e.g., "Mon, 1 Dec 2026, 10:30 AM"
 */
function formatLocalSlotDisplay(isoString) {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  const datePart = d.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart}, ${timePart}`;
}

/**
 * Generate and trigger download of RFC 5545 .ics file for calendar sync
 */
function downloadIcsCalendar(appointment, doctorName) {
  if (!appointment?.slot_start) return;
  const start = new Date(appointment.slot_start);
  const end = appointment.slot_end
    ? new Date(appointment.slot_end)
    : new Date(start.getTime() + 30 * 60 * 1000);

  const pad = (n) => String(n).padStart(2, '0');
  const formatIcsTime = (d) =>
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

  const startUtc = formatIcsTime(start);
  const endUtc = formatIcsTime(end);
  const nowUtc = formatIcsTime(new Date());
  const ref = appointment.appointment_ref || `APT-${Date.now()}`;
  const docTitle = doctorName || appointment.doctor_name || 'CareLine Specialist';
  const consultType = appointment.consultation_type ? appointment.consultation_type.toUpperCase() : 'CONSULTATION';

  const icsLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CareLine HMS//Appointments//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ref}@carelinehms.com`,
    `DTSTAMP:${nowUtc}`,
    `DTSTART:${startUtc}`,
    `DTEND:${endUtc}`,
    `SUMMARY:CareLine Consultation with Dr. ${docTitle} (${consultType})`,
    `DESCRIPTION:Consultation Ref: ${ref}\\nDoctor: Dr. ${docTitle}\\nType: ${appointment.consultation_type || 'consultation'}\\nIssue: ${appointment.health_issue || 'Consultation'}\\nJoin call or visit clinic at scheduled time.`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([icsLines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', `appointment-${ref}.ics`);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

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
  const [currentStep, setCurrentStep] = useState(1);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [slots, setSlots] = useState([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Form Fields
  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState(initialDoctorId ? String(initialDoctorId) : '');
  const [patientId, setPatientId] = useState(patients[0]?.id ? String(patients[0].id) : '');
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [consultationType, setConsultationType] = useState('video');
  const [healthIssue, setHealthIssue] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [consentChecked, setConsentChecked] = useState(false);

  // Confirmed booking state for Step 4
  const [confirmedAppointment, setConfirmedAppointment] = useState(null);
  const [policy, setPolicy] = useState({ cancelWindowHours: 2, rescheduleWindowHours: 2, slotHoldMinutes: 10 });
  const [activeHold, setActiveHold] = useState(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState(0);
  const [holdingSlot, setHoldingSlot] = useState(false);

  // Load directories
  const loadDirectory = async () => {
    setLoadingInit(true);
    setErrorMsg('');
    try {
      const [depts, docs, pol] = await Promise.all([
        fetchDepartments(),
        fetchDoctors(),
        fetchTeleconsultPolicy().catch(() => null),
      ]);
      if (pol) setPolicy(pol);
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

  useEffect(() => {
    if (!activeHold?.hold?.expires_at) {
      setHoldSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const ms = new Date(activeHold.hold.expires_at).getTime() - Date.now();
      setHoldSecondsLeft(Math.max(0, Math.floor(ms / 1000)));
    };
    updateCountdown();
    const t = setInterval(updateCountdown, 1000);
    return () => clearInterval(t);
  }, [activeHold]);

  const filteredDoctors = useMemo(() => {
    if (!departmentId) return doctors;
    return doctors.filter((d) => String(d.department_id) === String(departmentId));
  }, [doctors, departmentId]);

  const selectedDoctor = useMemo(
    () => doctors.find((d) => String(d.id) === String(doctorId)) || null,
    [doctors, doctorId]
  );

  // Auto-switch consultation type if doctor does not support current choice
  useEffect(() => {
    if (!selectedDoctor) return;
    if (consultationType === 'video' && !selectedDoctor.offers_video) {
      setConsultationType(selectedDoctor.offers_audio ? 'audio' : 'in_person');
    } else if (consultationType === 'audio' && !selectedDoctor.offers_audio) {
      setConsultationType(selectedDoctor.offers_video ? 'video' : 'in_person');
    }
  }, [selectedDoctor, consultationType]);

  // Load slots for selected doctor and date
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
    if (doctorId && dateStr) {
      loadSlots(doctorId, dateStr);
    }
  }, [doctorId, dateStr]);

  const isTeleconsult = consultationType === 'audio' || consultationType === 'video';
  const requiresConsent = isTeleconsult && !hasConsent;

  const currentFee = useMemo(() => {
    if (!selectedDoctor) return 0;
    if (consultationType === 'audio') return Number(selectedDoctor.fee_audio ?? 40);
    if (consultationType === 'video') return Number(selectedDoctor.fee_video ?? 60);
    return Number(selectedDoctor.fee_in_person ?? selectedDoctor.consultation_fee ?? 50);
  }, [selectedDoctor, consultationType]);

  // File upload reader for optional medical reports/images
  const handleFileUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    files.forEach((file) => {
      // 5MB max per attachment
      if (file.size > 5 * 1024 * 1024) {
        if (onNotify) onNotify(`File "${file.name}" exceeds 5MB limit.`, 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = (loadEvt) => {
        setAttachments((prev) => [
          ...prev,
          {
            name: file.name,
            size: file.size,
            type: file.type,
            dataUrl: loadEvt.target?.result,
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const removeAttachment = (index) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  // Step validation
  const validateStep = (step) => {
    setErrorMsg('');
    if (step === 1) {
      if (!doctorId) {
        setErrorMsg('Please select a doctor to continue.');
        return false;
      }
      return true;
    }
    if (step === 2) {
      if (!dateStr) {
        setErrorMsg('Please select an appointment date.');
        return false;
      }
      if (!selectedSlot) {
        setErrorMsg('Please pick an available time slot.');
        return false;
      }
      return true;
    }
    if (step === 3) {
      const issue = healthIssue.trim();
      if (!issue) {
        setErrorMsg('Please describe your health issue or reason for visit (required, up to 500 characters).');
        return false;
      }
      if (issue.length > 500) {
        setErrorMsg('Health issue description cannot exceed 500 characters.');
        return false;
      }
      if (requiresConsent && !consentChecked) {
        setErrorMsg('Please acknowledge teleconsultation consent before booking.');
        return false;
      }
      return true;
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep(currentStep)) {
      setCurrentStep((s) => Math.min(s + 1, 4));
    }
  };

  const handleBack = () => {
    setErrorMsg('');
    setCurrentStep((s) => Math.max(s - 1, 1));
  };

  const handleSubmitBooking = async (e) => {
    if (e) e.preventDefault();
    if (!validateStep(3)) return;

    setSubmitting(true);
    setErrorMsg('');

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
        attachments: attachments.map((a) => ({
          name: a.name,
          size: a.size,
          type: a.type,
          dataUrl: a.dataUrl,
        })),
      });

      const bookedApt = res.appointment;
      setConfirmedAppointment({
        ...bookedApt,
        doctor_name: selectedDoctor?.full_name,
        department_name: selectedDoctor?.department_name || departments.find((d) => String(d.id) === String(departmentId))?.name,
        fee: currentFee,
      });
      setCurrentStep(4);
      if (onNotify) onNotify('Consultation booked successfully and doctor notified.', 'success');
      if (onBooked) onBooked(bookedApt);
    } catch (err) {
      const msg = err?.message || 'Booking failed.';
      if (err?.status === 409 || msg.toLowerCase().includes('taken') || msg.toLowerCase().includes('booked')) {
        setErrorMsg('This slot was just taken, please select another time slot.');
        setCurrentStep(2);
        loadSlots(doctorId, dateStr);
      } else {
        setErrorMsg(msg);
      }
      if (onNotify) onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleHoldAndCheckout = async () => {
    if (!validateStep(3)) return;
    setHoldingSlot(true);
    setErrorMsg('');
    try {
      const res = await createSlotHold({
        doctor_id: Number(doctorId),
        patient_id: userRole !== 'patient' && patientId ? Number(patientId) : undefined,
        department_id: selectedDoctor?.department_id,
        slot_start: selectedSlot.slot_start,
        slot_end: selectedSlot.slot_end,
        consultation_type: consultationType,
        health_issue: healthIssue.trim(),
        consent_given: hasConsent || consentChecked,
      });
      setActiveHold(res);
      if (onNotify) onNotify(`Slot reserved for ${policy.slotHoldMinutes} minutes. Complete payment to confirm.`, 'success');
    } catch (err) {
      const msg = err?.message || 'Unable to hold slot.';
      setErrorMsg(msg);
      if (onNotify) onNotify(msg, 'error');
    } finally {
      setHoldingSlot(false);
    }
  };

  const handleConfirmHoldPayment = async () => {
    if (!activeHold?.appointment?.id) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await confirmAppointmentPayment(activeHold.appointment.id);
      const bookedApt = res.appointment || activeHold.appointment;
      setConfirmedAppointment({
        ...bookedApt,
        doctor_name: selectedDoctor?.full_name,
        department_name: selectedDoctor?.department_name || departments.find((d) => String(d.id) === String(departmentId))?.name,
        fee: currentFee,
        payment_status: 'Paid',
      });
      setActiveHold(null);
      setCurrentStep(4);
      if (onNotify) onNotify('Payment confirmed and consultation scheduled.', 'success');
      if (onBooked) onBooked(bookedApt);
    } catch (err) {
      const msg = err?.message || 'Payment confirmation failed.';
      setErrorMsg(msg);
      if (onNotify) onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReleaseHold = async () => {
    if (!activeHold?.hold?.hold_ref) return;
    setHoldingSlot(true);
    try {
      await releaseSlotHold(activeHold.hold.hold_ref);
      setActiveHold(null);
      loadSlots(doctorId, dateStr);
      if (onNotify) onNotify('Slot hold released.', 'success');
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Failed releasing hold.', 'error');
    } finally {
      setHoldingSlot(false);
    }
  };

  // Prevent doctors from booking
  if (userRole === 'doctor') {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
        <Stethoscope className="w-10 h-10 text-blue-600 dark:text-blue-400 mx-auto" />
        <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
          Doctor Schedule &amp; Queue Management
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Doctor accounts cannot book or create appointments. Doctors can view, confirm, reschedule, cancel, and complete appointments assigned to them via the Doctor Workspace and Appointments panel.
        </p>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold"
          >
            Close
          </button>
        )}
      </div>
    );
  }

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
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>Book Consultation</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Follow the steps to schedule an In-Person, Audio, or HD Video consultation.
          </p>
        </div>
        {onCancel && currentStep !== 4 && (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
          >
            Close
          </button>
        )}
      </div>

      {/* Visual Progress Stepper */}
      <nav aria-label="Booking Progress" className="border-y border-slate-100 dark:border-slate-800 py-3">
        <ol className="flex items-center justify-between w-full max-w-2xl mx-auto">
          {STEPS.map((s, idx) => {
            const isCompleted = currentStep > s.id;
            const isCurrent = currentStep === s.id;
            return (
              <li key={s.id} className="flex-1 flex items-center">
                <div className="flex flex-col items-center flex-1">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                      isCompleted
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : isCurrent
                        ? 'bg-blue-600 text-white ring-4 ring-blue-100 dark:ring-blue-950/80'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : s.id}
                  </div>
                  <span
                    className={`text-[11px] font-semibold mt-1 text-center whitespace-nowrap ${
                      isCurrent
                        ? 'text-blue-600 dark:text-blue-400 font-bold'
                        : isCompleted
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {s.label}
                  </span>
                </div>
                {idx < STEPS.length - 1 && (
                  <div
                    className={`h-0.5 w-full flex-1 -mt-4 transition-colors ${
                      currentStep > s.id ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Error Alert */}
      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* STEP 1: Department & Doctor */}
      {currentStep === 1 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Clinical Department
              </label>
              <select
                value={departmentId}
                onChange={(e) => {
                  const nextDept = e.target.value;
                  setDepartmentId(nextDept);
                  const firstDoc = doctors.find(
                    (d) => !nextDept || String(d.department_id) === String(nextDept)
                  );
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

            {userRole !== 'patient' && patients.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Patient Profile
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
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Select Specialist Doctor
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-80 overflow-y-auto pr-1">
              {filteredDoctors.map((doc) => {
                const isSelected = String(doc.id) === String(doctorId);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setDoctorId(String(doc.id))}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 ring-2 ring-blue-500/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                          Dr. {doc.full_name}
                        </span>
                        {isSelected && (
                          <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold mt-0.5">
                        {doc.specialty_name || doc.department_name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                        {doc.qualification} · {doc.experience_years}y exp
                      </p>
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      <span>Fee from ${Math.min(Number(doc.fee_in_person ?? doc.consultation_fee ?? 50), Number(doc.fee_audio ?? 999), Number(doc.fee_video ?? 999))}</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Available</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: Date & Available Slots */}
      {currentStep === 2 && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800 flex items-center gap-3">
            <div className="p-2 bg-blue-600 text-white rounded-lg">
              <User className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Dr. {selectedDoctor?.full_name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedDoctor?.specialty_name} · {selectedDoctor?.department_name}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Select Date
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
            <div className="flex items-end pb-1 text-xs text-slate-500 dark:text-slate-400">
              <Info className="w-3.5 h-3.5 inline mr-1 text-blue-500 shrink-0" />
              <span>Times are shown in your local timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Available Time Slots
              </label>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                {slots.filter((s) => !s.is_booked && !s.is_past).length} slots available
              </span>
            </div>

            {loadingSlots ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 animate-pulse">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div key={idx} className="h-10 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                ))}
              </div>
            ) : slots.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 text-center">
                No consultation slots available for Dr. {selectedDoctor?.full_name} on {dateStr}. Please pick another date.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-64 overflow-y-auto pr-1">
                {slots.map((slot) => {
                  const isTaken = slot.is_booked || slot.is_past;
                  const isSelected = selectedSlot?.slot_start === slot.slot_start;
                  const localTime = new Date(slot.slot_start).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <button
                      key={slot.slot_start}
                      type="button"
                      disabled={isTaken}
                      onClick={() => setSelectedSlot(slot)}
                      className={`p-2.5 rounded-xl text-xs font-semibold border transition-all text-left flex flex-col justify-between ${
                        isTaken
                          ? 'bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600 border-slate-200 dark:border-slate-800 line-through cursor-not-allowed'
                          : isSelected
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono tabular-nums text-sm font-bold">{localTime}</span>
                        <Clock className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[10px] font-mono mt-0.5 ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                        {slot.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* STEP 3: Consultation Details, Health Issue (500 char limit), Attachments */}
      {currentStep === 3 && (
        <div className="space-y-5">
          {/* Consultation Type Selector */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Consultation Type &amp; Fee
              </label>
              {selectedDoctor && (
                <span className="text-xs font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                  Consultation Fee: ${currentFee}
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

          {/* Health Issue Textarea (Required, 500-char limit) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <span>Health Issue / Symptoms</span>
                <span className="text-rose-500 font-bold">*</span>
              </label>
              <span
                className={`text-[11px] font-mono tabular-nums ${
                  healthIssue.length >= 480
                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {healthIssue.length} / 500
              </span>
            </div>
            <textarea
              required
              rows={3}
              maxLength={500}
              value={healthIssue}
              onChange={(e) => setHealthIssue(e.target.value)}
              placeholder="Describe your symptoms, health concern, pain level, or medical reason for consultation (required)..."
              className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl text-sm border border-transparent focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Optional Attachments Field (Medical Reports or Images) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Attach Medical Reports or Images (Optional)</span>
              </label>
              <span className="text-[11px] text-slate-400">PDF, JPG, PNG up to 5MB</span>
            </div>

            <label className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 rounded-xl cursor-pointer bg-slate-50/50 dark:bg-slate-800/40 transition-colors">
              <Paperclip className="w-5 h-5 text-slate-400 mb-1" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Click to browse and upload medical records
              </span>
              <span className="text-[10px] text-slate-400 mt-0.5">
                Lab results, previous prescriptions, or condition photos
              </span>
              <input
                type="file"
                multiple
                accept="image/*,application/pdf"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {attachments.length > 0 && (
              <div className="space-y-1.5 mt-2.5">
                {attachments.map((file, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2.5 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                        {file.name}
                      </span>
                      <span className="text-slate-400 font-mono text-[11px] shrink-0">
                        ({Math.round(file.size / 1024)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAttachment(idx)}
                      className="p-1 text-slate-400 hover:text-rose-500 transition-colors"
                      title="Remove file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Teleconsultation Consent */}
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
                I understand remote consultations are intended for non-emergency clinical care, and I agree to share relevant medical health details with the attending physician.
              </span>
            </label>
          )}

          {/* Booking Summary Box */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-xs space-y-1.5">
            <div className="font-bold text-slate-900 dark:text-slate-100">Booking Summary</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600 dark:text-slate-300">
              <div>
                <strong>Doctor:</strong> Dr. {selectedDoctor?.full_name} ({selectedDoctor?.specialty_name})
              </div>
              <div>
                <strong>Time:</strong> {selectedSlot ? formatLocalSlotDisplay(selectedSlot.slot_start) : '--'}
              </div>
              <div>
                <strong>Type:</strong> {consultationType.replace('_', ' ').toUpperCase()} (${currentFee})
              </div>
              <div>
                <strong>Attachments:</strong> {attachments.length} file(s)
              </div>
            </div>
            <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
              Cancellation &amp; reschedule window: at least <strong>{policy.cancelWindowHours}h</strong> before slot start. Slot checkout hold: <strong>{policy.slotHoldMinutes} min</strong>.
            </div>
          </div>

          {activeHold && (
            <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <Lock className="w-4 h-4" />
                  <span>Slot Held ({activeHold.hold?.hold_ref}) — Pending Payment</span>
                </div>
                <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 tabular-nums">
                  {String(Math.floor(holdSecondsLeft / 60)).padStart(2, '0')}:{String(holdSecondsLeft % 60).padStart(2, '0')} remaining
                </span>
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                Complete payment of <strong>${currentFee}</strong> before the countdown ends to convert this reserved slot into a confirmed appointment.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submitting || holdSecondsLeft === 0}
                  onClick={handleConfirmHoldPayment}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Confirming...' : 'Pay & Confirm Consultation'}</span>
                </button>
                <button
                  type="button"
                  disabled={holdingSlot}
                  onClick={handleReleaseHold}
                  className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 rounded-xl text-xs font-semibold"
                >
                  Release Hold
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 4: Confirmation Screen with 'Add to Calendar' (.ics) */}
      {currentStep === 4 && confirmedAppointment && (
        <div className="space-y-6 py-2 text-center">
          <div className="w-14 h-14 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto shadow-xs">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div className="space-y-1">
            <h4 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Consultation Confirmed!
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your appointment request has been scheduled and the physician has been notified.
            </p>
            <div className="font-mono font-bold text-sm text-blue-600 dark:text-blue-400 pt-1">
              Ref: {confirmedAppointment.appointment_ref}
            </div>
          </div>

          {/* Confirmed Details Card */}
          <div className="max-w-md mx-auto p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-left text-xs space-y-2.5">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Attending Physician</span>
              <span className="font-bold text-slate-900 dark:text-slate-100">
                Dr. {confirmedAppointment.doctor_name || selectedDoctor?.full_name}
              </span>
            </div>

            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Department</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {confirmedAppointment.department_name || selectedDoctor?.department_name}
              </span>
            </div>

            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Scheduled Date &amp; Time</span>
              <span className="font-bold text-blue-600 dark:text-blue-400 font-mono">
                {formatLocalSlotDisplay(confirmedAppointment.slot_start)}
              </span>
            </div>

            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Consultation Type</span>
              <span className="capitalize font-semibold text-slate-800 dark:text-slate-200">
                {confirmedAppointment.consultation_type?.replace('_', ' ')} (${confirmedAppointment.fee ?? currentFee})
              </span>
            </div>

            <div>
              <span className="font-semibold text-slate-500 dark:text-slate-400 uppercase text-[10px]">Health Issue</span>
              <p className="text-slate-700 dark:text-slate-200 mt-0.5 line-clamp-2">
                {confirmedAppointment.health_issue}
              </p>
            </div>
          </div>

          {/* Action Buttons: Add to Calendar (.ics), Receipt PDF, and Done */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() =>
                downloadIcsCalendar(
                  confirmedAppointment,
                  confirmedAppointment.doctor_name || selectedDoctor?.full_name
                )
              }
              className="w-full sm:w-auto px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Add to Calendar (.ics)</span>
            </button>

            <button
              type="button"
              onClick={() => downloadAppointmentReceiptPdf(confirmedAppointment)}
              className="w-full sm:w-auto px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
            >
              <FileText className="w-4 h-4" />
              <span>Receipt PDF</span>
            </button>

            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold"
              >
                Done
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stepper Navigation Footer */}
      {currentStep < 4 && (
        <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
          <div>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={handleBack}
                disabled={submitting}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={submitting}
                className="px-4 py-2 text-slate-500 hover:text-slate-700 dark:text-slate-400 text-xs font-semibold"
              >
                Cancel
              </button>
            )}

            {currentStep < 3 ? (
              <button
                type="button"
                onClick={handleNext}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <span>Continue</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                {!activeHold && (
                  <button
                    type="button"
                    onClick={handleHoldAndCheckout}
                    disabled={holdingSlot || submitting || !healthIssue.trim() || (requiresConsent && !consentChecked)}
                    className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{holdingSlot ? 'Holding Slot...' : `Hold (${policy.slotHoldMinutes}m) & Pay`}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSubmitBooking}
                  disabled={submitting || Boolean(activeHold) || !healthIssue.trim() || (requiresConsent && !consentChecked)}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{submitting ? 'Booking Consultation...' : 'Confirm & Schedule'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
