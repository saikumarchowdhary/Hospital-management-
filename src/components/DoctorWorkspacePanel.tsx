import React, { useEffect, useMemo, useState } from 'react';
import {
  Stethoscope,
  Calendar,
  FilePlus2,
  FlaskConical,
  UserCog,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Upload,
  AlertTriangle,
  Edit3,
  Clock,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface DoctorWorkspacePanelProps {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal?: number;
  onOpenScheduleWizard?: () => void;
  onProfileUpdated?: (fullName?: string) => void;
}

type DocTab = 'consultations' | 'schedule' | 'labs' | 'records' | 'profile';

export const DoctorWorkspacePanel: React.FC<DoctorWorkspacePanelProps> = ({
  onNotify,
  refreshSignal = 0,
  onOpenScheduleWizard,
  onProfileUpdated,
}) => {
  const [subTab, setSubTab] = useState<DocTab>('consultations');
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState<any>(null);
  const [labTests, setLabTests] = useState<any[]>([]);
  const [labOrders, setLabOrders] = useState<any[]>([]);
  const [scheduleRange, setScheduleRange] = useState<'today' | 'week' | 'all'>('all');

  // Patient clinical chart preview
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [patientChart, setPatientChart] = useState<any>(null);

  // Consultation form state
  const [consultForm, setConsultForm] = useState({
    appointment_id: '',
    patient_id: '',
    chief_complaint: '',
    examination_notes: '',
    diagnosis_text: '',
    icd_code: '',
    severity: 'Moderate',
    treatment_plan: '',
    follow_up_date: '',
    selected_lab_ids: [] as number[],
    rad_modality: 'X-Ray',
    rad_study: '',
  });
  const [rxRows, setRxRows] = useState<Array<{ medicine_name: string; dosage: string; frequency: string; duration: string; quantity: number; instructions: string }>>([
    { medicine_name: '', dosage: '500mg', frequency: 'Twice daily (BID)', duration: '5 days', quantity: 10, instructions: 'After meals' },
  ]);
  const [savingConsult, setSavingConsult] = useState(false);

  // Edit existing consultation modal
  const [editingConsult, setEditingConsult] = useState<any | null>(null);

  // Lab / Radiology quick order form
  const [quickLabForm, setQuickLabForm] = useState({ patient_id: '', test_id: '', priority: 'Routine' });
  const [quickRadForm, setQuickRadForm] = useState({ patient_id: '', modality: 'X-Ray', study_name: 'Chest PA View', clinical_indication: '' });

  // Clinical document upload
  const [docUpload, setDocUpload] = useState<{ patient_id: string; title: string; category: string; file: File | null }>({
    patient_id: '',
    title: '',
    category: 'Clinical Consultation Note',
    file: null,
  });

  // Doctor profile form
  const [docProfileForm, setDocProfileForm] = useState({
    full_name: '',
    phone: '',
    qualification: '',
    experience_years: '5',
    consultation_fee: '100',
    availability_status: 'Available',
    bio: '',
  });

  const loadDoctorWorkspace = async () => {
    setLoading(true);
    try {
      const [dashRes, testsRes, ordersRes] = await Promise.all([
        apiRequest('/api/doctors/me/dashboard'),
        apiRequest('/api/laboratory/tests').catch(() => ({ tests: [] })),
        apiRequest('/api/laboratory/orders').catch(() => ({ orders: [] })),
      ]);
      setDashboard(dashRes);
      setLabTests(testsRes.tests || []);
      setLabOrders(ordersRes.orders || []);

      if (dashRes?.doctor) {
        setDocProfileForm({
          full_name: dashRes.doctor.full_name || '',
          phone: dashRes.doctor.phone || '',
          qualification: dashRes.doctor.qualification || '',
          experience_years: String(dashRes.doctor.experience_years ?? 5),
          consultation_fee: String(dashRes.doctor.consultation_fee ?? 100),
          availability_status: dashRes.doctor.availability_status || 'Available',
          bio: dashRes.doctor.bio || '',
        });
      }

      const firstPat = dashRes?.patients?.[0];
      if (firstPat) {
        setSelectedPatientId((prev) => prev || String(firstPat.id));
        setConsultForm((prev) => ({ ...prev, patient_id: prev.patient_id || String(firstPat.id) }));
        setQuickLabForm((prev) => ({ ...prev, patient_id: prev.patient_id || String(firstPat.id), test_id: prev.test_id || String(testsRes.tests?.[0]?.id || '') }));
        setQuickRadForm((prev) => ({ ...prev, patient_id: prev.patient_id || String(firstPat.id) }));
        setDocUpload((prev) => ({ ...prev, patient_id: prev.patient_id || String(firstPat.id) }));
      }
    } catch (err: any) {
      onNotify(err.message || 'Could not load Doctor Workspace.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDoctorWorkspace();
  }, [refreshSignal]);

  useEffect(() => {
    const pid = consultForm.patient_id || selectedPatientId;
    if (!pid) return;
    apiRequest(`/api/clinical/records/${pid}`)
      .then((res) => setPatientChart(res))
      .catch(() => setPatientChart(null));
  }, [consultForm.patient_id, selectedPatientId, refreshSignal]);

  const kpis = dashboard?.kpis || {
    todaysAppointments: 0,
    totalPatients: 0,
    pendingConsultations: 0,
    completedConsultations: 0,
    upcomingAppointments: 0,
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const weekAheadIso = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  const filteredAppointments = useMemo(() => {
    const list = dashboard?.appointments || [];
    if (scheduleRange === 'today') {
      return list.filter((a: any) => String(a.appointment_date) === todayIso);
    }
    if (scheduleRange === 'week') {
      return list.filter((a: any) => String(a.appointment_date) >= todayIso && String(a.appointment_date) <= weekAheadIso);
    }
    return list;
  }, [dashboard?.appointments, scheduleRange, todayIso, weekAheadIso]);

  const handleTransitionAppointment = async (aptId: number, status: string) => {
    try {
      await apiRequest(`/api/appointments/${aptId}/status`, { method: 'PATCH', body: { status } });
      onNotify(`Appointment updated to ${status}.`, 'success');
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Could not update appointment.', 'error');
    }
  };

  const handleStartConsultationFromAppointment = (apt: any) => {
    setConsultForm((prev) => ({
      ...prev,
      appointment_id: String(apt.id),
      patient_id: String(apt.patient_id),
      chief_complaint: apt.reason || prev.chief_complaint,
    }));
    setSelectedPatientId(String(apt.patient_id));
    setSubTab('consultations');
  };

  const handleSubmitConsultation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consultForm.patient_id) {
      onNotify('Select a patient before saving consultation.', 'error');
      return;
    }
    setSavingConsult(true);
    try {
      const validRx = rxRows.filter((r) => r.medicine_name.trim() && r.dosage.trim());
      await apiRequest('/api/clinical/consultations', {
        method: 'POST',
        body: {
          appointment_id: consultForm.appointment_id ? Number(consultForm.appointment_id) : null,
          patient_id: Number(consultForm.patient_id),
          chief_complaint: consultForm.chief_complaint.trim(),
          examination_notes: consultForm.examination_notes.trim(),
          diagnosis_text: consultForm.diagnosis_text.trim(),
          icd_code: consultForm.icd_code.trim(),
          severity: consultForm.severity,
          treatment_plan: consultForm.treatment_plan.trim(),
          follow_up_date: consultForm.follow_up_date || null,
          prescription_items: validRx,
          lab_test_ids: consultForm.selected_lab_ids,
          radiology_request: consultForm.rad_study.trim()
            ? { modality: consultForm.rad_modality, study_name: consultForm.rad_study.trim() }
            : null,
        },
      });
      onNotify('Consultation, diagnosis, prescription, and diagnostic orders saved.', 'success');
      setConsultForm((prev) => ({
        ...prev,
        appointment_id: '',
        chief_complaint: '',
        examination_notes: '',
        diagnosis_text: '',
        icd_code: '',
        treatment_plan: '',
        follow_up_date: '',
        selected_lab_ids: [],
        rad_study: '',
      }));
      setRxRows([{ medicine_name: '', dosage: '500mg', frequency: 'Twice daily (BID)', duration: '5 days', quantity: 10, instructions: 'After meals' }]);
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save consultation.', 'error');
    } finally {
      setSavingConsult(false);
    }
  };

  const handleSaveEditedConsultation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingConsult) return;
    try {
      await apiRequest(`/api/clinical/consultations/${editingConsult.id}`, {
        method: 'PATCH',
        body: {
          chief_complaint: editingConsult.chief_complaint,
          examination_notes: editingConsult.examination_notes,
          treatment_plan: editingConsult.treatment_plan,
        },
      });
      onNotify('Consultation notes updated.', 'success');
      setEditingConsult(null);
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Could not update consultation.', 'error');
    }
  };

  const handleOrderQuickLab = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/laboratory/orders', {
        method: 'POST',
        body: {
          patient_id: Number(quickLabForm.patient_id),
          test_id: Number(quickLabForm.test_id),
          priority: quickLabForm.priority,
        },
      });
      onNotify('Laboratory test ordered.', 'success');
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Could not order lab test.', 'error');
    }
  };

  const handleOrderQuickRadiology = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/radiology/orders', {
        method: 'POST',
        body: {
          patient_id: Number(quickRadForm.patient_id),
          modality: quickRadForm.modality,
          study_name: quickRadForm.study_name,
          clinical_indication: quickRadForm.clinical_indication,
        },
      });
      onNotify('Radiology order created.', 'success');
      setQuickRadForm((prev) => ({ ...prev, clinical_indication: '' }));
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Could not create radiology order.', 'error');
    }
  };

  const handleUploadClinicalDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docUpload.file) {
      onNotify('Please choose a PDF or image file to upload.', 'error');
      return;
    }
    try {
      const fd = new FormData();
      fd.append('patient_id', docUpload.patient_id);
      fd.append('title', docUpload.title);
      fd.append('category', docUpload.category);
      fd.append('document', docUpload.file);
      await apiRequest('/api/clinical/documents', { method: 'POST', body: fd });
      onNotify('Clinical document uploaded to patient record.', 'success');
      setDocUpload((prev) => ({ ...prev, title: '', file: null }));
      if (docUpload.patient_id) {
        apiRequest(`/api/clinical/records/${docUpload.patient_id}`).then(setPatientChart).catch(() => {});
      }
    } catch (err: any) {
      onNotify(err.message || 'Upload failed.', 'error');
    }
  };

  const handleSaveDoctorProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/doctors/me/profile', {
        method: 'PUT',
        body: {
          full_name: docProfileForm.full_name,
          phone: docProfileForm.phone,
          qualification: docProfileForm.qualification,
          experience_years: Number(docProfileForm.experience_years),
          consultation_fee: Number(docProfileForm.consultation_fee),
          availability_status: docProfileForm.availability_status,
          bio: docProfileForm.bio,
        },
      });
      onNotify('Doctor profile & availability updated.', 'success');
      if (onProfileUpdated) onProfileUpdated(docProfileForm.full_name);
      loadDoctorWorkspace();
    } catch (err: any) {
      onNotify(err.message || 'Could not update doctor profile.', 'error');
    }
  };

  const tabs: Array<{ id: DocTab; label: string; icon: any }> = [
    { id: 'consultations', label: 'Start Consultation & Rx', icon: Stethoscope },
    { id: 'schedule', label: 'Schedule & Requests', icon: Calendar },
    { id: 'labs', label: 'Lab & Radiology Orders', icon: FlaskConical },
    { id: 'records', label: 'Patient EHR & Uploads', icon: FilePlus2 },
    { id: 'profile', label: 'Doctor Profile & Hours', icon: UserCog },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Doctor Clinical Workspace</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {dashboard?.doctor
              ? `${dashboard.doctor.full_name} · ${dashboard.doctor.specialization} (${dashboard.doctor.department_name})`
              : 'Consultations, prescriptions, laboratory management, clinical uploads & schedule.'}
          </p>
        </div>
        {onOpenScheduleWizard && (
          <button
            type="button"
            onClick={onOpenScheduleWizard}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Clock className="w-4 h-4" />
            <span>Configure Weekly Slots</span>
          </button>
        )}
      </div>

      {/* Doctor KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: "Today's Appointments", value: kpis.todaysAppointments },
          { label: 'Total Patients', value: kpis.totalPatients },
          { label: 'Pending Consultations', value: kpis.pendingConsultations },
          { label: 'Completed Consultations', value: kpis.completedConsultations },
          { label: 'Upcoming Appointments', value: kpis.upcomingAppointments },
        ].map((item) => (
          <div key={item.label} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">{item.label}</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {loading ? '—' : item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex items-center gap-2 overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONSULTATION & MULTI-MEDICINE RX */}
      {subTab === 'consultations' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleSubmitConsultation} className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Clinical Consultation &amp; Prescription</h3>
              {consultForm.appointment_id && (
                <span className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 rounded-lg font-mono font-semibold">
                  Linked Apt #{consultForm.appointment_id}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Patient *</label>
                <select
                  required
                  value={consultForm.patient_id}
                  onChange={(e) => {
                    setConsultForm({ ...consultForm, patient_id: e.target.value });
                    setSelectedPatientId(e.target.value);
                  }}
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                >
                  <option value="">Select patient...</option>
                  {(dashboard?.patients || []).map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.patient_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Linked Appointment (Optional)</label>
                <select
                  value={consultForm.appointment_id}
                  onChange={(e) => setConsultForm({ ...consultForm, appointment_id: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                >
                  <option value="">Walk-in / Direct Consultation</option>
                  {(dashboard?.appointments || [])
                    .filter((a: any) => !['Completed', 'Cancelled'].includes(a.status))
                    .map((a: any) => (
                      <option key={a.id} value={a.id}>
                        {a.appointment_ref} · {a.patient_name} ({a.appointment_date})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {patientChart?.allergies?.length > 0 && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl flex items-start gap-2 text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Recorded Allergies: </span>
                  {patientChart.allergies.map((al: any) => `${al.allergen} (${al.reaction || al.severity || 'Allergic'})`).join(', ')}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Symptoms / Chief Complaint *</label>
                <input
                  required
                  value={consultForm.chief_complaint}
                  onChange={(e) => setConsultForm({ ...consultForm, chief_complaint: e.target.value })}
                  placeholder="e.g. Persistent chest discomfort & dyspnea"
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Diagnosis *</label>
                <input
                  required
                  value={consultForm.diagnosis_text}
                  onChange={(e) => setConsultForm({ ...consultForm, diagnosis_text: e.target.value })}
                  placeholder="e.g. Acute bronchitis"
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">ICD-10 Code</label>
                <input
                  value={consultForm.icd_code}
                  onChange={(e) => setConsultForm({ ...consultForm, icd_code: e.target.value })}
                  placeholder="e.g. J20.9"
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Severity &amp; Follow-up</label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={consultForm.severity}
                    onChange={(e) => setConsultForm({ ...consultForm, severity: e.target.value })}
                    className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                  >
                    <option value="Mild">Mild</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Severe">Severe</option>
                    <option value="Critical">Critical</option>
                  </select>
                  <input
                    type="date"
                    value={consultForm.follow_up_date}
                    onChange={(e) => setConsultForm({ ...consultForm, follow_up_date: e.target.value })}
                    className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Clinical Examination Notes</label>
              <textarea
                rows={2}
                value={consultForm.examination_notes}
                onChange={(e) => setConsultForm({ ...consultForm, examination_notes: e.target.value })}
                placeholder="Objective findings, auscultation, vitals summary..."
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Treatment Plan &amp; Patient Instructions</label>
              <textarea
                rows={2}
                value={consultForm.treatment_plan}
                onChange={(e) => setConsultForm({ ...consultForm, treatment_plan: e.target.value })}
                placeholder="Hydration, rest, medication adherence, red-flag precautions..."
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
              />
            </div>

            {/* Prescription Builder */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/70 dark:border-slate-700 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-slate-100">Prescription Medicines</span>
                <button
                  type="button"
                  onClick={() =>
                    setRxRows((prev) => [
                      ...prev,
                      { medicine_name: '', dosage: '500mg', frequency: 'Once daily (OD)', duration: '5 days', quantity: 5, instructions: '' },
                    ])
                  }
                  className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-semibold text-blue-600 dark:text-blue-400 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Medicine
                </button>
              </div>
              {rxRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-center">
                  <input
                    placeholder="Medicine name"
                    value={row.medicine_name}
                    onChange={(e) => setRxRows((prev) => prev.map((r, i) => (i === idx ? { ...r, medicine_name: e.target.value } : r)))}
                    className="sm:col-span-2 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    placeholder="Dosage"
                    value={row.dosage}
                    onChange={(e) => setRxRows((prev) => prev.map((r, i) => (i === idx ? { ...r, dosage: e.target.value } : r)))}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    placeholder="Frequency"
                    value={row.frequency}
                    onChange={(e) => setRxRows((prev) => prev.map((r, i) => (i === idx ? { ...r, frequency: e.target.value } : r)))}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    placeholder="Duration"
                    value={row.duration}
                    onChange={(e) => setRxRows((prev) => prev.map((r, i) => (i === idx ? { ...r, duration: e.target.value } : r)))}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      placeholder="Instructions"
                      value={row.instructions}
                      onChange={(e) => setRxRows((prev) => prev.map((r, i) => (i === idx ? { ...r, instructions: e.target.value } : r)))}
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    {rxRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRxRows((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Lab Orders & Optional Radiology */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Request Laboratory Tests</label>
                <div className="max-h-28 overflow-y-auto p-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1">
                  {labTests.map((t) => {
                    const checked = consultForm.selected_lab_ids.includes(t.id);
                    return (
                      <label key={t.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setConsultForm((prev) => ({
                              ...prev,
                              selected_lab_ids: checked
                                ? prev.selected_lab_ids.filter((id) => id !== t.id)
                                : [...prev.selected_lab_ids, t.id],
                            }))
                          }
                        />
                        <span>{t.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-2">
                <label className="block font-semibold text-slate-600 dark:text-slate-300">Optional Radiology Study</label>
                <select
                  value={consultForm.rad_modality}
                  onChange={(e) => setConsultForm({ ...consultForm, rad_modality: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  <option value="X-Ray">X-Ray</option>
                  <option value="CT">CT</option>
                  <option value="MRI">MRI</option>
                  <option value="Ultrasound">Ultrasound</option>
                </select>
                <input
                  value={consultForm.rad_study}
                  onChange={(e) => setConsultForm({ ...consultForm, rad_study: e.target.value })}
                  placeholder="Study name (leave blank if none)"
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
                />
              </div>
            </div>

            <button
              disabled={savingConsult}
              type="submit"
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold text-sm disabled:opacity-50"
            >
              {savingConsult ? 'Saving Consultation...' : 'Save Consultation & Publish Orders'}
            </button>
          </form>

          {/* Right column: Recent consultations & patient history */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Recent Consultations</h3>
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
              {(dashboard?.consultations || []).length === 0 ? (
                <p className="text-xs text-slate-400">No consultations recorded yet.</p>
              ) : (
                (dashboard.consultations || []).map((c: any) => (
                  <div key={c.id} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-slate-100">{c.patient_name}</span>
                      <button
                        type="button"
                        onClick={() => setEditingConsult({ ...c })}
                        className="px-2 py-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                    </div>
                    <div className="text-slate-700 dark:text-slate-200 font-medium">{c.chief_complaint}</div>
                    <div className="text-slate-500 dark:text-slate-400">{c.treatment_plan || 'No plan notes'}</div>
                    <div className="text-[11px] font-mono text-slate-400">{String(c.created_at || '').slice(0, 16)}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SCHEDULE & APPOINTMENT REQUESTS */}
      {subTab === 'schedule' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Appointment Queue &amp; Weekly Schedule</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Accept, reject, launch consultations, or mark appointments completed.</p>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              {[
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'Next 7 Days' },
                { id: 'all', label: 'All Schedule' },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setScheduleRange(r.id as any)}
                  className={`px-3 py-1.5 rounded-xl font-semibold ${
                    scheduleRange === r.id ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  <th className="p-3">Ref / Token</th>
                  <th className="p-3">Patient</th>
                  <th className="p-3">Date &amp; Time</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredAppointments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      No appointments in this range.
                    </td>
                  </tr>
                ) : (
                  filteredAppointments.map((apt: any) => (
                    <tr key={apt.id}>
                      <td className="p-3 font-mono font-semibold text-blue-600 dark:text-blue-400">
                        <div>{apt.appointment_ref}</div>
                        {apt.token_number && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px]">
                            {apt.token_number}
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{apt.patient_name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{apt.patient_code}</div>
                      </td>
                      <td className="p-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {apt.appointment_date} {apt.appointment_time}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300">{apt.reason || 'Consultation'}</td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">{apt.status}</span>
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {apt.status === 'Booked' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleTransitionAppointment(apt.id, 'Confirmed')}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Accept
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTransitionAppointment(apt.id, 'Cancelled')}
                                className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                              >
                                <XCircle className="w-3 h-3" /> Reject
                              </button>
                            </>
                          )}
                          {!['Completed', 'Cancelled'].includes(apt.status) && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStartConsultationFromAppointment(apt)}
                                className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold"
                              >
                                Start Consult
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTransitionAppointment(apt.id, 'Completed')}
                                className="px-2.5 py-1 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-semibold"
                              >
                                Mark Completed
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: LABORATORY & RADIOLOGY ORDERS */}
      {subTab === 'labs' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleOrderQuickLab} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Request Laboratory Test</h3>
              <select
                required
                value={quickLabForm.patient_id}
                onChange={(e) => setQuickLabForm({ ...quickLabForm, patient_id: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                <option value="">Select patient...</option>
                {(dashboard?.patients || []).map((p: any) => (
                  <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>
                ))}
              </select>
              <select
                required
                value={quickLabForm.test_id}
                onChange={(e) => setQuickLabForm({ ...quickLabForm, test_id: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                {labTests.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} (${t.price})</option>
                ))}
              </select>
              <select
                value={quickLabForm.priority}
                onChange={(e) => setQuickLabForm({ ...quickLabForm, priority: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                <option value="Routine">Routine Priority</option>
                <option value="Urgent">Urgent / STAT</option>
              </select>
              <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
                Submit Lab Request
              </button>
            </form>

            <form onSubmit={handleOrderQuickRadiology} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Request Radiology Study</h3>
              <select
                required
                value={quickRadForm.patient_id}
                onChange={(e) => setQuickRadForm({ ...quickRadForm, patient_id: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                <option value="">Select patient...</option>
                {(dashboard?.patients || []).map((p: any) => (
                  <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={quickRadForm.modality}
                  onChange={(e) => setQuickRadForm({ ...quickRadForm, modality: e.target.value })}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  <option value="X-Ray">X-Ray</option>
                  <option value="CT">CT</option>
                  <option value="MRI">MRI</option>
                  <option value="Ultrasound">Ultrasound</option>
                </select>
                <input
                  required
                  value={quickRadForm.study_name}
                  onChange={(e) => setQuickRadForm({ ...quickRadForm, study_name: e.target.value })}
                  placeholder="Study name"
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
                />
              </div>
              <input
                value={quickRadForm.clinical_indication}
                onChange={(e) => setQuickRadForm({ ...quickRadForm, clinical_indication: e.target.value })}
                placeholder="Clinical indication"
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
              <button type="submit" className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold">
                Submit Radiology Request
              </button>
            </form>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Laboratory Orders &amp; Released Results</h3>
            <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
              {labOrders.map((lo) => (
                <div key={lo.id} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {lo.order_ref} · {lo.test_name}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {lo.patient_name} ({lo.patient_code}) {lo.result_value ? `· Result: ${lo.result_value} (${lo.abnormal_flag || 'Normal'})` : ''}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
                    {lo.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PATIENT EHR & CLINICAL DOCUMENT UPLOADS */}
      {subTab === 'records' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleUploadClinicalDoc} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Upload className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Upload Clinical Document</h3>
            </div>
            <select
              required
              value={docUpload.patient_id}
              onChange={(e) => {
                setDocUpload({ ...docUpload, patient_id: e.target.value });
                setSelectedPatientId(e.target.value);
              }}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            >
              <option value="">Select patient...</option>
              {(dashboard?.patients || []).map((p: any) => (
                <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>
              ))}
            </select>
            <input
              required
              value={docUpload.title}
              onChange={(e) => setDocUpload({ ...docUpload, title: e.target.value })}
              placeholder="Document title (e.g. ECG Tracing / Referral Letter)"
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <select
              value={docUpload.category}
              onChange={(e) => setDocUpload({ ...docUpload, category: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            >
              <option value="Clinical Consultation Note">Clinical Consultation Note</option>
              <option value="Diagnostic Imaging">Diagnostic Imaging</option>
              <option value="Surgical Report">Surgical Report</option>
              <option value="Discharge Instructions">Discharge Instructions</option>
            </select>
            <input
              required
              type="file"
              accept=".pdf,image/png,image/jpeg,text/plain"
              onChange={(e) => setDocUpload({ ...docUpload, file: e.target.files?.[0] || null })}
              className="w-full text-xs"
            />
            <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
              Upload to Patient Record
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Patient EHR History Summary</h3>
            {!patientChart ? (
              <p className="text-slate-400">Select a patient to view medical history, prescriptions, and documents.</p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto">
                <div>
                  <span className="font-bold text-slate-700 dark:text-slate-200">Medical History ({patientChart.medicalHistory?.length || 0}):</span>
                  {(patientChart.medicalHistory || []).map((mh: any) => (
                    <div key={mh.id} className="text-slate-600 dark:text-slate-300">• {mh.condition_name} ({mh.status || 'Active'})</div>
                  ))}
                </div>
                <div>
                  <span className="font-bold text-slate-700 dark:text-slate-200">Previous Prescriptions ({patientChart.prescriptions?.length || 0}):</span>
                  {(patientChart.prescriptions || []).slice(0, 4).map((rx: any) => (
                    <div key={rx.id} className="text-slate-600 dark:text-slate-300 font-mono">
                      • {rx.prescription_ref} ({rx.status}) — {(rx.items || []).map((i: any) => i.medicine_name).join(', ')}
                    </div>
                  ))}
                </div>
                <div>
                  <span className="font-bold text-slate-700 dark:text-slate-200">Uploaded Documents ({patientChart.documents?.length || 0}):</span>
                  {(patientChart.documents || []).map((d: any) => (
                    <div key={d.id} className="text-slate-600 dark:text-slate-300">• {d.title} ({d.category})</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: DOCTOR PROFILE */}
      {subTab === 'profile' && (
        <form onSubmit={handleSaveDoctorProfile} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4 max-w-2xl text-xs">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Physician Credentials &amp; Availability</h3>
            <p className="text-slate-500 dark:text-slate-400">
              Specialization: <strong>{dashboard?.doctor?.specialization || 'Specialist'}</strong> · Department: <strong>{dashboard?.doctor?.department_name || 'Clinical'}</strong>
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Full Name</label>
              <input
                required
                value={docProfileForm.full_name}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, full_name: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Phone</label>
              <input
                value={docProfileForm.phone}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, phone: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Qualification</label>
              <input
                required
                value={docProfileForm.qualification}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, qualification: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Availability Status</label>
              <select
                value={docProfileForm.availability_status}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, availability_status: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                <option value="Available">Available</option>
                <option value="In Surgery">In Surgery</option>
                <option value="On Leave">On Leave</option>
                <option value="Offline">Offline</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Experience (Years)</label>
              <input
                type="number"
                min={0}
                value={docProfileForm.experience_years}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, experience_years: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Consultation Fee ($)</label>
              <input
                type="number"
                min={0}
                value={docProfileForm.consultation_fee}
                onChange={(e) => setDocProfileForm({ ...docProfileForm, consultation_fee: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Clinical Bio</label>
            <textarea
              rows={3}
              value={docProfileForm.bio}
              onChange={(e) => setDocProfileForm({ ...docProfileForm, bio: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
          </div>
          <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
            Save Doctor Profile
          </button>
        </form>
      )}

      {/* Edit Consultation Modal */}
      {editingConsult && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveEditedConsultation} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Update Consultation Record</h3>
            <input
              required
              value={editingConsult.chief_complaint || ''}
              onChange={(e) => setEditingConsult({ ...editingConsult, chief_complaint: e.target.value })}
              placeholder="Chief complaint"
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <textarea
              rows={2}
              value={editingConsult.examination_notes || ''}
              onChange={(e) => setEditingConsult({ ...editingConsult, examination_notes: e.target.value })}
              placeholder="Examination notes"
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <textarea
              rows={2}
              value={editingConsult.treatment_plan || ''}
              onChange={(e) => setEditingConsult({ ...editingConsult, treatment_plan: e.target.value })}
              placeholder="Treatment plan"
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingConsult(null)} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-xl font-semibold">Save Changes</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
