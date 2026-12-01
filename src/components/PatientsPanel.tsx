import React, { useEffect, useMemo, useState } from 'react';
import { Users, Plus, X, Eye, HeartPulse, FileText, AlertCircle, Download, Printer, ArrowUpRight, ArrowDownRight, Minus, Trash2, Upload, ShieldAlert, Activity, FolderOpen } from 'lucide-react';
import { apiRequest, getAccessToken } from '../lib/api';
import { downloadDischargeSummaryPdf, downloadLabReportPdf, downloadPatientRegistryPdf, downloadRadiologyReportPdf } from '../lib/pdfGenerators';
import { VitalsTrendChart } from './VitalsTrendChart';

type BaselineMode = 'earliest' | 'previous' | 'average';

function parseBp(bp: string | null | undefined): { systolic: number | null; diastolic: number | null } {
  if (!bp) return { systolic: null, diastolic: null };
  const parts = String(bp).split('/').map((s) => Number(s.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return { systolic: parts[0], diastolic: parts[1] };
  }
  return { systolic: null, diastolic: null };
}

function formatVitalDate(ts: string | null | undefined): string {
  if (!ts) return '—';
  const normalized = String(ts).includes('T') ? String(ts) : String(ts).replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSignedDelta(delta: number | null, unit: string, decimals = 0): string {
  if (delta === null || !Number.isFinite(delta)) return '—';
  const rounded = Number(delta.toFixed(decimals));
  if (rounded === 0) return `0 ${unit}`.trim();
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${decimals > 0 ? rounded.toFixed(decimals) : rounded} ${unit}`.trim();
}

interface Props {
  searchQuery: string;
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
}

export const PatientsPanel: React.FC<Props> = ({ searchQuery, userRole, onNotify, refreshSignal }) => {
  const [patients, setPatients] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [showRegister, setShowRegister] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<any>(null);
  const [patientDetail, setPatientDetail] = useState<any>(null);
  const [myVitals, setMyVitals] = useState<any[]>([]);
  const [showRecordVitals, setShowRecordVitals] = useState(false);
  const [baselineMode, setBaselineMode] = useState<BaselineMode>('earliest');
  const [vitalsEncounterFilter, setVitalsEncounterFilter] = useState<'All' | 'OPD' | 'IPD' | 'ER'>('All');
  const [vitalsForm, setVitalsForm] = useState({
    blood_pressure: '120/78',
    pulse: '74',
    temperature: '36.8',
    respiratory_rate: '16',
    oxygen_saturation: '99',
  });
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    dob: '1992-05-14',
    gender: 'Female',
    blood_group: 'O+',
    address: '',
  });

  const [healthRecords, setHealthRecords] = useState<any>(null);
  const [walletTab, setWalletTab] = useState<'reports' | 'visits' | 'history' | 'documents'>('reports');
  const [allergyForm, setAllergyForm] = useState({ allergen: '', reaction: '', severity: 'Moderate' });
  const [chronicForm, setChronicForm] = useState({ condition_name: '', diagnosed_date: '', status: 'Active', notes: '' });
  const [familyForm, setFamilyForm] = useState({ relation: 'Parent', condition_name: '', age_at_diagnosis: '', notes: '' });
  const [docForm, setDocForm] = useState({ title: '', category: 'External Medical Report' });
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const loadHealthRecords = async (pid: number) => {
    try {
      const rec = await apiRequest(`/api/clinical/records/${pid}`);
      setHealthRecords(rec);
    } catch {
      setHealthRecords(null);
    }
  };

  const loadPatients = async () => {
    setLoading(true);
    try {
      if (userRole === 'patient') {
        const res = await apiRequest('/api/patients/me/dashboard');
        setPatients(res.profile ? [res.profile] : []);
        setMyVitals(Array.isArray(res.vitals) ? res.vitals : []);
        if (res.profile?.id) {
          await loadHealthRecords(res.profile.id);
        }
      } else {
        const res = await apiRequest('/api/patients');
        setPatients(res.patients || []);
        setMyVitals([]);
        setHealthRecords(null);
      }
    } catch (e: any) {
      onNotify(e.message || 'Unable to load patients', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPatients();
  }, [userRole, refreshSignal]);

  const activePatientId = patients[0]?.id;
  const activePatientName = patients[0]?.full_name || 'Patient';

  const handleAuditAction = async (action: string, entityType: string, entityId: number) => {
    if (!activePatientId) return;
    apiRequest(`/api/clinical/records/${activePatientId}/audit`, {
      method: 'POST',
      body: { action, entity_type: entityType, entity_id: entityId },
    }).catch(() => {});
  };

  const handleAddAllergy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatientId || !allergyForm.allergen.trim()) return;
    try {
      await apiRequest('/api/clinical/allergies', {
        method: 'POST',
        body: { ...allergyForm, patient_id: activePatientId },
      });
      setAllergyForm({ allergen: '', reaction: '', severity: 'Moderate' });
      onNotify('Allergy added to health profile.', 'success');
      await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not add allergy.', 'error');
    }
  };

  const handleDeleteAllergy = async (id: number) => {
    try {
      await apiRequest(`/api/clinical/allergies/${id}`, { method: 'DELETE' });
      onNotify('Allergy removed.', 'success');
      if (activePatientId) await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not delete allergy.', 'error');
    }
  };

  const handleAddChronic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatientId || !chronicForm.condition_name.trim()) return;
    try {
      await apiRequest('/api/clinical/chronic-conditions', {
        method: 'POST',
        body: { ...chronicForm, patient_id: activePatientId },
      });
      setChronicForm({ condition_name: '', diagnosed_date: '', status: 'Active', notes: '' });
      onNotify('Chronic condition recorded.', 'success');
      await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not add chronic condition.', 'error');
    }
  };

  const handleDeleteChronic = async (id: number) => {
    try {
      await apiRequest(`/api/clinical/chronic-conditions/${id}`, { method: 'DELETE' });
      if (activePatientId) await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not delete condition.', 'error');
    }
  };

  const handleAddFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatientId || !familyForm.condition_name.trim()) return;
    try {
      await apiRequest('/api/clinical/family-history', {
        method: 'POST',
        body: { ...familyForm, patient_id: activePatientId },
      });
      setFamilyForm({ relation: 'Parent', condition_name: '', age_at_diagnosis: '', notes: '' });
      onNotify('Family medical history updated.', 'success');
      await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not add family history.', 'error');
    }
  };

  const handleDeleteFamily = async (id: number) => {
    try {
      await apiRequest(`/api/clinical/family-history/${id}`, { method: 'DELETE' });
      if (activePatientId) await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Could not remove family history entry.', 'error');
    }
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile || !docForm.title.trim()) {
      onNotify('Please provide document title and select a file.', 'error');
      return;
    }
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append('title', docForm.title.trim());
      fd.append('category', docForm.category);
      fd.append('document', docFile);
      await apiRequest('/api/patients/me/documents', { method: 'POST', body: fd });
      setDocForm({ title: '', category: 'External Medical Report' });
      setDocFile(null);
      onNotify('Health document uploaded to your wallet.', 'success');
      if (activePatientId) await loadHealthRecords(activePatientId);
    } catch (err: any) {
      onNotify(err.message || 'Failed uploading document.', 'error');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDownloadAttachment = async (docItem: any) => {
    if (!docItem?.attachment_id) return;
    try {
      const token = getAccessToken();
      const res = await fetch(`/api/admin/attachments/${docItem.attachment_id}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Unable to download file.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = docItem.original_name || `${docItem.title || 'document'}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      handleAuditAction('patient_document.downloaded', 'document', docItem.id);
    } catch (err: any) {
      onNotify(err.message || 'Could not download attachment.', 'error');
    }
  };

  // Real-time local client-side filter as user types without API round-trip
  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) =>
      [p.full_name, p.patient_code, p.email, p.phone, p.blood_group, p.gender]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [patients, searchQuery]);

  const handleViewDetail = async (p: any) => {
    setSelectedPatient(p);
    setShowRecordVitals(false);
    setBaselineMode('earliest');
    setVitalsEncounterFilter('All');
    try {
      const detail = await apiRequest(`/api/patients/${p.id}`);
      setPatientDetail(detail);
    } catch (e: any) {
      setPatientDetail({ error: e.message });
    }
  };

  const allVitals: any[] = useMemo(
    () => (Array.isArray(patientDetail?.clinical?.vitals) ? patientDetail.clinical.vitals : []),
    [patientDetail]
  );

  const filteredVitals: any[] = useMemo(() => {
    if (vitalsEncounterFilter === 'All') return allVitals;
    return allVitals.filter((v) => String(v.encounter_type || '').toUpperCase() === vitalsEncounterFilter);
  }, [allVitals, vitalsEncounterFilter]);

  const baselineComparison = useMemo(() => {
    if (allVitals.length === 0) return null;
    const latest = allVitals[0];
    const earliest = allVitals[allVitals.length - 1];
    const previous = allVitals[1] || latest;
    const historicalPool = allVitals.length > 1 ? allVitals.slice(1) : allVitals;

    const avgNum = (getter: (v: any) => number | null, decimals = 1): number | null => {
      const vals = historicalPool.map(getter).filter((n): n is number => n !== null && Number.isFinite(n));
      if (!vals.length) return null;
      const mean = vals.reduce((sum, n) => sum + n, 0) / vals.length;
      return Number(mean.toFixed(decimals));
    };

    let baselineValues: {
      label: string;
      subtitle: string;
      baselineVitalId: number | null;
      systolic: number | null;
      diastolic: number | null;
      bpDisplay: string;
      pulse: number | null;
      temperature: number | null;
      respiratory_rate: number | null;
      oxygen_saturation: number | null;
    };

    if (baselineMode === 'average') {
      const avgSys = avgNum((v) => parseBp(v.blood_pressure).systolic, 0);
      const avgDia = avgNum((v) => parseBp(v.blood_pressure).diastolic, 0);
      baselineValues = {
        label: 'Historical Average (Excl. Current)',
        subtitle: `Mean across ${historicalPool.length} prior reading${historicalPool.length === 1 ? '' : 's'}`,
        baselineVitalId: null,
        systolic: avgSys,
        diastolic: avgDia,
        bpDisplay: avgSys !== null && avgDia !== null ? `${avgSys}/${avgDia}` : '—',
        pulse: avgNum((v) => (Number.isFinite(Number(v.pulse)) ? Number(v.pulse) : null), 0),
        temperature: avgNum((v) => (Number.isFinite(Number(v.temperature)) ? Number(v.temperature) : null), 1),
        respiratory_rate: avgNum((v) => (Number.isFinite(Number(v.respiratory_rate)) ? Number(v.respiratory_rate) : null), 0),
        oxygen_saturation: avgNum((v) => (Number.isFinite(Number(v.oxygen_saturation)) ? Number(v.oxygen_saturation) : null), 0),
      };
    } else {
      const ref = baselineMode === 'previous' ? previous : earliest;
      const bp = parseBp(ref.blood_pressure);
      baselineValues = {
        label: baselineMode === 'previous' ? 'Previous Reading' : 'Earliest Recorded Baseline',
        subtitle: `${formatVitalDate(ref.created_at)} · ${ref.encounter_type || 'OPD'}`,
        baselineVitalId: ref.id ?? null,
        systolic: bp.systolic,
        diastolic: bp.diastolic,
        bpDisplay: ref.blood_pressure || '—',
        pulse: Number.isFinite(Number(ref.pulse)) ? Number(ref.pulse) : null,
        temperature: Number.isFinite(Number(ref.temperature)) ? Number(ref.temperature) : null,
        respiratory_rate: Number.isFinite(Number(ref.respiratory_rate)) ? Number(ref.respiratory_rate) : null,
        oxygen_saturation: Number.isFinite(Number(ref.oxygen_saturation)) ? Number(ref.oxygen_saturation) : null,
      };
    }

    const latestBp = parseBp(latest.blood_pressure);
    const latestPulse = Number.isFinite(Number(latest.pulse)) ? Number(latest.pulse) : null;
    const latestTemp = Number.isFinite(Number(latest.temperature)) ? Number(latest.temperature) : null;
    const latestResp = Number.isFinite(Number(latest.respiratory_rate)) ? Number(latest.respiratory_rate) : null;
    const latestSpo2 = Number.isFinite(Number(latest.oxygen_saturation)) ? Number(latest.oxygen_saturation) : null;

    const sysDelta =
      latestBp.systolic !== null && baselineValues.systolic !== null
        ? latestBp.systolic - baselineValues.systolic
        : null;
    const diaDelta =
      latestBp.diastolic !== null && baselineValues.diastolic !== null
        ? latestBp.diastolic - baselineValues.diastolic
        : null;

    return {
      latest,
      latestTimestamp: formatVitalDate(latest.created_at),
      baseline: baselineValues,
      metrics: [
        {
          key: 'bp',
          label: 'Blood Pressure',
          current: latest.blood_pressure || '—',
          unit: 'mmHg',
          baseline: baselineValues.bpDisplay,
          deltaText:
            sysDelta !== null && diaDelta !== null
              ? `${sysDelta > 0 ? '+' : ''}${sysDelta} / ${diaDelta > 0 ? '+' : ''}${diaDelta} mmHg`
              : '—',
          deltaNum: sysDelta,
        },
        {
          key: 'pulse',
          label: 'Pulse Rate',
          current: latestPulse !== null ? `${latestPulse}` : '—',
          unit: 'bpm',
          baseline: baselineValues.pulse !== null ? `${baselineValues.pulse}` : '—',
          deltaText: formatSignedDelta(
            latestPulse !== null && baselineValues.pulse !== null ? latestPulse - baselineValues.pulse : null,
            'bpm',
            0
          ),
          deltaNum: latestPulse !== null && baselineValues.pulse !== null ? latestPulse - baselineValues.pulse : null,
        },
        {
          key: 'temp',
          label: 'Temperature',
          current: latestTemp !== null ? latestTemp.toFixed(1) : '—',
          unit: '°C',
          baseline: baselineValues.temperature !== null ? baselineValues.temperature.toFixed(1) : '—',
          deltaText: formatSignedDelta(
            latestTemp !== null && baselineValues.temperature !== null ? latestTemp - baselineValues.temperature : null,
            '°C',
            1
          ),
          deltaNum:
            latestTemp !== null && baselineValues.temperature !== null
              ? Number((latestTemp - baselineValues.temperature).toFixed(1))
              : null,
        },
        {
          key: 'resp',
          label: 'Respiratory Rate',
          current: latestResp !== null ? `${latestResp}` : '—',
          unit: '/min',
          baseline: baselineValues.respiratory_rate !== null ? `${baselineValues.respiratory_rate}` : '—',
          deltaText: formatSignedDelta(
            latestResp !== null && baselineValues.respiratory_rate !== null
              ? latestResp - baselineValues.respiratory_rate
              : null,
            '/min',
            0
          ),
          deltaNum:
            latestResp !== null && baselineValues.respiratory_rate !== null
              ? latestResp - baselineValues.respiratory_rate
              : null,
        },
        {
          key: 'spo2',
          label: 'SpO2 Saturation',
          current: latestSpo2 !== null ? `${latestSpo2}` : '—',
          unit: '%',
          baseline: baselineValues.oxygen_saturation !== null ? `${baselineValues.oxygen_saturation}` : '—',
          deltaText: formatSignedDelta(
            latestSpo2 !== null && baselineValues.oxygen_saturation !== null
              ? latestSpo2 - baselineValues.oxygen_saturation
              : null,
            '%',
            0
          ),
          deltaNum:
            latestSpo2 !== null && baselineValues.oxygen_saturation !== null
              ? latestSpo2 - baselineValues.oxygen_saturation
              : null,
        },
      ],
    };
  }, [allVitals, baselineMode]);

  const handleRecordVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    try {
      await apiRequest('/api/nursing/vitals', {
        method: 'POST',
        body: {
          patient_id: selectedPatient.id,
          encounter_type: 'OPD',
          blood_pressure: vitalsForm.blood_pressure.trim(),
          pulse: Number(vitalsForm.pulse),
          temperature: Number(vitalsForm.temperature),
          respiratory_rate: Number(vitalsForm.respiratory_rate),
          oxygen_saturation: Number(vitalsForm.oxygen_saturation),
        },
      });
      onNotify(`Vitals logged for ${selectedPatient.full_name}.`, 'success');
      setShowRecordVitals(false);
      const detail = await apiRequest(`/api/patients/${selectedPatient.id}`);
      setPatientDetail(detail);
    } catch (err: any) {
      onNotify(err.message || 'Failed to record vitals', 'error');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/patients', { method: 'POST', body: form });
      onNotify(`Patient ${form.full_name} registered successfully.`, 'success');
      setShowRegister(false);
      setForm({ full_name: '', email: '', phone: '', dob: '1992-05-14', gender: 'Female', blood_group: 'O+', address: '' });
      loadPatients();
    } catch (err: any) {
      onNotify(err.message || 'Failed to register patient', 'error');
    }
  };

  const triggerPatientRecordPrint = () => {
    document.body.classList.add('patient-record-print-mode');
    const cleanup = () => {
      document.body.classList.remove('patient-record-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      setTimeout(cleanup, 600);
    }
  };

  return (
    <div className="print-patient-record space-y-6 relative pb-16">
      <div className="print-hide-when-isolated space-y-6">
        <div className="print-only print-doc-header">
          <div>
            <div className="text-lg font-bold tracking-tight text-slate-900">CareLine HMS · Electronic Health Records</div>
            <div className="text-xs text-slate-600">100 Medical Center Pkwy, Metro City · Tel: +1-555-0100</div>
          </div>
          <div className="text-right text-xs text-slate-600">
            <div className="font-bold uppercase tracking-wider text-slate-900">Patient Directory Report</div>
            <div>Printed: {new Date().toLocaleString()}</div>
            <div>Records Shown: {filteredPatients.length}</div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Patient Directory & Electronic Health Records</h2>
            <p className="no-print text-sm text-slate-500 dark:text-slate-400 mt-1">
              Live SQLite patient registry with instant client-side search filtering and role-gated clinical chart inspection.
            </p>
          </div>
          <div className="no-print flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center space-x-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 rounded-xl text-xs font-semibold shadow-xs"
              title="Print Patient Directory"
            >
              <Printer className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              <span>Print</span>
            </button>
            <button
              onClick={() => downloadPatientRegistryPdf(filteredPatients, userRole)}
              className="flex items-center space-x-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border dark:border-slate-700 text-white px-3.5 py-2.5 rounded-xl text-xs font-semibold shadow-xs"
              title="Export Registry PDF Summary"
            >
              <Download className="w-4 h-4 text-emerald-400" />
              <span>Export Registry PDF</span>
            </button>
            {['admin', 'receptionist'].includes(userRole) && (
              <button
                onClick={() => setShowRegister(true)}
                className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                <span>Register New Patient</span>
              </button>
            )}
          </div>
        </div>

        {['admin', 'receptionist', 'doctor', 'nurse'].includes(userRole) && (
          <button
            type="button"
            onClick={() => setShowRegister(true)}
            className="no-print fixed bottom-6 right-6 z-40 bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 rounded-full shadow-2xl flex items-center gap-2 font-bold text-xs transition-transform hover:scale-105"
            title="Rapid Inpatient Registration"
          >
            <Plus className="w-4 h-4" />
            <span>Quick Add Patient</span>
          </button>
        )}

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/60">
          <div className="flex items-center space-x-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Showing {filteredPatients.length} of {patients.length} patient records</span>
          </div>
          {loading && <span className="text-xs text-blue-600 dark:text-blue-400 font-medium">Syncing...</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase tracking-wider">
                <th className="p-4">MRN / Code</th>
                <th className="p-4">Full Name</th>
                <th className="p-4">Demographics</th>
                <th className="p-4">Contact</th>
                <th className="p-4">Blood Group</th>
                <th className="p-4 text-right print-hide-col">Chart</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPatients.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                  <td className="p-4 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">{p.patient_code}</td>
                  <td className="p-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 text-xs">{p.full_name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{p.address || 'Address on file'}</div>
                  </td>
                  <td className="p-4 text-xs text-slate-700 dark:text-slate-300">{p.gender} · DOB {p.dob}</td>
                  <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                    <div>{p.phone || 'N/A'}</div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500">{p.email}</div>
                  </td>
                  <td className="p-4 text-xs font-semibold text-slate-800 dark:text-slate-200">{p.blood_group || 'Unknown'}</td>
                  <td className="p-4 text-right print-hide-col">
                    <button
                      onClick={() => handleViewDetail(p)}
                      className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-400 text-xs font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Open EHR</span>
                    </button>
                  </td>
                </tr>
              ))}
              {filteredPatients.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-xs text-slate-400 dark:text-slate-500">
                    No matching patient records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {userRole === 'patient' && (
        <div className="space-y-6">
          <VitalsTrendChart vitals={myVitals} patientName={patients[0]?.full_name} />

          {healthRecords && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Personal Health Wallet &amp; Clinical Records</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Diagnostic reports, consultations, discharge summaries, allergies, chronic conditions, and uploaded medical documents.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1 border border-slate-200 dark:border-slate-700 rounded-xl p-1 bg-slate-50 dark:bg-slate-800/70">
                  {[
                    { id: 'reports', label: 'Lab & Radiology' },
                    { id: 'visits', label: 'Consults & Discharges' },
                    { id: 'history', label: 'Allergies & History' },
                    { id: 'documents', label: 'Documents' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setWalletTab(t.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        walletTab === t.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5 space-y-5 text-xs">
                {walletTab === 'reports' && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="space-y-3">
                      <h4 className="font-bold uppercase tracking-wider text-[11px] text-slate-500 dark:text-slate-400">
                        Laboratory Results ({healthRecords.labReports?.length || 0})
                      </h4>
                      {(!healthRecords.labReports || healthRecords.labReports.length === 0) ? (
                        <p className="text-slate-400">No laboratory orders on record.</p>
                      ) : (
                        healthRecords.labReports.map((lab: any) => {
                          const released = lab.status === 'Released';
                          return (
                            <div key={lab.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{lab.order_ref}</span>
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${released ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}`}>
                                    {lab.display_status || (released ? 'Released' : 'Pending review')}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">{lab.test_name}</div>
                                {released ? (
                                  <div className="text-slate-600 dark:text-slate-300 font-mono">
                                    Result: <strong>{lab.result_value}</strong> {lab.unit} (Ref: {lab.reference_range || '—'})
                                  </div>
                                ) : (
                                  <div className="text-slate-500 dark:text-slate-400 italic">
                                    Report pending clinician release. Findings hidden until finalized.
                                  </div>
                                )}
                              </div>
                              {released && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await downloadLabReportPdf(lab, activePatientName);
                                    handleAuditAction('lab_report.pdf_downloaded', 'lab_order', lab.id);
                                  }}
                                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 shrink-0"
                                >
                                  <Download className="w-3.5 h-3.5" /> PDF
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="space-y-3">
                      <h4 className="font-bold uppercase tracking-wider text-[11px] text-slate-500 dark:text-slate-400">
                        Radiology &amp; Imaging ({healthRecords.radiologyReports?.length || 0})
                      </h4>
                      {(!healthRecords.radiologyReports || healthRecords.radiologyReports.length === 0) ? (
                        <p className="text-slate-400">No radiology orders on record.</p>
                      ) : (
                        healthRecords.radiologyReports.map((rad: any) => {
                          const released = rad.status === 'Released';
                          return (
                            <div key={rad.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{rad.order_ref}</span>
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${released ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}`}>
                                    {rad.display_status || (released ? 'Released' : 'Pending review')}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">{rad.modality}: {rad.study_name}</div>
                                {released ? (
                                  <div className="text-slate-600 dark:text-slate-300 line-clamp-2">
                                    Impression: {rad.impression || rad.findings}
                                  </div>
                                ) : (
                                  <div className="text-slate-500 dark:text-slate-400 italic">
                                    Imaging report pending radiologist release.
                                  </div>
                                )}
                              </div>
                              {released && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await downloadRadiologyReportPdf(rad, activePatientName);
                                    handleAuditAction('radiology_report.pdf_downloaded', 'radiology_order', rad.id);
                                  }}
                                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 shrink-0"
                                >
                                  <Download className="w-3.5 h-3.5" /> PDF
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {walletTab === 'visits' && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="space-y-3">
                      <h4 className="font-bold uppercase tracking-wider text-[11px] text-slate-500 dark:text-slate-400">
                        Past Consultations ({healthRecords.consultations?.length || 0})
                      </h4>
                      {(!healthRecords.consultations || healthRecords.consultations.length === 0) ? (
                        <p className="text-slate-400">No consultation notes recorded yet.</p>
                      ) : (
                        healthRecords.consultations.map((c: any) => (
                          <div key={c.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-slate-900 dark:text-slate-100">{c.doctor_name}</span>
                              <span className="font-mono text-[11px] text-slate-400">{String(c.created_at || '').slice(0, 10)}</span>
                            </div>
                            <div className="text-slate-600 dark:text-slate-300"><strong>Complaint:</strong> {c.chief_complaint}</div>
                            {c.treatment_plan && <div className="text-slate-600 dark:text-slate-300"><strong>Plan:</strong> {c.treatment_plan}</div>}
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-3">
                      <h4 className="font-bold uppercase tracking-wider text-[11px] text-slate-500 dark:text-slate-400">
                        Discharge Summaries ({healthRecords.discharges?.length || 0})
                      </h4>
                      {(!healthRecords.discharges || healthRecords.discharges.length === 0) ? (
                        <p className="text-slate-400">No inpatient discharge records found.</p>
                      ) : (
                        healthRecords.discharges.map((dis: any) => (
                          <div key={dis.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="font-mono font-bold text-blue-600 dark:text-blue-400">{dis.admission_ref}</div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{dis.final_diagnosis || 'Inpatient Discharge'}</div>
                              <div className="text-slate-500 dark:text-slate-400">Discharged: {String(dis.discharged_at || '').slice(0, 10)}</div>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await downloadDischargeSummaryPdf(dis, activePatientName);
                                handleAuditAction('discharge_summary.pdf_downloaded', 'discharge_record', dis.id);
                              }}
                              className="px-3 py-1.5 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {walletTab === 'history' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* Allergies */}
                    <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-rose-500" />
                        <span>Known Allergies</span>
                      </h4>
                      <form onSubmit={handleAddAllergy} className="space-y-2">
                        <input
                          required
                          placeholder="Allergen (e.g., Penicillin)"
                          value={allergyForm.allergen}
                          onChange={(e) => setAllergyForm({ ...allergyForm, allergen: e.target.value })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            placeholder="Reaction"
                            value={allergyForm.reaction}
                            onChange={(e) => setAllergyForm({ ...allergyForm, reaction: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                          <select
                            value={allergyForm.severity}
                            onChange={(e) => setAllergyForm({ ...allergyForm, severity: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <option value="Mild">Mild</option>
                            <option value="Moderate">Moderate</option>
                            <option value="Severe">Severe</option>
                          </select>
                        </div>
                        <button type="submit" className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold">
                          Add Allergy
                        </button>
                      </form>
                      <div className="space-y-1.5">
                        {(healthRecords.allergies || []).map((a: any) => (
                          <div key={a.id} className="flex items-center justify-between p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200/70 dark:border-slate-700">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{a.allergen}</div>
                              <div className="text-[11px] text-slate-500">{a.severity} {a.reaction ? `· ${a.reaction}` : ''}</div>
                            </div>
                            <button type="button" onClick={() => handleDeleteAllergy(a.id)} className="text-slate-400 hover:text-rose-500 p-1">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Chronic Conditions */}
                    <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Activity className="w-4 h-4 text-amber-500" />
                        <span>Chronic Conditions</span>
                      </h4>
                      <form onSubmit={handleAddChronic} className="space-y-2">
                        <input
                          required
                          placeholder="Condition (e.g., Type 2 Diabetes)"
                          value={chronicForm.condition_name}
                          onChange={(e) => setChronicForm({ ...chronicForm, condition_name: e.target.value })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="date"
                            value={chronicForm.diagnosed_date}
                            onChange={(e) => setChronicForm({ ...chronicForm, diagnosed_date: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                          <select
                            value={chronicForm.status}
                            onChange={(e) => setChronicForm({ ...chronicForm, status: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <option value="Active">Active</option>
                            <option value="Managed">Managed</option>
                            <option value="Resolved">Resolved</option>
                          </select>
                        </div>
                        <button type="submit" className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">
                          Add Condition
                        </button>
                      </form>
                      <div className="space-y-1.5">
                        {(healthRecords.chronicConditions || []).map((c: any) => (
                          <div key={c.id} className="flex items-center justify-between p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200/70 dark:border-slate-700">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{c.condition_name}</div>
                              <div className="text-[11px] text-slate-500">{c.status} {c.diagnosed_date ? `· Since ${c.diagnosed_date}` : ''}</div>
                            </div>
                            <button type="button" onClick={() => handleDeleteChronic(c.id)} className="text-slate-400 hover:text-rose-500 p-1">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Family History */}
                    <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-indigo-500" />
                        <span>Family Medical History</span>
                      </h4>
                      <form onSubmit={handleAddFamily} className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={familyForm.relation}
                            onChange={(e) => setFamilyForm({ ...familyForm, relation: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <option value="Parent">Parent</option>
                            <option value="Sibling">Sibling</option>
                            <option value="Grandparent">Grandparent</option>
                            <option value="Other">Other</option>
                          </select>
                          <input
                            placeholder="Age (e.g., 52)"
                            value={familyForm.age_at_diagnosis}
                            onChange={(e) => setFamilyForm({ ...familyForm, age_at_diagnosis: e.target.value })}
                            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                        <input
                          required
                          placeholder="Condition (e.g., Hypertension)"
                          value={familyForm.condition_name}
                          onChange={(e) => setFamilyForm({ ...familyForm, condition_name: e.target.value })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                        <button type="submit" className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold">
                          Add Family Entry
                        </button>
                      </form>
                      <div className="space-y-1.5">
                        {(healthRecords.familyHistory || []).map((fh: any) => (
                          <div key={fh.id} className="flex items-center justify-between p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200/70 dark:border-slate-700">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{fh.relation}: {fh.condition_name}</div>
                              {fh.age_at_diagnosis && <div className="text-[11px] text-slate-500">Diagnosed at age {fh.age_at_diagnosis}</div>}
                            </div>
                            <button type="button" onClick={() => handleDeleteFamily(fh.id)} className="text-slate-400 hover:text-rose-500 p-1">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {walletTab === 'documents' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <form onSubmit={handleUploadDocument} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700 space-y-3">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Upload className="w-4 h-4 text-blue-600" />
                        <span>Upload External Medical Record</span>
                      </h4>
                      <input
                        required
                        placeholder="Document Title (e.g., Outside MRI Scan)"
                        value={docForm.title}
                        onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                      <select
                        value={docForm.category}
                        onChange={(e) => setDocForm({ ...docForm, category: e.target.value })}
                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        <option value="External Medical Report">External Medical Report</option>
                        <option value="Prior Prescription">Prior Prescription</option>
                        <option value="Vaccination Record">Vaccination Record</option>
                        <option value="Insurance Card">Insurance Card</option>
                      </select>
                      <input
                        required
                        type="file"
                        accept=".pdf,image/*,.txt"
                        onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                        className="w-full text-[11px] text-slate-600 dark:text-slate-300"
                      />
                      <button
                        type="submit"
                        disabled={uploadingDoc}
                        className="w-full py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg font-semibold"
                      >
                        {uploadingDoc ? 'Uploading...' : 'Upload Document'}
                      </button>
                    </form>

                    <div className="lg:col-span-2 space-y-2.5">
                      <h4 className="font-bold uppercase tracking-wider text-[11px] text-slate-500 dark:text-slate-400">
                        Stored Documents ({healthRecords.documents?.length || 0})
                      </h4>
                      {(!healthRecords.documents || healthRecords.documents.length === 0) ? (
                        <p className="text-slate-400">No uploaded documents yet.</p>
                      ) : (
                        healthRecords.documents.map((d: any) => (
                          <div key={d.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-center justify-between gap-3">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{d.title}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {d.category} · {d.source || 'Upload'} {d.original_name ? `· ${d.original_name}` : ''}
                              </div>
                            </div>
                            {d.attachment_id && (
                              <button
                                type="button"
                                onClick={() => handleDownloadAttachment(d)}
                                className="px-3 py-1.5 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" /> Download
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="print-only print-doc-footer">
        <span>CareLine HMS · Confidential Clinical Record</span>
        <span>Generated via Electronic Health Record System</span>
      </div>
      </div>

      {showRegister && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <form onSubmit={handleRegister} className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100">Register New Patient</h3>
              <button type="button" onClick={() => setShowRegister(false)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input required placeholder="Full Name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm" />
              <input required type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm" />
              <input required placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm" />
              <input required type="date" value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl text-sm" />
              <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl text-sm">
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
              <select value={form.blood_group} onChange={(e) => setForm({ ...form, blood_group: e.target.value })} className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl text-sm">
                {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => <option key={bg} value={bg}>{bg}</option>)}
              </select>
            </div>
            <input required placeholder="Residential Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm" />
            <div className="flex space-x-3 pt-2">
              <button type="button" onClick={() => setShowRegister(false)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-sm rounded-xl">Cancel</button>
              <button type="submit" className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl">Save Patient</button>
            </div>
          </form>
        </div>
      )}

      {selectedPatient && (
        <div className="print-modal-backdrop fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div id="patient-record-print-sheet" className="print-modal-panel bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-4xl w-full p-6 border border-slate-100 dark:border-slate-800 max-h-[90vh] overflow-y-auto space-y-5">
            <div className="print-only print-doc-header">
              <div>
                <div className="text-lg font-bold tracking-tight text-slate-900">CareLine HMS · Patient Medical Record</div>
                <div className="text-xs text-slate-600">100 Medical Center Pkwy, Metro City · Tel: +1-555-0100</div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <div className="font-bold uppercase tracking-wider text-slate-900">EHR Summary Sheet</div>
                <div className="font-mono">MRN: {selectedPatient.patient_code}</div>
                <div>Printed: {new Date().toLocaleString()}</div>
              </div>
            </div>

            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100">{selectedPatient.full_name}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedPatient.patient_code} · {selectedPatient.gender} · DOB {selectedPatient.dob} · Blood Group: {selectedPatient.blood_group || 'Unknown'}
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={triggerPatientRecordPrint}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-lg text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Record</span>
                </button>
                <button onClick={() => { setSelectedPatient(null); setPatientDetail(null); setShowRecordVitals(false); }} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="print-only grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-500">Contact Phone</span>
                <span className="font-semibold text-slate-900">{selectedPatient.phone || 'N/A'}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-500">Email</span>
                <span className="font-semibold text-slate-900">{selectedPatient.email || 'N/A'}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-500">Address</span>
                <span className="font-semibold text-slate-900">{selectedPatient.address || 'On file'}</span>
              </div>
            </div>

            {patientDetail?.error ? (
              <div className="p-4 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs text-amber-800 dark:text-amber-200 flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{patientDetail.error}</span>
              </div>
            ) : patientDetail ? (
              <div className="space-y-4">
                {patientDetail.clinicalRestricted && (
                  <div className="p-3 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs text-slate-600 dark:text-slate-300">
                    Clinical vitals and diagnoses are restricted by hospital RBAC policy for your active role.
                  </div>
                )}
                {patientDetail.clinical && (
                  <>
                    <VitalsTrendChart
                      vitals={patientDetail.clinical.vitals || []}
                      patientName={selectedPatient.full_name}
                      compact
                      canRecordVitals={['doctor', 'nurse'].includes(userRole)}
                      onRequestRecordVitals={() => setShowRecordVitals((v) => !v)}
                    />

                    {showRecordVitals && ['doctor', 'nurse'].includes(userRole) && (
                      <form onSubmit={handleRecordVitals} className="no-print p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Record New Vitals Reading</span>
                          <button type="button" onClick={() => setShowRecordVitals(false)} className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200">Close</button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">BP (mmHg)</label>
                            <input required value={vitalsForm.blood_pressure} onChange={(e) => setVitalsForm({ ...vitalsForm, blood_pressure: e.target.value })} placeholder="120/78" className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:text-slate-100 rounded-lg text-xs font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Pulse (bpm)</label>
                            <input required type="number" min={20} max={250} value={vitalsForm.pulse} onChange={(e) => setVitalsForm({ ...vitalsForm, pulse: e.target.value })} className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:text-slate-100 rounded-lg text-xs font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Temp (°C)</label>
                            <input required type="number" step="0.1" min={30} max={45} value={vitalsForm.temperature} onChange={(e) => setVitalsForm({ ...vitalsForm, temperature: e.target.value })} className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:text-slate-100 rounded-lg text-xs font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Resp (/min)</label>
                            <input required type="number" min={5} max={60} value={vitalsForm.respiratory_rate} onChange={(e) => setVitalsForm({ ...vitalsForm, respiratory_rate: e.target.value })} className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:text-slate-100 rounded-lg text-xs font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">SpO2 (%)</label>
                            <input required type="number" min={50} max={100} value={vitalsForm.oxygen_saturation} onChange={(e) => setVitalsForm({ ...vitalsForm, oxygen_saturation: e.target.value })} className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:text-slate-100 rounded-lg text-xs font-mono" />
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <button type="submit" className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold">Save Vitals</button>
                        </div>
                      </form>
                    )}

                    {/* Current vs. Historical Baseline Comparison */}
                    <div className="print-avoid-break p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h4 className="font-semibold text-xs uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                            <HeartPulse className="w-4 h-4 text-rose-500" />
                            <span>Current vs. Historical Baseline Comparison</span>
                          </h4>
                          {baselineComparison ? (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Current: <span className="font-semibold text-slate-700 dark:text-slate-200">{baselineComparison.latestTimestamp}</span>
                              {' · '}Baseline ({baselineComparison.baseline.label}): <span className="font-semibold text-slate-700 dark:text-slate-200">{baselineComparison.baseline.subtitle}</span>
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">No vital signs recorded for baseline comparison.</p>
                          )}
                        </div>
                        {baselineComparison && (
                          <div className="no-print inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                            {(
                              [
                                { id: 'earliest', label: 'Earliest' },
                                { id: 'previous', label: 'Previous' },
                                { id: 'average', label: 'Avg Prior' },
                              ] as Array<{ id: BaselineMode; label: string }>
                            ).map((mode) => (
                              <button
                                key={mode.id}
                                type="button"
                                onClick={() => setBaselineMode(mode.id)}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                                  baselineMode === mode.id
                                    ? 'bg-blue-600 text-white'
                                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {mode.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {baselineComparison && (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                          {baselineComparison.metrics.map((m) => {
                            const hasDelta = m.deltaNum !== null && Number.isFinite(m.deltaNum);
                            const isZero = hasDelta && m.deltaNum === 0;
                            const isPositive = hasDelta && (m.deltaNum as number) > 0;
                            return (
                              <div
                                key={m.key}
                                className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200/80 dark:border-slate-700/80 space-y-1"
                              >
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  {m.label}
                                </div>
                                <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                  {m.current} <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">{m.unit}</span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  Base: {m.baseline} {m.baseline !== '—' ? m.unit : ''}
                                </div>
                                <div
                                  className={`inline-flex items-center gap-0.5 text-[11px] font-semibold font-mono tabular-nums px-1.5 py-0.5 rounded ${
                                    !hasDelta || isZero
                                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                      : isPositive
                                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                      : 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                                  }`}
                                >
                                  {!hasDelta || isZero ? (
                                    <Minus className="w-3 h-3" />
                                  ) : isPositive ? (
                                    <ArrowUpRight className="w-3 h-3" />
                                  ) : (
                                    <ArrowDownRight className="w-3 h-3" />
                                  )}
                                  <span>{m.deltaText}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Complete Printable Vital Signs History */}
                    <div className="p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h4 className="font-semibold text-xs uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                            <HeartPulse className="w-4 h-4 text-rose-500" />
                            <span>Complete Vital Signs History ({allVitals.length} Recorded)</span>
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Full chronological clinical log with delta variance vs. {baselineComparison?.baseline.label.toLowerCase() || 'baseline'}.
                          </p>
                        </div>
                        <div className="no-print flex flex-wrap items-center gap-2">
                          <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                            {(['All', 'OPD', 'IPD', 'ER'] as const).map((enc) => (
                              <button
                                key={enc}
                                type="button"
                                onClick={() => setVitalsEncounterFilter(enc)}
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                                  vitalsEncounterFilter === enc
                                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {enc}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={triggerPatientRecordPrint}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Print Vitals History</span>
                          </button>
                        </div>
                      </div>

                      {filteredVitals.length > 0 ? (
                        <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="bg-slate-100/80 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                                <th className="py-2 px-2.5">Recorded At</th>
                                <th className="py-2 px-2.5">Type</th>
                                <th className="py-2 px-2.5">BP (mmHg)</th>
                                <th className="py-2 px-2.5">Pulse (bpm)</th>
                                <th className="py-2 px-2.5">Temp (°C)</th>
                                <th className="py-2 px-2.5">Resp (/min)</th>
                                <th className="py-2 px-2.5">SpO2 (%)</th>
                                <th className="py-2 px-2.5">Weight</th>
                                <th className="py-2 px-2.5">Recorded By</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {filteredVitals.map((v: any, idx: number) => {
                                const isLatest = allVitals[0]?.id === v.id && idx === 0;
                                const isBaselineRow =
                                  baselineComparison?.baseline.baselineVitalId !== null &&
                                  baselineComparison?.baseline.baselineVitalId === v.id;
                                const rowBp = parseBp(v.blood_pressure);
                                const bpSysDelta =
                                  rowBp.systolic !== null && baselineComparison?.baseline.systolic !== null && baselineComparison
                                    ? rowBp.systolic - baselineComparison.baseline.systolic
                                    : null;
                                const pulseDelta =
                                  Number.isFinite(Number(v.pulse)) && baselineComparison?.baseline.pulse !== null && baselineComparison
                                    ? Number(v.pulse) - (baselineComparison.baseline.pulse as number)
                                    : null;
                                const tempDelta =
                                  Number.isFinite(Number(v.temperature)) && baselineComparison?.baseline.temperature !== null && baselineComparison
                                    ? Number(v.temperature) - (baselineComparison.baseline.temperature as number)
                                    : null;
                                const spo2Delta =
                                  Number.isFinite(Number(v.oxygen_saturation)) && baselineComparison?.baseline.oxygen_saturation !== null && baselineComparison
                                    ? Number(v.oxygen_saturation) - (baselineComparison.baseline.oxygen_saturation as number)
                                    : null;

                                return (
                                  <tr
                                    key={v.id}
                                    className={
                                      isLatest
                                        ? 'bg-blue-50/40 dark:bg-blue-950/20'
                                        : isBaselineRow
                                        ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                    }
                                  >
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className="font-medium text-slate-800 dark:text-slate-200">{formatVitalDate(v.created_at)}</div>
                                      <div className="flex items-center gap-1 mt-0.5">
                                        {isLatest && (
                                          <span className="px-1.5 py-0.2 bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 rounded text-[10px] font-bold">
                                            Latest
                                          </span>
                                        )}
                                        {isBaselineRow && (
                                          <span className="px-1.5 py-0.2 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 rounded text-[10px] font-bold">
                                            Baseline
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 font-semibold text-slate-600 dark:text-slate-300">{v.encounter_type || 'OPD'}</td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                      <div>{v.blood_pressure || '—'}</div>
                                      {!isBaselineRow && bpSysDelta !== null && (
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                          ({bpSysDelta > 0 ? '+' : ''}{bpSysDelta} sys)
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                      <div>{v.pulse ?? '—'}</div>
                                      {!isBaselineRow && pulseDelta !== null && (
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                          ({formatSignedDelta(pulseDelta, '', 0)})
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                      <div>{Number.isFinite(Number(v.temperature)) ? Number(v.temperature).toFixed(1) : '—'}</div>
                                      {!isBaselineRow && tempDelta !== null && (
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                          ({formatSignedDelta(tempDelta, '', 1)})
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                      {v.respiratory_rate ?? '—'}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                      <div>{v.oxygen_saturation ?? '—'}</div>
                                      {!isBaselineRow && spo2Delta !== null && (
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                          ({formatSignedDelta(spo2Delta, '%', 0)})
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                      {v.weight_kg ? `${v.weight_kg} kg` : '—'}
                                    </td>
                                    <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                      {v.recorded_by_name || 'Clinical Staff'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          No vital signs recorded{vitalsEncounterFilter !== 'All' ? ` for ${vitalsEncounterFilter} encounters` : ' yet'}.
                        </p>
                      )}
                    </div>

                    <div className="print-avoid-break p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700">
                      <h4 className="font-semibold text-xs uppercase text-slate-600 dark:text-slate-400 flex items-center gap-1.5 mb-2">
                        <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" /> Consultations & Diagnoses
                      </h4>
                      {patientDetail.clinical.consultations.length ? patientDetail.clinical.consultations.slice(0, 4).map((c: any) => (
                        <div key={c.id} className="text-xs text-slate-700 dark:text-slate-300 py-1.5 border-b border-slate-200/60 dark:border-slate-700/60 last:border-0">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{c.chief_complaint}</span> — {c.treatment_plan || 'Follow-up'}
                        </div>
                      )) : <p className="text-xs text-slate-400 dark:text-slate-500">No consultation notes recorded.</p>}
                    </div>
                  </>
                )}
                <div className="print-avoid-break">
                  <h4 className="font-semibold text-xs uppercase text-slate-600 dark:text-slate-400 mb-2">Appointment History</h4>
                  <div className="space-y-1.5">
                    {(patientDetail.appointments || []).slice(0, 5).map((a: any) => (
                      <div key={a.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-lg text-xs text-slate-700 dark:text-slate-300">
                        <span>{a.appointment_date} {a.appointment_time} · {a.doctor_name} ({a.department_name})</span>
                        <span className="font-semibold text-blue-700 dark:text-blue-400">{a.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="print-only print-doc-footer">
                  <span>Patient MRN: {selectedPatient.patient_code} · Confidential Medical Record</span>
                  <span>CareLine HMS Clinical Systems</span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">Loading electronic health record...</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
