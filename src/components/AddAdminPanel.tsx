import React, { useEffect, useState } from 'react';
import { Shield, UserPlus, CheckCircle2, AlertCircle, Building2, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';
import { evaluatePasswordStrength } from '../lib/passwordValidation';

interface AddAdminPanelProps {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
  onDataChanged: () => void;
}

export const AddAdminPanel: React.FC<AddAdminPanelProps> = ({ onNotify, refreshSignal, onDataChanged }) => {
  const [admins, setAdmins] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    department_id: '',
    designation: 'Hospital Administrator',
    password: '',
    confirm_password: '',
  });

  const loadAdmins = async () => {
    try {
      const [memRes, ovRes] = await Promise.all([
        apiRequest('/api/admin/members?role=admin'),
        apiRequest('/api/admin/overview'),
      ]);
      setAdmins(memRes.members || []);
      const depts = ovRes.departments || [];
      setDepartments(depts);
      setForm((prev) => ({
        ...prev,
        department_id: prev.department_id || String(depts.find((d: any) => d.name === 'Administration')?.id || depts[0]?.id || ''),
      }));
    } catch (err: any) {
      onNotify(err.message || 'Could not load administrator accounts.', 'error');
    }
  };

  useEffect(() => {
    loadAdmins();
  }, [refreshSignal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (form.password !== form.confirm_password) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    if (form.password.length < 8 || !/\d/.test(form.password)) {
      setErrorMsg('Password must be at least 8 characters and include at least one number.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest('/api/admin/admins', {
        method: 'POST',
        body: {
          full_name: form.full_name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          department_id: form.department_id ? Number(form.department_id) : null,
          designation: form.designation.trim() || 'Hospital Administrator',
          password: form.password,
        },
      });
      const msg = res.message || `Administrator ${form.full_name.trim()} created.`;
      setSuccessMsg(msg);
      onNotify(msg, 'success');
      setForm((prev) => ({
        ...prev,
        full_name: '',
        email: '',
        phone: '',
        password: '',
        confirm_password: '',
      }));
      loadAdmins();
      onDataChanged();
    } catch (err: any) {
      const msg = err.message || 'Failed creating administrator account.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Create Admin</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Only authenticated administrators can provision new Admin accounts. Public admin self-registration is blocked.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 dark:border dark:border-slate-700 text-white text-xs font-semibold">
          <Shield className="w-4 h-4 text-emerald-400" /> Admin-Only Provisioning
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <form onSubmit={handleSubmit} className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <UserPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Create New Admin Account</h3>
          </div>

          {errorMsg && (
            <div role="alert" className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 rounded-xl text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Full Name *</label>
            <input
              required
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              placeholder="e.g. Dr. Evelyn Carter"
              className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Admin Email *</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="new.admin@hospital.org"
                className="w-full pl-9 pr-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Mobile Number</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+1-555-0199"
                className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Department</label>
              <div className="relative">
                <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={form.department_id}
                  onChange={(e) => setForm({ ...form, department_id: e.target.value })}
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl text-sm font-semibold"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Designation</label>
            <input
              value={form.designation}
              onChange={(e) => setForm({ ...form, designation: e.target.value })}
              placeholder="Hospital Administrator"
              className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Password *</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  required
                  type={showPass ? 'text' : 'password'}
                  minLength={8}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="8+ chars, 1 number"
                  aria-invalid={form.password.length > 0 && !evaluatePasswordStrength(form.password).meetsRequirements}
                  className="w-full pl-9 pr-9 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Confirm Password *</label>
              <input
                required
                type={showPass ? 'text' : 'password'}
                minLength={8}
                value={form.confirm_password}
                onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
                placeholder="Confirm password"
                aria-invalid={form.confirm_password.length > 0 && form.password !== form.confirm_password}
                className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-sm"
              />
            </div>
          </div>

          <PasswordStrengthMeter password={form.password} confirmPassword={form.confirm_password} compact />

          <button
            disabled={busy}
            type="submit"
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-colors"
          >
            {busy ? 'Creating Admin...' : 'Create Admin Account'}
          </button>
        </form>

        <div className="lg:col-span-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Active &amp; Provisioned Administrators ({admins.length})</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">All system administrator accounts with full HMS dashboard access.</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-4">Admin ID</th>
                  <th className="p-4">Name &amp; Email</th>
                  <th className="p-4">Department</th>
                  <th className="p-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {admins.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                    <td className="p-4 font-mono font-bold text-blue-700 dark:text-blue-400">{a.user_code}</td>
                    <td className="p-4">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{a.full_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{a.email}</div>
                    </td>
                    <td className="p-4 text-slate-700 dark:text-slate-300">{a.department_name || 'Administration'}</td>
                    <td className="p-4">
                      <span className={`font-semibold ${a.account_status === 'Active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                        {a.account_status}
                      </span>
                    </td>
                  </tr>
                ))}
                {admins.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-slate-400 dark:text-slate-500">No administrator accounts found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
