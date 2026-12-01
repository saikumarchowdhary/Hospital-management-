import React, { useEffect, useMemo, useState } from 'react';
import { Wrench, Plus, Edit3, Trash2, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface EquipmentInventoryPanelProps {
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal?: number;
}

export const EquipmentInventoryPanel: React.FC<EquipmentInventoryPanelProps> = ({
  userRole,
  onNotify,
  refreshSignal = 0,
}) => {
  const [equipment, setEquipment] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<'All' | 'Operational' | 'Maintenance' | 'Out of Service'>('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState({
    asset_code: '',
    name: '',
    category: 'Diagnostic',
    location: '',
    status: 'Operational',
    last_service_date: new Date().toISOString().slice(0, 10),
    next_service_date: '',
    notes: '',
  });

  const isAdmin = userRole === 'admin';

  const loadEquipment = async () => {
    try {
      const res = await apiRequest<{ equipment: any[] }>('/api/admin/equipment');
      setEquipment(res.equipment || []);
    } catch (err: any) {
      onNotify(err.message || 'Could not load medical equipment inventory.', 'error');
    }
  };

  useEffect(() => {
    loadEquipment();
  }, [refreshSignal]);

  const filtered = useMemo(() => {
    if (statusFilter === 'All') return equipment;
    return equipment.filter((e) => e.status === statusFilter);
  }, [equipment, statusFilter]);

  const counts = useMemo(
    () => ({
      total: equipment.length,
      operational: equipment.filter((e) => e.status === 'Operational').length,
      maintenance: equipment.filter((e) => e.status === 'Maintenance').length,
      out: equipment.filter((e) => e.status === 'Out of Service').length,
    }),
    [equipment]
  );

  const openAdd = () => {
    setEditing(null);
    setForm({
      asset_code: `EQ-${String(Date.now()).slice(-4)}`,
      name: '',
      category: 'Diagnostic',
      location: 'Main Building',
      status: 'Operational',
      last_service_date: new Date().toISOString().slice(0, 10),
      next_service_date: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (item: any) => {
    setEditing(item);
    setForm({
      asset_code: item.asset_code || '',
      name: item.name || '',
      category: item.category || 'Diagnostic',
      location: item.location || '',
      status: item.status || 'Operational',
      last_service_date: item.last_service_date || '',
      next_service_date: item.next_service_date || '',
      notes: item.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/admin/equipment/${editing.id}`, { method: 'PATCH', body: form });
        onNotify('Equipment record updated.', 'success');
      } else {
        await apiRequest('/api/admin/equipment', { method: 'POST', body: form });
        onNotify('Medical equipment added to inventory.', 'success');
      }
      setModalOpen(false);
      loadEquipment();
    } catch (err: any) {
      onNotify(err.message || 'Equipment save failed.', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/admin/equipment/${id}`, { method: 'DELETE' });
      onNotify('Equipment record removed.', 'success');
      loadEquipment();
    } catch (err: any) {
      onNotify(err.message || 'Could not remove equipment.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Medical Equipment &amp; Biomedical Assets</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Track diagnostic scanners, ICU ventilators, monitors, calibration schedules, and biomedical maintenance status.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={openAdd}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" /> Add Medical Equipment
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Assets', value: counts.total, filter: 'All' },
          { label: 'Operational', value: counts.operational, filter: 'Operational' },
          { label: 'Maintenance Due', value: counts.maintenance, filter: 'Maintenance' },
          { label: 'Out of Service', value: counts.out, filter: 'Out of Service' },
        ].map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => setStatusFilter(c.filter as any)}
            className={`text-left p-4 rounded-2xl border transition-all ${
              statusFilter === c.filter
                ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-500'
                : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
            }`}
          >
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">{c.label}</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">{c.value}</div>
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
              <th className="p-3.5">Asset Code</th>
              <th className="p-3.5">Equipment Name</th>
              <th className="p-3.5">Department &amp; Location</th>
              <th className="p-3.5">Service Dates</th>
              <th className="p-3.5">Status</th>
              {isAdmin && <th className="p-3.5 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {filtered.map((item) => (
              <tr key={item.id}>
                <td className="p-3.5 font-mono">
                  <div className="font-bold text-blue-600 dark:text-blue-400">{item.asset_code}</div>
                  <div className="text-[11px] text-slate-500">{item.category || 'Diagnostic'}</div>
                </td>
                <td className="p-3.5">
                  <div className="font-bold text-slate-900 dark:text-slate-100">{item.name}</div>
                  <div className="text-[11px] text-slate-500">{item.notes || 'Registered medical asset'}</div>
                </td>
                <td className="p-3.5 text-slate-700 dark:text-slate-300">
                  <div>{item.department_name || 'General'}</div>
                  <div className="text-[11px] text-slate-500">{item.location || '—'}</div>
                </td>
                <td className="p-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  <div>Last: {item.last_service_date || '—'}</div>
                  <div>Due: {item.next_service_date || '—'}</div>
                </td>
                <td className="p-3.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                      item.status === 'Operational'
                        ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : item.status === 'Maintenance'
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {item.status === 'Operational' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : item.status === 'Maintenance' ? (
                      <AlertTriangle className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    {item.status}
                  </span>
                </td>
                {isAdmin && (
                  <td className="p-3.5 text-right space-x-1.5">
                    <button type="button" onClick={() => openEdit(item)} className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg font-semibold inline-flex items-center gap-1">
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button type="button" onClick={() => handleDelete(item.id)} className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 rounded-lg font-semibold inline-flex items-center gap-1">
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-blue-600" />
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                {editing ? 'Update Equipment Asset' : 'Register Medical Equipment'}
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input required disabled={Boolean(editing)} placeholder="Asset Code (e.g. EQ-MRI-002) *" value={form.asset_code} onChange={(e) => setForm({ ...form, asset_code: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono" />
              <input required placeholder="Equipment Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="Location / Room" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Last Serviced</label>
                <input type="date" value={form.last_service_date} onChange={(e) => setForm({ ...form, last_service_date: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Next Service Due</label>
                <input type="date" value={form.next_service_date} onChange={(e) => setForm({ ...form, next_service_date: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </div>
            </div>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">
              <option value="Operational">Operational</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Out of Service">Out of Service</option>
            </select>
            <textarea rows={2} placeholder="Maintenance / Calibration notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-xl font-semibold">Save Equipment</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
