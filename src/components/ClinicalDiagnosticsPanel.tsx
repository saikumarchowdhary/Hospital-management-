import React, { useEffect, useState } from 'react';
import {
  Pill,
  FlaskConical,
  Scan,
  Droplets,
  CheckCircle2,
  Plus,
  TestTube,
  Play,
  FileUp,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface Props {
  initialSection?: 'pharmacy' | 'lab' | 'radiology' | 'bloodbank';
  searchQuery: string;
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
}

export const ClinicalDiagnosticsPanel: React.FC<Props> = ({
  initialSection = 'pharmacy',
  searchQuery,
  userRole,
  onNotify,
  refreshSignal,
}) => {
  const [section, setSection] = useState<'pharmacy' | 'lab' | 'radiology' | 'bloodbank'>(initialSection);
  const [medicines, setMedicines] = useState<any[]>([]);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [labOrders, setLabOrders] = useState<any[]>([]);
  const [labTests, setLabTests] = useState<any[]>([]);
  const [radOrders, setRadOrders] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [bloodData, setBloodData] = useState<any>({ groups: [], donors: [], inventory: [], requests: [] });

  // Modals / forms
  const [orderLabOpen, setOrderLabOpen] = useState(false);
  const [labOrderForm, setLabOrderForm] = useState({ patient_id: '', test_id: '', priority: 'Routine' });
  const [resultModalOrder, setResultModalOrder] = useState<any | null>(null);
  const [resultForm, setResultForm] = useState<{ result_value: string; abnormal_flag: string; notes: string; file: File | null }>({
    result_value: '',
    abnormal_flag: 'Normal',
    notes: '',
    file: null,
  });

  const [orderRadOpen, setOrderRadOpen] = useState(false);
  const [radOrderForm, setRadOrderForm] = useState({ patient_id: '', modality: 'X-Ray', study_name: 'Chest PA View', clinical_indication: '' });
  const [radReportOrder, setRadReportOrder] = useState<any | null>(null);
  const [radReportForm, setRadReportForm] = useState({ findings: '', impression: '', release: true });

  const [bloodModal, setBloodModal] = useState<null | 'donor' | 'bag' | 'request' | 'issue'>(null);
  const [issueReq, setIssueReq] = useState<any | null>(null);
  const [donorForm, setDonorForm] = useState({ full_name: '', blood_group_id: '1', phone: '' });
  const [bagForm, setBagForm] = useState({
    blood_group_id: '1',
    component: 'Whole Blood',
    expiry_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  });
  const [bloodReqForm, setBloodReqForm] = useState({ patient_id: '', blood_group_id: '1', component: 'Whole Blood', units_requested: '1', urgency: 'Routine' });
  const [issueForm, setIssueForm] = useState({ inventory_id: '', compatibility_checked: true });

  const loadPatientsIfStaff = async () => {
    if (userRole === 'patient') return;
    try {
      const res = await apiRequest<{ patients: any[] }>('/api/patients?q=');
      const list = res.patients || [];
      setPatients(list);
      if (list[0]) {
        const pid = String(list[0].id);
        setLabOrderForm((p) => ({ ...p, patient_id: p.patient_id || pid }));
        setRadOrderForm((p) => ({ ...p, patient_id: p.patient_id || pid }));
        setBloodReqForm((p) => ({ ...p, patient_id: p.patient_id || pid }));
      }
    } catch {}
  };

  const loadSection = async () => {
    try {
      if (section === 'pharmacy') {
        const [inv, rx] = await Promise.all([
          apiRequest('/api/pharmacy/inventory'),
          apiRequest('/api/pharmacy/prescriptions'),
        ]);
        setMedicines(inv.medicines || []);
        setPrescriptions(rx.prescriptions || []);
      } else if (section === 'lab') {
        const [ordersRes, testsRes] = await Promise.all([
          apiRequest('/api/laboratory/orders'),
          apiRequest('/api/laboratory/tests').catch(() => ({ tests: [] })),
        ]);
        setLabOrders(ordersRes.orders || []);
        setLabTests(testsRes.tests || []);
        if (testsRes.tests?.[0]) {
          setLabOrderForm((p) => ({ ...p, test_id: p.test_id || String(testsRes.tests[0].id) }));
        }
        loadPatientsIfStaff();
      } else if (section === 'radiology') {
        const res = await apiRequest('/api/radiology/orders');
        setRadOrders(res.orders || []);
        loadPatientsIfStaff();
      } else {
        const res = await apiRequest('/api/bloodbank/overview');
        setBloodData(res);
        if (res.groups?.[0]) {
          const gid = String(res.groups[0].id);
          setDonorForm((p) => ({ ...p, blood_group_id: p.blood_group_id || gid }));
          setBagForm((p) => ({ ...p, blood_group_id: p.blood_group_id || gid }));
          setBloodReqForm((p) => ({ ...p, blood_group_id: p.blood_group_id || gid }));
        }
        loadPatientsIfStaff();
      }
    } catch (e: any) {
      onNotify(e.message || `Restricted or unavailable section: ${section}`, 'error');
    }
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    loadSection();
  }, [section, userRole, refreshSignal]);

  const handleDispense = async (rxId: number) => {
    try {
      await apiRequest(`/api/pharmacy/prescriptions/${rxId}/dispense`, { method: 'POST', body: {} });
      onNotify('Prescription dispensed and inventory batch updated atomically.', 'success');
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Dispense failed', 'error');
    }
  };

  const handleCreateLabOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/laboratory/orders', {
        method: 'POST',
        body: {
          patient_id: userRole === 'patient' ? undefined : Number(labOrderForm.patient_id),
          test_id: Number(labOrderForm.test_id),
          priority: labOrderForm.priority,
        },
      });
      onNotify('Laboratory order created.', 'success');
      setOrderLabOpen(false);
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Could not create lab order.', 'error');
    }
  };

  const handleCollectSpecimen = async (orderId: number) => {
    try {
      await apiRequest(`/api/laboratory/orders/${orderId}/specimen`, { method: 'POST', body: { specimen_type: 'Blood' } });
      onNotify('Specimen collected & barcode generated.', 'success');
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Specimen collection failed', 'error');
    }
  };

  const handleStartProcessing = async (orderId: number) => {
    try {
      await apiRequest(`/api/laboratory/orders/${orderId}/processing`, { method: 'PATCH', body: {} });
      onNotify('Order moved to Processing.', 'success');
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Status update failed', 'error');
    }
  };

  const handleSubmitLabResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resultModalOrder) return;
    try {
      let body: any;
      if (resultForm.file) {
        const fd = new FormData();
        fd.append('result_value', resultForm.result_value);
        fd.append('abnormal_flag', resultForm.abnormal_flag);
        fd.append('notes', resultForm.notes);
        fd.append('reportFile', resultForm.file);
        body = fd;
      } else {
        body = {
          result_value: resultForm.result_value,
          abnormal_flag: resultForm.abnormal_flag,
          notes: resultForm.notes,
        };
      }
      await apiRequest(`/api/laboratory/orders/${resultModalOrder.id}/results`, { method: 'POST', body });
      onNotify('Lab result recorded and queued for review.', 'success');
      setResultModalOrder(null);
      setResultForm({ result_value: '', abnormal_flag: 'Normal', notes: '', file: null });
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Failed saving lab results.', 'error');
    }
  };

  const handleReleaseLab = async (orderId: number) => {
    try {
      await apiRequest(`/api/laboratory/orders/${orderId}/release`, { method: 'POST', body: {} });
      onNotify('Lab report verified and released to patient chart.', 'success');
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Release failed', 'error');
    }
  };

  const handleCreateRadOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/radiology/orders', {
        method: 'POST',
        body: {
          patient_id: Number(radOrderForm.patient_id),
          modality: radOrderForm.modality,
          study_name: radOrderForm.study_name,
          clinical_indication: radOrderForm.clinical_indication,
        },
      });
      onNotify('Radiology order created.', 'success');
      setOrderRadOpen(false);
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Radiology order failed.', 'error');
    }
  };

  const handleSubmitRadReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!radReportOrder) return;
    try {
      await apiRequest(`/api/radiology/orders/${radReportOrder.id}/report`, {
        method: 'POST',
        body: radReportForm,
      });
      onNotify('Radiology findings & impression saved.', 'success');
      setRadReportOrder(null);
      setRadReportForm({ findings: '', impression: '', release: true });
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Failed saving radiology report.', 'error');
    }
  };

  const handleBloodAction = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (bloodModal === 'donor') {
        await apiRequest('/api/bloodbank/donors', { method: 'POST', body: { ...donorForm, blood_group_id: Number(donorForm.blood_group_id) } });
        onNotify('Blood donor registered.', 'success');
      } else if (bloodModal === 'bag') {
        await apiRequest('/api/bloodbank/inventory', { method: 'POST', body: { ...bagForm, blood_group_id: Number(bagForm.blood_group_id) } });
        onNotify('Blood unit added to inventory.', 'success');
      } else if (bloodModal === 'request') {
        await apiRequest('/api/bloodbank/requests', {
          method: 'POST',
          body: {
            patient_id: Number(bloodReqForm.patient_id),
            blood_group_id: Number(bloodReqForm.blood_group_id),
            component: bloodReqForm.component,
            units_requested: Number(bloodReqForm.units_requested),
            urgency: bloodReqForm.urgency,
          },
        });
        onNotify('Blood transfusion request logged.', 'success');
      } else if (bloodModal === 'issue' && issueReq) {
        await apiRequest(`/api/bloodbank/requests/${issueReq.id}/issue`, {
          method: 'POST',
          body: { inventory_id: Number(issueForm.inventory_id), compatibility_checked: issueForm.compatibility_checked },
        });
        onNotify('Cross-match verified & blood unit issued.', 'success');
      }
      setBloodModal(null);
      setIssueReq(null);
      loadSection();
    } catch (err: any) {
      onNotify(err.message || 'Blood bank action failed.', 'error');
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const canProcessLab = ['admin', 'lab_staff'].includes(userRole);
  const canOrderDiagnostics = ['admin', 'doctor', 'lab_staff', 'nurse', 'radiologist'].includes(userRole);
  const canReportRad = ['admin', 'radiologist'].includes(userRole);
  const canManageBlood = ['admin', 'bloodbank_staff', 'lab_staff', 'external_coordinator'].includes(userRole);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Pharmacy, Diagnostics &amp; Blood Bank</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">FEFO medicine dispensing, laboratory specimen lifecycle, radiology studies, and compatible blood stock.</p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto">
          {[
            { id: 'pharmacy', label: 'Pharmacy', icon: Pill },
            { id: 'lab', label: 'Laboratory', icon: FlaskConical },
            { id: 'radiology', label: 'Radiology', icon: Scan },
            { id: 'bloodbank', label: 'Blood Bank', icon: Droplets },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setSection(tab.id as any)}
                className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                  section === tab.id ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {section === 'pharmacy' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
            <h3 className="font-bold text-slate-900 dark:text-slate-100 mb-3">Medicine Stock Catalogue</h3>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {medicines.filter((m) => !q || m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q)).map((m) => (
                <div key={m.id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{m.name}</div>
                    <div className="text-slate-500 dark:text-slate-400">{m.sku} · {m.category_name || 'General'} · ${m.unit_price}/{m.unit}</div>
                  </div>
                  <span className={`font-bold ${m.total_quantity <= m.reorder_level ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {m.total_quantity} in stock
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
            <h3 className="font-bold text-slate-900 dark:text-slate-100 mb-3">Prescriptions Queue</h3>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {prescriptions.map((rx) => (
                <div key={rx.id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{rx.prescription_ref} · {rx.patient_name}</div>
                    <div className="text-slate-500 dark:text-slate-400">Prescribed by {rx.doctor_name} · Status: {rx.status}</div>
                  </div>
                  {rx.status !== 'Dispensed' && ['admin', 'pharmacist'].includes(userRole) && (
                    <button
                      onClick={() => handleDispense(rx.id)}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold"
                    >
                      Dispense
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'lab' && (
        <div className="space-y-4">
          {canOrderDiagnostics && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setOrderLabOpen(true)}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Order Lab Test
              </button>
            </div>
          )}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase">
                  <th className="p-4">Order Ref</th>
                  <th className="p-4">Patient</th>
                  <th className="p-4">Diagnostic Test</th>
                  <th className="p-4">Specimen / Result</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {labOrders
                  .filter((o) => !q || String(o.order_ref).toLowerCase().includes(q) || String(o.patient_name).toLowerCase().includes(q) || String(o.test_name).toLowerCase().includes(q))
                  .map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                    <td className="p-4 font-mono text-xs text-blue-600 dark:text-blue-400 font-semibold">{o.order_ref}</td>
                    <td className="p-4 text-xs font-semibold text-slate-900 dark:text-slate-100">{o.patient_name}</td>
                    <td className="p-4 text-xs text-slate-700 dark:text-slate-300">{o.test_name}</td>
                    <td className="p-4 text-xs font-mono text-slate-700 dark:text-slate-300">
                      {o.result_value ? `${o.result_value} (${o.abnormal_flag || 'Normal'})` : o.specimen_code ? `Spec: ${o.specimen_code}` : 'Pending'}
                    </td>
                    <td className="p-4 text-xs font-semibold text-slate-800 dark:text-slate-200">{o.status}</td>
                    <td className="p-4 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canProcessLab && (o.status === 'Ordered' || o.status === 'Scheduled') && (
                          <button onClick={() => handleCollectSpecimen(o.id)} className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1">
                            <TestTube className="w-3 h-3" /> Collect Specimen
                          </button>
                        )}
                        {canProcessLab && o.status === 'Specimen Collected' && (
                          <button onClick={() => handleStartProcessing(o.id)} className="px-2.5 py-1 bg-amber-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1">
                            <Play className="w-3 h-3" /> Process
                          </button>
                        )}
                        {canProcessLab && ['Specimen Collected', 'Processing', 'Ordered'].includes(o.status) && (
                          <button
                            onClick={() => {
                              setResultModalOrder(o);
                              setResultForm({ result_value: o.result_value || '', abnormal_flag: o.abnormal_flag || 'Normal', notes: o.result_notes || '', file: null });
                            }}
                            className="px-2.5 py-1 bg-blue-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <FileUp className="w-3 h-3" /> Enter Result
                          </button>
                        )}
                        {o.status === 'Awaiting Review' && ['admin', 'lab_staff', 'doctor'].includes(userRole) && (
                          <button onClick={() => handleReleaseLab(o.id)} className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Release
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
      )}

      {section === 'radiology' && (
        <div className="space-y-4">
          {canOrderDiagnostics && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setOrderRadOpen(true)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Order Radiology Study
              </button>
            </div>
          )}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase">
                  <th className="p-4">Order Ref</th>
                  <th className="p-4">Patient</th>
                  <th className="p-4">Modality &amp; Study</th>
                  <th className="p-4">Impression</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {radOrders.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                    <td className="p-4 font-mono text-xs text-blue-600 dark:text-blue-400 font-semibold">{r.order_ref}</td>
                    <td className="p-4 text-xs font-semibold text-slate-900 dark:text-slate-100">{r.patient_name}</td>
                    <td className="p-4 text-xs text-slate-700 dark:text-slate-300">{r.modality} · {r.study_name}</td>
                    <td className="p-4 text-xs text-slate-600 dark:text-slate-400">{r.impression || 'Awaiting Radiologist Report'}</td>
                    <td className="p-4 text-xs font-semibold text-slate-800 dark:text-slate-200">{r.status}</td>
                    <td className="p-4 text-right">
                      {canReportRad && r.status !== 'Released' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRadReportOrder(r);
                            setRadReportForm({ findings: r.findings || '', impression: r.impression || '', release: true });
                          }}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-xs font-semibold"
                        >
                          Enter Findings &amp; Release
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'bloodbank' && (
        <div className="space-y-4">
          {canManageBlood && (
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setBloodModal('donor')} className="px-3 py-2 bg-slate-900 dark:bg-slate-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
                <UserPlus className="w-3.5 h-3.5" /> Register Donor
              </button>
              <button type="button" onClick={() => setBloodModal('bag')} className="px-3 py-2 bg-rose-600 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Add Blood Unit
              </button>
              <button type="button" onClick={() => setBloodModal('request')} className="px-3 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
                <Droplets className="w-3.5 h-3.5" /> New Blood Request
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
              <h3 className="font-bold text-slate-900 dark:text-slate-100 mb-3">Available Blood Units</h3>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(bloodData.inventory || []).map((bag: any) => (
                  <div key={bag.id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{bag.bag_code} · {bag.group_name} ({bag.component})</div>
                      <div className="text-slate-500 dark:text-slate-400">Expires {bag.expiry_date}</div>
                    </div>
                    <span className={`font-bold ${bag.status === 'Available' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{bag.status}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
              <h3 className="font-bold text-slate-900 dark:text-slate-100 mb-3">Blood Transfusion Requests</h3>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(bloodData.requests || []).map((req: any) => (
                  <div key={req.id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{req.request_ref} · {req.patient_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{req.group_name} · {req.units_requested} unit(s) · {req.urgency}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-semibold text-blue-700 dark:text-blue-400">{req.status}</span>
                      {canManageBlood && req.status === 'Requested' && (
                        <button
                          type="button"
                          onClick={() => {
                            const compat = (bloodData.inventory || []).find((b: any) => b.status === 'Available' && b.blood_group_id === req.blood_group_id) ||
                              (bloodData.inventory || []).find((b: any) => b.status === 'Available');
                            setIssueReq(req);
                            setIssueForm({ inventory_id: compat ? String(compat.id) : '', compatibility_checked: true });
                            setBloodModal('issue');
                          }}
                          className="px-2.5 py-1 bg-rose-600 text-white rounded-lg font-semibold"
                        >
                          Issue Unit
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Order Lab Modal */}
      {orderLabOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateLabOrder} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Order Laboratory Test</h3>
              <button type="button" onClick={() => setOrderLabOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select required value={labOrderForm.patient_id} onChange={(e) => setLabOrderForm({ ...labOrderForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>)}
            </select>
            <select required value={labOrderForm.test_id} onChange={(e) => setLabOrderForm({ ...labOrderForm, test_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {labTests.map((t) => <option key={t.id} value={t.id}>{t.name} (${t.price})</option>)}
            </select>
            <select value={labOrderForm.priority} onChange={(e) => setLabOrderForm({ ...labOrderForm, priority: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Routine">Routine</option>
              <option value="Urgent">Urgent</option>
            </select>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Create Lab Order</button>
          </form>
        </div>
      )}

      {/* Enter Lab Results Modal */}
      {resultModalOrder && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitLabResult} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Enter Result — {resultModalOrder.order_ref}</h3>
              <button type="button" onClick={() => setResultModalOrder(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <input required placeholder="Observed Value (e.g. 13.8 g/dL)" value={resultForm.result_value} onChange={(e) => setResultForm({ ...resultForm, result_value: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
            <select value={resultForm.abnormal_flag} onChange={(e) => setResultForm({ ...resultForm, abnormal_flag: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Normal">Normal</option>
              <option value="Low">Low</option>
              <option value="High">High</option>
              <option value="Critical">Critical</option>
            </select>
            <textarea rows={2} placeholder="Pathology / Technician Notes" value={resultForm.notes} onChange={(e) => setResultForm({ ...resultForm, notes: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <label className="block">
              <span className="text-slate-500 block mb-1">Attach Report File (Optional PDF/Image)</span>
              <input type="file" accept=".pdf,image/*" onChange={(e) => setResultForm({ ...resultForm, file: e.target.files?.[0] || null })} />
            </label>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Submit Result for Review</button>
          </form>
        </div>
      )}

      {/* Order Radiology Modal */}
      {orderRadOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateRadOrder} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Order Radiology Study</h3>
              <button type="button" onClick={() => setOrderRadOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select required value={radOrderForm.patient_id} onChange={(e) => setRadOrderForm({ ...radOrderForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">Select Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>)}
            </select>
            <select value={radOrderForm.modality} onChange={(e) => setRadOrderForm({ ...radOrderForm, modality: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="X-Ray">X-Ray</option>
              <option value="CT">CT</option>
              <option value="MRI">MRI</option>
              <option value="Ultrasound">Ultrasound</option>
            </select>
            <input required placeholder="Study Name" value={radOrderForm.study_name} onChange={(e) => setRadOrderForm({ ...radOrderForm, study_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <input placeholder="Clinical Indication" value={radOrderForm.clinical_indication} onChange={(e) => setRadOrderForm({ ...radOrderForm, clinical_indication: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2.5 bg-indigo-600 text-white rounded-xl font-semibold">Create Order</button>
          </form>
        </div>
      )}

      {/* Radiology Report Modal */}
      {radReportOrder && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitRadReport} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Radiology Report — {radReportOrder.order_ref}</h3>
              <button type="button" onClick={() => setRadReportOrder(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <textarea required rows={3} placeholder="Radiological Findings *" value={radReportForm.findings} onChange={(e) => setRadReportForm({ ...radReportForm, findings: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <textarea required rows={2} placeholder="Clinical Impression *" value={radReportForm.impression} onChange={(e) => setRadReportForm({ ...radReportForm, impression: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={radReportForm.release} onChange={(e) => setRadReportForm({ ...radReportForm, release: e.target.checked })} />
              <span>Release immediately to patient &amp; attending physician</span>
            </label>
            <button type="submit" className="w-full py-2.5 bg-emerald-600 text-white rounded-xl font-semibold">Save &amp; Release Report</button>
          </form>
        </div>
      )}

      {/* Blood Bank Modal */}
      {bloodModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleBloodAction} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">
                {bloodModal === 'donor' ? 'Register Blood Donor' : bloodModal === 'bag' ? 'Add Blood Unit' : bloodModal === 'request' ? 'Request Blood Transfusion' : `Issue Blood Unit — ${issueReq?.request_ref}`}
              </h3>
              <button type="button" onClick={() => setBloodModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>

            {bloodModal === 'donor' && (
              <>
                <input required placeholder="Donor Full Name *" value={donorForm.full_name} onChange={(e) => setDonorForm({ ...donorForm, full_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                <select value={donorForm.blood_group_id} onChange={(e) => setDonorForm({ ...donorForm, blood_group_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  {(bloodData.groups || []).map((g: any) => <option key={g.id} value={g.id}>{g.group_name}</option>)}
                </select>
                <input required placeholder="Phone *" value={donorForm.phone} onChange={(e) => setDonorForm({ ...donorForm, phone: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </>
            )}

            {bloodModal === 'bag' && (
              <>
                <select value={bagForm.blood_group_id} onChange={(e) => setBagForm({ ...bagForm, blood_group_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  {(bloodData.groups || []).map((g: any) => <option key={g.id} value={g.id}>{g.group_name}</option>)}
                </select>
                <select value={bagForm.component} onChange={(e) => setBagForm({ ...bagForm, component: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <option value="Whole Blood">Whole Blood</option>
                  <option value="Packed RBC">Packed RBC</option>
                  <option value="Fresh Frozen Plasma">Fresh Frozen Plasma</option>
                  <option value="Platelets">Platelets</option>
                </select>
                <input required type="date" value={bagForm.expiry_date} onChange={(e) => setBagForm({ ...bagForm, expiry_date: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </>
            )}

            {bloodModal === 'request' && (
              <>
                <select required value={bloodReqForm.patient_id} onChange={(e) => setBloodReqForm({ ...bloodReqForm, patient_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <option value="">Select Patient...</option>
                  {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>)}
                </select>
                <select value={bloodReqForm.blood_group_id} onChange={(e) => setBloodReqForm({ ...bloodReqForm, blood_group_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  {(bloodData.groups || []).map((g: any) => <option key={g.id} value={g.id}>{g.group_name}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={1} max={10} value={bloodReqForm.units_requested} onChange={(e) => setBloodReqForm({ ...bloodReqForm, units_requested: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                  <select value={bloodReqForm.urgency} onChange={(e) => setBloodReqForm({ ...bloodReqForm, urgency: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                    <option value="Routine">Routine</option>
                    <option value="Urgent">Urgent</option>
                    <option value="Emergency">Emergency</option>
                  </select>
                </div>
              </>
            )}

            {bloodModal === 'issue' && (
              <>
                <select required value={issueForm.inventory_id} onChange={(e) => setIssueForm({ ...issueForm, inventory_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <option value="">Select Compatible Unit...</option>
                  {(bloodData.inventory || []).filter((b: any) => b.status === 'Available').map((b: any) => (
                    <option key={b.id} value={b.id}>{b.bag_code} · {b.group_name} ({b.component}) · Exp {b.expiry_date}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  <input required type="checkbox" checked={issueForm.compatibility_checked} onChange={(e) => setIssueForm({ ...issueForm, compatibility_checked: e.target.checked })} />
                  <span>Cross-match and compatibility verified</span>
                </label>
              </>
            )}

            <button type="submit" className="w-full py-2.5 bg-rose-600 text-white rounded-xl font-semibold">Confirm</button>
          </form>
        </div>
      )}
    </div>
  );
};
