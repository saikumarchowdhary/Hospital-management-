import React, { useEffect, useState } from 'react';
import {
  Ticket,
  UserPlus,
  BedDouble,
  Activity,
  Pill,
  ClipboardList,
  CheckCircle2,
  LogOut,
  Search,
  CalendarPlus,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface StaffWorkspacesPanelProps {
  mode: 'reception' | 'nursing';
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal?: number;
}

export const StaffWorkspacesPanel: React.FC<StaffWorkspacesPanelProps> = ({
  mode,
  userRole,
  onNotify,
  refreshSignal = 0,
}) => {
  // Reception state
  const [appointments, setAppointments] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [patientQuery, setPatientQuery] = useState('');
  const [regForm, setRegForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    dob: '1990-05-12',
    gender: 'Female',
    blood_group: 'O+',
    address: '',
  });
  const [walkInForm, setWalkInForm] = useState({
    patient_id: '',
    doctor_id: '',
    appointment_date: new Date().toISOString().slice(0, 10),
    appointment_time: '10:30',
    visit_type: 'OPD',
    reason: 'Outpatient Consultation',
  });
  const [admitForm, setAdmitForm] = useState({
    patient_id: '',
    department_id: '',
    doctor_id: '',
    admission_type: 'Elective',
    reason: '',
  });

  // Nursing state
  const [nursingDash, setNursingDash] = useState<any>(null);
  const [vitalsForm, setVitalsForm] = useState({
    patient_id: '',
    encounter_type: 'IPD',
    blood_pressure: '120/80',
    pulse: '76',
    temperature: '36.8',
    respiratory_rate: '16',
    oxygen_saturation: '98',
  });
  const [marForm, setMarForm] = useState({
    patient_id: '',
    admission_id: '',
    medication_administered: '',
    observation: '',
  });
  const [taskForm, setTaskForm] = useState({
    patient_id: '',
    admission_id: '',
    task_type: 'Vitals Check',
    description: '',
    due_time: '14:00',
  });

  const loadReceptionData = async () => {
    try {
      const [aptRes, patRes, docRes, metaRes] = await Promise.all([
        apiRequest('/api/appointments'),
        apiRequest(`/api/patients?q=${encodeURIComponent(patientQuery)}`),
        apiRequest('/api/doctors'),
        apiRequest('/api/auth/registration-meta').catch(() => ({ departments: [] })),
      ]);
      setAppointments(aptRes.appointments || []);
      setPatients(patRes.patients || []);
      setDoctors(docRes.doctors || []);
      setDepartments(metaRes.departments || []);

      if (patRes.patients?.[0]) {
        const pid = String(patRes.patients[0].id);
        setWalkInForm((p) => ({ ...p, patient_id: p.patient_id || pid }));
        setAdmitForm((p) => ({ ...p, patient_id: p.patient_id || pid }));
      }
      if (docRes.doctors?.[0]) {
        const did = String(docRes.doctors[0].id);
        setWalkInForm((p) => ({ ...p, doctor_id: p.doctor_id || did }));
        setAdmitForm((p) => ({ ...p, doctor_id: p.doctor_id || did }));
      }
      if (metaRes.departments?.[0]) {
        setAdmitForm((p) => ({ ...p, department_id: p.department_id || String(metaRes.departments[0].id) }));
      }
    } catch (err: any) {
      onNotify(err.message || 'Could not load front-desk data.', 'error');
    }
  };

  const loadNursingData = async () => {
    try {
      const res = await apiRequest('/api/nursing/dashboard');
      setNursingDash(res);
      const firstPid =
        res?.activeAdmissions?.[0]?.patient_id ||
        res?.checkedInPatients?.[0]?.patient_id ||
        '';
      if (firstPid) {
        setVitalsForm((p) => ({ ...p, patient_id: p.patient_id || String(firstPid) }));
        setMarForm((p) => ({
          ...p,
          patient_id: p.patient_id || String(firstPid),
          admission_id: p.admission_id || String(res?.activeAdmissions?.[0]?.id || ''),
        }));
        setTaskForm((p) => ({
          ...p,
          patient_id: p.patient_id || String(firstPid),
          admission_id: p.admission_id || String(res?.activeAdmissions?.[0]?.id || ''),
        }));
      }
    } catch (err: any) {
      onNotify(err.message || 'Could not load nursing station.', 'error');
    }
  };

  useEffect(() => {
    if (mode === 'reception') loadReceptionData();
    else loadNursingData();
  }, [mode, refreshSignal]);

  const handleIssueOpdToken = async (aptId: number) => {
    try {
      const res = await apiRequest(`/api/appointments/${aptId}/token`, { method: 'POST', body: {} });
      onNotify(`Checked in & issued OPD Token ${res.appointment?.token_number || ''}.`, 'success');
      loadReceptionData();
    } catch (err: any) {
      onNotify(err.message || 'Token issuance failed.', 'error');
    }
  };

  const handleCheckOut = async (aptId: number) => {
    try {
      await apiRequest(`/api/appointments/${aptId}/status`, { method: 'PATCH', body: { status: 'Checked Out' } });
      onNotify('Patient checked out from OPD.', 'success');
      loadReceptionData();
    } catch (err: any) {
      onNotify(err.message || 'Check-out failed.', 'error');
    }
  };

  const handleRegisterPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/patients', { method: 'POST', body: regForm });
      onNotify(`Patient registered (${res.patient?.patient_code || 'MRN assigned'}).`, 'success');
      setRegForm({ full_name: '', email: '', phone: '', dob: '1990-05-12', gender: 'Female', blood_group: 'O+', address: '' });
      loadReceptionData();
    } catch (err: any) {
      onNotify(err.message || 'Patient registration failed.', 'error');
    }
  };

  const handleBookWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/appointments', {
        method: 'POST',
        body: {
          patient_id: Number(walkInForm.patient_id),
          doctor_id: Number(walkInForm.doctor_id),
          appointment_date: walkInForm.appointment_date,
          appointment_time: walkInForm.appointment_time,
          visit_type: walkInForm.visit_type,
          reason: walkInForm.reason,
        },
      });
      onNotify(`Appointment ${res.appointment?.appointment_ref || ''} booked.`, 'success');
      loadReceptionData();
    } catch (err: any) {
      onNotify(err.message || 'Appointment booking failed.', 'error');
    }
  };

  const handleAdmitPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/admissions', {
        method: 'POST',
        body: {
          patient_id: Number(admitForm.patient_id),
          department_id: Number(admitForm.department_id),
          doctor_id: Number(admitForm.doctor_id),
          admission_type: admitForm.admission_type,
          reason: admitForm.reason,
        },
      });
      onNotify(`Admission ${res.admission?.admission_ref || ''} created.`, 'success');
      setAdmitForm((p) => ({ ...p, reason: '' }));
      loadReceptionData();
    } catch (err: any) {
      onNotify(err.message || 'Admission registration failed.', 'error');
    }
  };

  const handleRecordVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/nursing/vitals', {
        method: 'POST',
        body: {
          patient_id: Number(vitalsForm.patient_id),
          encounter_type: vitalsForm.encounter_type,
          blood_pressure: vitalsForm.blood_pressure,
          pulse: Number(vitalsForm.pulse),
          temperature: Number(vitalsForm.temperature),
          respiratory_rate: Number(vitalsForm.respiratory_rate),
          oxygen_saturation: Number(vitalsForm.oxygen_saturation),
        },
      });
      onNotify('Patient vitals recorded.', 'success');
      loadNursingData();
    } catch (err: any) {
      onNotify(err.message || 'Could not save vitals.', 'error');
    }
  };

  const handleRecordMarNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/nursing/notes', {
        method: 'POST',
        body: {
          patient_id: Number(marForm.patient_id),
          admission_id: marForm.admission_id ? Number(marForm.admission_id) : null,
          medication_administered: marForm.medication_administered.trim() || null,
          observation: marForm.observation.trim(),
        },
      });
      onNotify('Nursing MAR & observation note saved.', 'success');
      setMarForm((p) => ({ ...p, medication_administered: '', observation: '' }));
      loadNursingData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save nursing note.', 'error');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/nursing/tasks', {
        method: 'POST',
        body: {
          patient_id: Number(taskForm.patient_id),
          admission_id: taskForm.admission_id ? Number(taskForm.admission_id) : null,
          task_type: taskForm.task_type,
          description: taskForm.description,
          due_time: taskForm.due_time,
        },
      });
      onNotify('Monitoring task added.', 'success');
      setTaskForm((p) => ({ ...p, description: '' }));
      loadNursingData();
    } catch (err: any) {
      onNotify(err.message || 'Could not create task.', 'error');
    }
  };

  const handleCompleteTask = async (taskId: number) => {
    try {
      await apiRequest(`/api/nursing/tasks/${taskId}/complete`, { method: 'PATCH', body: {} });
      onNotify('Nursing task completed.', 'success');
      loadNursingData();
    } catch (err: any) {
      onNotify(err.message || 'Could not complete task.', 'error');
    }
  };

  if (mode === 'reception') {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Reception &amp; Front-Desk Operations</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            OPD Token Queue management, patient check-in/check-out, quick registration, booking, and inpatient admission registration.
          </p>
        </div>

        {/* OPD Token Queue */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">OPD Check-In, Check-Out &amp; Token Queue</h3>
            </div>
            <span className="text-xs font-semibold text-slate-500">{appointments.length} appointments</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  <th className="p-3">Token</th>
                  <th className="p-3">Patient</th>
                  <th className="p-3">Doctor</th>
                  <th className="p-3">Schedule</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Front Desk Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {appointments.slice(0, 20).map((apt) => (
                  <tr key={apt.id}>
                    <td className="p-3 font-mono font-bold">
                      {apt.token_number ? (
                        <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 rounded">
                          {apt.token_number}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{apt.patient_name}</div>
                      <div className="text-[11px] font-mono text-slate-500">{apt.patient_code}</div>
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-300">{apt.doctor_name}</td>
                    <td className="p-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {apt.appointment_date} {apt.appointment_time}
                    </td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">{apt.status}</span>
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {['Booked', 'Confirmed', 'Rescheduled'].includes(apt.status) && (
                          <button
                            type="button"
                            onClick={() => handleIssueOpdToken(apt.id)}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                          >
                            <Ticket className="w-3 h-3" /> Check-In &amp; Token
                          </button>
                        )}
                        {['Checked In', 'In Consultation', 'Completed'].includes(apt.status) && (
                          <button
                            type="button"
                            onClick={() => handleCheckOut(apt.id)}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                          >
                            <LogOut className="w-3 h-3" /> Check-Out
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Registration + Walk-In + Admission */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleRegisterPatient} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Quick Patient Registration</h3>
            </div>
            <input required placeholder="Full Name *" value={regForm.full_name} onChange={(e) => setRegForm({ ...regForm, full_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <input required type="email" placeholder="Email Address *" value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <input required placeholder="Phone *" value={regForm.phone} onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <div className="grid grid-cols-3 gap-2">
              <input required type="date" value={regForm.dob} onChange={(e) => setRegForm({ ...regForm, dob: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <select value={regForm.gender} onChange={(e) => setRegForm({ ...regForm, gender: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
              <select value={regForm.blood_group} onChange={(e) => setRegForm({ ...regForm, blood_group: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => <option key={bg} value={bg}>{bg}</option>)}
              </select>
            </div>
            <input required placeholder="Residential Address *" value={regForm.address} onChange={(e) => setRegForm({ ...regForm, address: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
              Register Patient
            </button>
          </form>

          <form onSubmit={handleBookWalkIn} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <CalendarPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Reception Appointment Booking</h3>
            </div>
            <select required value={walkInForm.patient_id} onChange={(e) => setWalkInForm({ ...walkInForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>)}
            </select>
            <select required value={walkInForm.doctor_id} onChange={(e) => setWalkInForm({ ...walkInForm, doctor_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select Doctor...</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name} ({d.specialization})</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input required type="date" value={walkInForm.appointment_date} onChange={(e) => setWalkInForm({ ...walkInForm, appointment_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required type="time" value={walkInForm.appointment_time} onChange={(e) => setWalkInForm({ ...walkInForm, appointment_time: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <input required placeholder="Visit Reason" value={walkInForm.reason} onChange={(e) => setWalkInForm({ ...walkInForm, reason: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold">
              Book Appointment
            </button>
          </form>

          <form onSubmit={handleAdmitPatient} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <BedDouble className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Inpatient Admission Registration</h3>
            </div>
            <select required value={admitForm.patient_id} onChange={(e) => setAdmitForm({ ...admitForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>)}
            </select>
            <select required value={admitForm.department_id} onChange={(e) => setAdmitForm({ ...admitForm, department_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select required value={admitForm.doctor_id} onChange={(e) => setAdmitForm({ ...admitForm, doctor_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
            <select value={admitForm.admission_type} onChange={(e) => setAdmitForm({ ...admitForm, admission_type: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Elective">Elective Admission</option>
              <option value="Emergency">Emergency Admission</option>
              <option value="Day Care">Day Care</option>
            </select>
            <input required placeholder="Admission Reason / Clinical Indication *" value={admitForm.reason} onChange={(e) => setAdmitForm({ ...admitForm, reason: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold">
              Register Admission
            </button>
          </form>
        </div>

        {/* Patient Lookup Quick Bar */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Patient Directory Search</h3>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  placeholder="Name, MRN, phone..."
                  className="pl-8 pr-3 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg"
                />
              </div>
              <button type="button" onClick={loadReceptionData} className="px-3 py-1.5 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-semibold">
                Search
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {patients.slice(0, 9).map((p) => (
              <div key={p.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/60 dark:border-slate-700">
                <div className="font-bold text-slate-900 dark:text-slate-100">{p.full_name}</div>
                <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400">{p.patient_code}</div>
                <div className="text-[11px] text-slate-500">{p.phone || p.email}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // NURSING STATION MODE
  const nursingPatientChoices = [
    ...(nursingDash?.activeAdmissions || []).map((a: any) => ({
      patient_id: a.patient_id,
      admission_id: a.id,
      label: `${a.patient_name} (${a.patient_code}) · Bed ${a.bed_code || 'Pending'}`,
    })),
    ...(nursingDash?.checkedInPatients || []).map((c: any) => ({
      patient_id: c.patient_id,
      admission_id: null,
      label: `${c.patient_name} (${c.patient_code}) · OPD ${c.appointment_ref}`,
    })),
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Nursing Station &amp; Patient Monitoring</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          {userRole === 'nurse' ? 'Assigned patient monitoring' : 'Inpatient & OPD nursing overview'} — record vitals, Medication Administration Records (MAR), and care tasks.
        </p>
      </div>

      {/* Assigned Patients Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
            Active Inpatient Admissions ({nursingDash?.activeAdmissions?.length || 0})
          </h3>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(nursingDash?.activeAdmissions || []).map((adm: any) => (
              <div key={adm.id} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{adm.patient_name} ({adm.patient_code})</div>
                  <div className="text-slate-500">
                    {adm.ward_name || 'Ward Pending'} · Bed {adm.bed_code || 'Unallocated'} · Dr. {adm.doctor_name}
                  </div>
                </div>
                <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 rounded font-semibold">
                  {adm.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
            Doctor Care Instructions ({nursingDash?.doctorInstructions?.length || 0})
          </h3>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(nursingDash?.doctorInstructions || []).map((inst: any) => (
              <div key={inst.id} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl space-y-0.5">
                <div className="font-bold text-slate-900 dark:text-slate-100">{inst.patient_name} · {inst.doctor_name}</div>
                <div className="text-slate-600 dark:text-slate-300">{inst.treatment_plan}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Vitals + MAR + Tasks Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleRecordVitals} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Record Patient Vitals</h3>
          </div>
          <select required value={vitalsForm.patient_id} onChange={(e) => setVitalsForm({ ...vitalsForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <option value="">Select patient...</option>
            {nursingPatientChoices.map((c, idx) => <option key={`${c.patient_id}-${idx}`} value={c.patient_id}>{c.label}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Blood Pressure *</label>
              <input required value={vitalsForm.blood_pressure} onChange={(e) => setVitalsForm({ ...vitalsForm, blood_pressure: e.target.value })} placeholder="120/80" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Pulse (bpm) *</label>
              <input required type="number" min={20} max={250} value={vitalsForm.pulse} onChange={(e) => setVitalsForm({ ...vitalsForm, pulse: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Temperature (°C) *</label>
              <input required type="number" step="0.1" min={30} max={45} value={vitalsForm.temperature} onChange={(e) => setVitalsForm({ ...vitalsForm, temperature: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">SpO2 (%) *</label>
              <input required type="number" min={50} max={100} value={vitalsForm.oxygen_saturation} onChange={(e) => setVitalsForm({ ...vitalsForm, oxygen_saturation: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Respiratory Rate (breaths/min) *</label>
            <input required type="number" min={5} max={60} value={vitalsForm.respiratory_rate} onChange={(e) => setVitalsForm({ ...vitalsForm, respiratory_rate: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
          </div>
          <button type="submit" className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold">
            Save Vitals Reading
          </button>
        </form>

        <form onSubmit={handleRecordMarNote} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <Pill className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Nursing Notes &amp; MAR</h3>
          </div>
          <select required value={marForm.patient_id} onChange={(e) => setMarForm({ ...marForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <option value="">Select patient...</option>
            {nursingPatientChoices.map((c, idx) => <option key={`${c.patient_id}-${idx}`} value={c.patient_id}>{c.label}</option>)}
          </select>
          <input
            value={marForm.medication_administered}
            onChange={(e) => setMarForm({ ...marForm, medication_administered: e.target.value })}
            placeholder="Medication Administered (MAR — e.g. Paracetamol 500mg PO)"
            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
          />
          <textarea
            required
            rows={4}
            value={marForm.observation}
            onChange={(e) => setMarForm({ ...marForm, observation: e.target.value })}
            placeholder="Nursing shift observation, patient response & tolerance..."
            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
          />
          <button type="submit" className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold">
            Log MAR &amp; Nursing Note
          </button>
        </form>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Monitoring Tasks</h3>
          </div>
          <form onSubmit={handleCreateTask} className="space-y-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <select required value={taskForm.patient_id} onChange={(e) => setTaskForm({ ...taskForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select patient...</option>
              {nursingPatientChoices.map((c, idx) => <option key={`${c.patient_id}-${idx}`} value={c.patient_id}>{c.label}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input required value={taskForm.task_type} onChange={(e) => setTaskForm({ ...taskForm, task_type: e.target.value })} placeholder="Task type" className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input value={taskForm.due_time} onChange={(e) => setTaskForm({ ...taskForm, due_time: e.target.value })} placeholder="Due time" className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <input required value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} placeholder="Task instructions *" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">Add Care Task</button>
          </form>
          <div className="space-y-2 max-h-44 overflow-y-auto">
            {(nursingDash?.tasks || []).map((t: any) => (
              <div key={t.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{t.patient_name} · {t.task_type}</div>
                  <div className="text-slate-500">{t.description} ({t.due_time || 'Scheduled'})</div>
                </div>
                {t.status === 'Completed' ? (
                  <span className="text-emerald-600 font-semibold inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Done</span>
                ) : (
                  <button type="button" onClick={() => handleCompleteTask(t.id)} className="px-2.5 py-1 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-semibold">
                    Complete
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Vitals & MAR Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-2.5">
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Recent Vitals Log</h3>
          {(nursingDash?.recentVitals || []).slice(0, 8).map((v: any) => (
            <div key={v.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl flex items-center justify-between gap-2">
              <div>
                <span className="font-bold text-slate-900 dark:text-slate-100">{v.patient_name}</span>
                <span className="text-slate-500 ml-2">by {v.recorded_by_name}</span>
              </div>
              <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                BP {v.blood_pressure} · HR {v.pulse} · {v.temperature}°C · SpO2 {v.oxygen_saturation}%
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-2.5">
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Medication Administration &amp; Nursing Notes</h3>
          {(nursingDash?.notes || []).slice(0, 8).map((n: any) => (
            <div key={n.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-slate-100">{n.patient_name}</span>
                <span className="text-slate-400">RN {n.nurse_name}</span>
              </div>
              {n.medication_administered && (
                <div className="text-emerald-700 dark:text-emerald-400 font-semibold">MAR: {n.medication_administered}</div>
              )}
              <div className="text-slate-600 dark:text-slate-300">{n.observation}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
