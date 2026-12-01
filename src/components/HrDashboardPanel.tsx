import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Briefcase,
  Users,
  Calendar,
  FileText,
  Award,
  BarChart3,
  Plus,
  Search,
  Eye,
  Download,
  Upload,
  CheckCircle2,
  Edit3,
  X,
  Building2,
  Clock,
  CalendarDays,
  Stethoscope,
  DollarSign,
  Megaphone,
  Shield,
  ArrowLeftRight,
  UserCheck,
  UserX,
} from 'lucide-react';
import { apiRequest, getAccessToken } from '../lib/api';
import { DepartmentalCapacityPanel } from './DepartmentalCapacityPanel';

export type HrSubTab =
  | 'overview'
  | 'employees'
  | 'departments'
  | 'capacity_analysis'
  | 'attendance'
  | 'leaves'
  | 'shifts'
  | 'doctor_availability'
  | 'payroll'
  | 'vacancies'
  | 'candidates'
  | 'interviews'
  | 'offers'
  | 'announcements'
  | 'reports'
  | 'audit';

interface Props {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
  initialSubTab?: HrSubTab;
}

export const HrDashboardPanel: React.FC<Props> = ({ onNotify, refreshSignal, initialSubTab = 'overview' }) => {
  const [subTab, setSubTab] = useState<HrSubTab>(initialSubTab);

  const [dash, setDash] = useState<any>(null);
  const [employeesData, setEmployeesData] = useState<any>({
    employees: [],
    leaves: [],
    payroll: [],
    attendance: [],
    staffRoles: [],
    departments: [],
    branches: [],
  });
  const [departmentsList, setDepartmentsList] = useState<any[]>([]);
  const [attendanceMonth, setAttendanceMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [attendanceEmpFilter, setAttendanceEmpFilter] = useState<string>('all');
  const [attendanceData, setAttendanceData] = useState<{ attendance: any[]; monthlySummary: any[] }>({
    attendance: [],
    monthlySummary: [],
  });
  const [leavesData, setLeavesData] = useState<{ leaves: any[]; balances: any[]; leaveTypes: any[] }>({
    leaves: [],
    balances: [],
    leaveTypes: [],
  });
  const [shiftsList, setShiftsList] = useState<any[]>([]);
  const [doctorsAvail, setDoctorsAvail] = useState<any[]>([]);
  const [payrollPeriod, setPayrollPeriod] = useState<string>(new Date().toISOString().slice(0, 7));
  const [payrollRecords, setPayrollRecords] = useState<any[]>([]);
  const [payrollStructures, setPayrollStructures] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const [vacancies, setVacancies] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);
  const [interviews, setInterviews] = useState<any[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  const [reportsData, setReportsData] = useState<any>(null);

  const [empQuery, setEmpQuery] = useState('');
  const [empDeptFilter, setEmpDeptFilter] = useState('all');
  const [empRoleFilter, setEmpRoleFilter] = useState('all');
  const [appStatusFilter, setAppStatusFilter] = useState('all');
  const [empPage, setEmpPage] = useState(1);
  const [appPage, setAppPage] = useState(1);
  const HR_PAGE_SIZE = 10;
  const [confirmCloseVac, setConfirmCloseVac] = useState<any>(null);

  // Employee Modals
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<any>(null);
  const [empForm, setEmpForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    role_id: '',
    department_id: '',
    branch_id: '1',
    designation: 'Staff Nurse',
    employment_type: 'Full-Time',
    qualification: '',
    shift: 'Day',
    joining_date: new Date().toISOString().slice(0, 10),
    employee_code: '',
    base_salary: '5000',
    employment_status: 'Active',
    license_number: '',
    emergency_contact: '',
    password: '',
  });
  const [empProfileModal, setEmpProfileModal] = useState<any>(null);
  const [empDocFile, setEmpDocFile] = useState<File | null>(null);
  const [empDocTitle, setEmpDocTitle] = useState('');
  const [empDocType, setEmpDocType] = useState('Contract');

  // Department Modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<any>(null);
  const [deptForm, setDeptForm] = useState({
    name: '',
    code: '',
    branch_id: '1',
    category: 'clinical',
    description: '',
    head_user_id: '',
  });

  // Attendance Modals
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attForm, setAttForm] = useState({
    employee_id: '',
    attendance_date: new Date().toISOString().slice(0, 10),
    status: 'Present',
    check_in: '09:00',
    check_out: '17:00',
  });
  const [attCorrectModal, setAttCorrectModal] = useState<any>(null);
  const [attCorrectForm, setAttCorrectForm] = useState({
    status: 'Present',
    check_in: '09:00',
    check_out: '17:00',
    reason: '',
  });

  // Leave Request Modal & Calendar Month
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveCalendarMonth, setLeaveCalendarMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [leaveForm, setLeaveForm] = useState({
    employee_id: '',
    leave_type: 'Casual',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date().toISOString().slice(0, 10),
    reason: '',
  });

  // Shift Modals
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftDeptFilter, setShiftDeptFilter] = useState('all');
  const [shiftForm, setShiftForm] = useState({
    employee_id: '',
    department_id: '',
    shift_date: new Date().toISOString().slice(0, 10),
    start_time: '08:00',
    end_time: '16:00',
    shift_name: 'Morning Shift',
    notes: '',
  });
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [swapForm, setSwapForm] = useState({ shift_a_id: '', shift_b_id: '' });

  // Payroll Structure Modal
  const [structModal, setStructModal] = useState<any>(null);
  const [structForm, setStructForm] = useState({
    basic_salary: '5000',
    hra_allowance: '500',
    medical_allowance: '200',
    transport_allowance: '150',
    tax_rate: '10',
    other_deductions: '0',
  });

  // Announcement Form
  const [noticeForm, setNoticeForm] = useState({
    title: '',
    body: '',
    priority: 'Normal',
    department_id: '',
  });

  // Vacancy Modal & Applicants Modal
  const [vacModalOpen, setVacModalOpen] = useState(false);
  const [editingVac, setEditingVac] = useState<any>(null);
  const [vacForm, setVacForm] = useState({
    title: '',
    department_id: '',
    branch_id: '1',
    location: 'Main Campus',
    employment_type: 'Full-Time',
    positions: '1',
    required_experience: '',
    required_qualifications: '',
    description: '',
    opening_date: new Date().toISOString().slice(0, 10),
    closing_date: '',
    status: 'Published',
  });
  const [vacApplicantsModal, setVacApplicantsModal] = useState<{ vacancy: any; applicants: any[] } | null>(null);

  // Candidate Detail / Reject / Schedule Interview / Feedback / Issue Offer Modals
  const [appDetailModal, setAppDetailModal] = useState<any>(null);
  const [rejectModal, setRejectModal] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [schedModal, setSchedModal] = useState<any>(null);
  const [schedForm, setSchedForm] = useState({
    scheduled_at: `${new Date(Date.now() + 86400000).toISOString().slice(0, 10)} 11:00`,
    interviewer_name: '',
    interviewer_user_id: '',
    mode: 'In-Person',
    notes: '',
  });
  const [feedbackModal, setFeedbackModal] = useState<any>(null);
  const [feedbackForm, setFeedbackForm] = useState({ feedback: '', rating: '5', outcome: 'Passed' });
  const [offerModal, setOfferModal] = useState<any>(null);
  const [offerForm, setOfferForm] = useState({
    offered_salary: '5500',
    joining_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    employment_type: 'Full-Time',
    notes: '',
  });
  const [offerLetterFile, setOfferLetterFile] = useState<File | null>(null);

  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; mime: string } | null>(null);

  const loadAll = async () => {
    try {
      const attUrl = `/api/hr/attendance?month=${encodeURIComponent(attendanceMonth)}${
        attendanceEmpFilter !== 'all' ? `&employee_id=${encodeURIComponent(attendanceEmpFilter)}` : ''
      }`;
      const [
        dRes,
        eRes,
        deptRes,
        attRes,
        lvRes,
        shRes,
        docAvailRes,
        prRes,
        stRes,
        annRes,
        vRes,
        aRes,
        iRes,
        oRes,
        rRes,
        alRes,
      ] = await Promise.all([
        apiRequest('/api/hr/dashboard'),
        apiRequest('/api/hr/employees'),
        apiRequest('/api/hr/departments').catch(() => ({ departments: [] })),
        apiRequest(attUrl).catch(() => ({ attendance: [], monthlySummary: [] })),
        apiRequest('/api/hr/leaves').catch(() => ({ leaves: [], balances: [], leaveTypes: [] })),
        apiRequest('/api/hr/shifts').catch(() => ({ shifts: [] })),
        apiRequest('/api/hr/doctors-availability').catch(() => ({ doctors: [] })),
        apiRequest('/api/hr/payroll').catch(() => ({ payroll: [] })),
        apiRequest('/api/hr/payroll/structures').catch(() => ({ structures: [] })),
        apiRequest('/api/hr/announcements').catch(() => ({ announcements: [] })),
        apiRequest('/api/hr/vacancies'),
        apiRequest('/api/hr/applications'),
        apiRequest('/api/hr/interviews'),
        apiRequest('/api/hr/offers'),
        apiRequest('/api/hr/reports'),
        apiRequest('/api/hr/audit-logs').catch(() => ({ logs: [] })),
      ]);
      setDash(dRes);
      setEmployeesData(eRes);
      setDepartmentsList(deptRes.departments || []);
      setAttendanceData({ attendance: attRes.attendance || [], monthlySummary: attRes.monthlySummary || [] });
      setLeavesData({ leaves: lvRes.leaves || [], balances: lvRes.balances || [], leaveTypes: lvRes.leaveTypes || [] });
      setShiftsList(shRes.shifts || []);
      setDoctorsAvail(docAvailRes.doctors || []);
      setPayrollRecords(prRes.payroll || []);
      setPayrollStructures(stRes.structures || []);
      setAnnouncements(annRes.announcements || []);
      setVacancies(vRes.vacancies || []);
      setApplications(aRes.applications || []);
      setInterviews(iRes.interviews || []);
      setOffers(oRes.offers || []);
      setReportsData(rRes);
      setAuditLogs(alRes.logs || []);
    } catch (err: any) {
      onNotify(err.message || 'Unable to load HR workspace.', 'error');
    }
  };

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    loadAll();
  }, [refreshSignal, attendanceMonth, attendanceEmpFilter]);

  const openAttachment = async (attachmentId: number, title: string, download = false) => {
    try {
      const token = getAccessToken();
      const res = await fetch(`/api/admin/attachments/${attachmentId}`, {
        credentials: 'include',
        headers: { 'X-Requested-With': 'MediCore-HMS', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) throw new Error(`Could not fetch file (${res.status})`);
      const mime = res.headers.get('content-type') || '';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement('a');
        a.href = url;
        a.download = title;
        a.click();
      } else {
        setPreviewDoc({ title, url, mime });
      }
    } catch (err: any) {
      onNotify(err.message || 'Could not open document.', 'error');
    }
  };

  const downloadHrEmployeeDoc = async (docId: number, title: string) => {
    try {
      const token = getAccessToken();
      const res = await fetch(`/api/hr/documents/${docId}/download`, {
        credentials: 'include',
        headers: { 'X-Requested-With': 'MediCore-HMS', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) throw new Error(`Could not download document (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = title;
      a.click();
    } catch (err: any) {
      onNotify(err.message || 'Document download failed.', 'error');
    }
  };

  const filteredEmployees = useMemo(() => {
    const q = empQuery.trim().toLowerCase();
    return (employeesData.employees || []).filter((e: any) => {
      const matchesDept = empDeptFilter === 'all' || String(e.department_id || '') === empDeptFilter;
      if (!matchesDept) return false;
      const matchesRole = empRoleFilter === 'all' || String(e.role || '') === empRoleFilter;
      if (!matchesRole) return false;
      if (!q) return true;
      return `${e.full_name} ${e.employee_code} ${e.email} ${e.role_name || ''} ${e.department_name || ''} ${e.designation}`.toLowerCase().includes(q);
    });
  }, [employeesData.employees, empQuery, empDeptFilter, empRoleFilter]);

  const filteredApplications = useMemo(() => {
    return applications.filter((a) => appStatusFilter === 'all' || a.status === appStatusFilter);
  }, [applications, appStatusFilter]);

  const filteredShifts = useMemo(() => {
    return shiftsList.filter((s) => shiftDeptFilter === 'all' || String(s.department_id || '') === shiftDeptFilter);
  }, [shiftsList, shiftDeptFilter]);

  useEffect(() => {
    setEmpPage(1);
  }, [empQuery, empDeptFilter, empRoleFilter]);

  useEffect(() => {
    setAppPage(1);
  }, [appStatusFilter]);

  const empTotalPages = Math.max(1, Math.ceil(filteredEmployees.length / HR_PAGE_SIZE));
  const pagedEmployees = useMemo(
    () => filteredEmployees.slice((empPage - 1) * HR_PAGE_SIZE, empPage * HR_PAGE_SIZE),
    [filteredEmployees, empPage]
  );

  const appTotalPages = Math.max(1, Math.ceil(filteredApplications.length / HR_PAGE_SIZE));
  const pagedApplications = useMemo(
    () => filteredApplications.slice((appPage - 1) * HR_PAGE_SIZE, appPage * HR_PAGE_SIZE),
    [filteredApplications, appPage]
  );

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingEmp) {
        await apiRequest(`/api/hr/employees/${editingEmp.id}`, {
          method: 'PATCH',
          body: {
            full_name: empForm.full_name,
            phone: empForm.phone,
            department_id: empForm.department_id ? Number(empForm.department_id) : null,
            branch_id: Number(empForm.branch_id),
            designation: empForm.designation,
            employment_type: empForm.employment_type,
            qualification: empForm.qualification,
            shift: empForm.shift,
            joining_date: empForm.joining_date,
            employment_status: empForm.employment_status,
            base_salary: Number(empForm.base_salary),
            license_number: empForm.license_number.trim() || null,
            emergency_contact: empForm.emergency_contact.trim() || null,
          },
        });
        onNotify(`Updated employee ${empForm.full_name}.`, 'success');
      } else {
        await apiRequest('/api/hr/employees', {
          method: 'POST',
          body: {
            ...empForm,
            role_id: Number(empForm.role_id),
            department_id: empForm.department_id ? Number(empForm.department_id) : null,
            branch_id: Number(empForm.branch_id),
            base_salary: Number(empForm.base_salary),
            license_number: empForm.license_number.trim() || null,
            emergency_contact: empForm.emergency_contact.trim() || null,
          },
        });
        onNotify(`Added employee ${empForm.full_name}.`, 'success');
      }
      setEmpModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not save employee.', 'error');
    }
  };

  const handleToggleEmpStatus = async (emp: any) => {
    try {
      const endpoint = emp.employment_status === 'Active' ? 'deactivate' : 'activate';
      await apiRequest(`/api/hr/employees/${emp.id}/${endpoint}`, { method: 'POST', body: {} });
      onNotify(`${emp.full_name} ${endpoint}d.`, 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Failed updating employee status.', 'error');
    }
  };

  const openEmpProfile = async (empId: number) => {
    try {
      const res = await apiRequest(`/api/hr/employees/${empId}`);
      setEmpProfileModal(res);
    } catch (err: any) {
      onNotify(err.message || 'Could not load employee profile.', 'error');
    }
  };

  const handleUploadEmpDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empProfileModal?.employee?.id || !empDocFile) return;
    try {
      const fd = new FormData();
      fd.append('title', empDocTitle.trim() || empDocFile.name);
      fd.append('doc_type', empDocType);
      fd.append('document', empDocFile);
      await apiRequest(`/api/hr/employees/${empProfileModal.employee.id}/documents`, { method: 'POST', body: fd });
      onNotify('Employee document uploaded.', 'success');
      setEmpDocFile(null);
      setEmpDocTitle('');
      openEmpProfile(empProfileModal.employee.id);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Document upload failed.', 'error');
    }
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: deptForm.name.trim(),
        code: deptForm.code.trim() || undefined,
        branch_id: Number(deptForm.branch_id) || 1,
        category: deptForm.category,
        description: deptForm.description.trim(),
        head_user_id: deptForm.head_user_id ? Number(deptForm.head_user_id) : null,
      };
      if (editingDept) {
        await apiRequest(`/api/hr/departments/${editingDept.id}`, { method: 'PATCH', body: payload });
        onNotify(`Updated department ${payload.name}.`, 'success');
      } else {
        await apiRequest('/api/hr/departments', { method: 'POST', body: payload });
        onNotify(`Created department ${payload.name}.`, 'success');
      }
      setDeptModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not save department.', 'error');
    }
  };

  const handleRecordAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/hr/attendance', {
        method: 'POST',
        body: {
          ...attForm,
          employee_id: Number(attForm.employee_id),
        },
      });
      onNotify('Attendance recorded.', 'success');
      setAttModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not record attendance.', 'error');
    }
  };

  const handleCheckIn = async (employeeId?: number) => {
    try {
      await apiRequest('/api/hr/attendance/check-in', {
        method: 'POST',
        body: employeeId ? { employee_id: employeeId } : {},
      });
      onNotify('Check-in logged.', 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Check-in failed.', 'error');
    }
  };

  const handleCheckOut = async (employeeId?: number) => {
    try {
      await apiRequest('/api/hr/attendance/check-out', {
        method: 'POST',
        body: employeeId ? { employee_id: employeeId } : {},
      });
      onNotify('Check-out logged.', 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Check-out failed.', 'error');
    }
  };

  const handleCorrectAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attCorrectModal) return;
    if (!attCorrectForm.reason.trim()) {
      onNotify('A correction reason is required.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/hr/attendance/${attCorrectModal.id}`, {
        method: 'PATCH',
        body: {
          status: attCorrectForm.status,
          check_in: attCorrectForm.check_in,
          check_out: attCorrectForm.check_out,
          reason: attCorrectForm.reason.trim(),
        },
      });
      onNotify('Attendance correction saved with audit trail.', 'success');
      setAttCorrectModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Attendance correction failed.', 'error');
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/hr/leaves', {
        method: 'POST',
        body: {
          employee_id: leaveForm.employee_id ? Number(leaveForm.employee_id) : undefined,
          leave_type: leaveForm.leave_type,
          start_date: leaveForm.start_date,
          end_date: leaveForm.end_date,
          reason: leaveForm.reason.trim(),
        },
      });
      onNotify('Leave request submitted.', 'success');
      setLeaveModalOpen(false);
      setLeaveForm((f) => ({ ...f, reason: '' }));
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Leave submission failed.', 'error');
    }
  };

  const handleLeaveAction = async (leaveId: number, status: 'Approved' | 'Rejected') => {
    try {
      const res = await apiRequest(`/api/hr/leaves/${leaveId}`, { method: 'PATCH', body: { status } });
      const blockedMsg = res.blockedSlotsCount ? ` (${res.blockedSlotsCount} doctor appointment slot(s) blocked)` : '';
      onNotify(`Leave request ${status.toLowerCase()}${blockedMsg}.`, 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Leave action failed.', 'error');
    }
  };

  const handleCreateShift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/hr/shifts', {
        method: 'POST',
        body: {
          employee_id: Number(shiftForm.employee_id),
          department_id: shiftForm.department_id ? Number(shiftForm.department_id) : undefined,
          shift_date: shiftForm.shift_date,
          start_time: shiftForm.start_time,
          end_time: shiftForm.end_time,
          shift_name: shiftForm.shift_name,
          notes: shiftForm.notes,
        },
      });
      onNotify('Shift assigned.', 'success');
      setShiftModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not assign shift.', 'error');
    }
  };

  const handleSwapShifts = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/hr/shifts/swap', {
        method: 'POST',
        body: { shift_a_id: Number(swapForm.shift_a_id), shift_b_id: Number(swapForm.shift_b_id) },
      });
      onNotify('Shifts swapped cleanly.', 'success');
      setSwapModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Shift swap failed.', 'error');
    }
  };

  const handleDeleteShift = async (sid: number) => {
    try {
      await apiRequest(`/api/hr/shifts/${sid}`, { method: 'DELETE' });
      onNotify('Shift removed.', 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not delete shift.', 'error');
    }
  };

  const handleSavePayrollStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!structModal) return;
    try {
      await apiRequest(`/api/hr/payroll/structures/${structModal.employee_id}`, {
        method: 'PUT',
        body: {
          basic_salary: Number(structForm.basic_salary),
          hra_allowance: Number(structForm.hra_allowance),
          medical_allowance: Number(structForm.medical_allowance),
          transport_allowance: Number(structForm.transport_allowance),
          tax_rate: Number(structForm.tax_rate),
          other_deductions: Number(structForm.other_deductions),
        },
      });
      onNotify(`Saved salary structure for ${structModal.employee_name}.`, 'success');
      setStructModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not update salary structure.', 'error');
    }
  };

  const handleRunPayroll = async () => {
    try {
      const res = await apiRequest('/api/hr/payroll/run', { method: 'POST', body: { pay_period: payrollPeriod } });
      onNotify(res.message || 'Payroll run completed.', 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Payroll run failed.', 'error');
    }
  };

  const downloadPayslipPdf = async (payrollRow: any) => {
    try {
      const res = await apiRequest(`/api/hr/payroll/${payrollRow.id}/payslip`);
      const p = res.payslip || payrollRow;
      const doc = new jsPDF();
      doc.setFontSize(16);
      doc.text('CareLine HMS — Employee Payslip', 14, 18);
      doc.setFontSize(10);
      doc.text(`Payslip Ref: ${p.payslip_ref || `PS-${p.pay_period}-${p.employee_id}`}`, 14, 26);
      doc.text(`Pay Period: ${p.pay_period}`, 14, 32);
      doc.text(`Employee: ${p.employee_name} (${p.employee_code})`, 14, 38);
      doc.text(`Department: ${p.department_name || 'General'} · Designation: ${p.designation || 'Staff'}`, 14, 44);

      autoTable(doc, {
        startY: 52,
        head: [['Component', 'Amount ($)']],
        body: [
          ['Basic Salary', Number(p.basic_salary ?? p.gross_salary).toFixed(2)],
          ['Allowances (HRA / Medical / Transport)', Number(p.allowances ?? 0).toFixed(2)],
          ['Gross Earnings', Number(p.gross_salary).toFixed(2)],
          ['Income Tax Deduction', `-${Number(p.tax_amount ?? p.deductions).toFixed(2)}`],
          ['Other Deductions', `-${Number(p.other_deductions ?? 0).toFixed(2)}`],
          ['Total Deductions', `-${Number(p.deductions).toFixed(2)}`],
          ['Net Salary Paid', Number(p.net_salary).toFixed(2)],
        ],
      });
      doc.save(`Payslip_${p.employee_code}_${p.pay_period}.pdf`);
      onNotify(`Downloaded PDF payslip for ${p.employee_name}.`, 'success');
    } catch (err: any) {
      onNotify(err.message || 'Payslip generation failed.', 'error');
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/hr/announcements', {
        method: 'POST',
        body: {
          title: noticeForm.title.trim(),
          body: noticeForm.body.trim(),
          priority: noticeForm.priority,
          department_id: noticeForm.department_id ? Number(noticeForm.department_id) : null,
        },
      });
      onNotify('HR notice published to staff.', 'success');
      setNoticeForm({ title: '', body: '', priority: 'Normal', department_id: '' });
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not publish notice.', 'error');
    }
  };

  const handleSaveVacancy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingVac) {
        await apiRequest(`/api/hr/vacancies/${editingVac.id}`, {
          method: 'PATCH',
          body: {
            ...vacForm,
            department_id: vacForm.department_id ? Number(vacForm.department_id) : null,
            branch_id: Number(vacForm.branch_id),
            positions: Number(vacForm.positions),
          },
        });
        onNotify(`Vacancy "${vacForm.title}" updated.`, 'success');
      } else {
        await apiRequest('/api/hr/vacancies', {
          method: 'POST',
          body: {
            ...vacForm,
            department_id: vacForm.department_id ? Number(vacForm.department_id) : null,
            branch_id: Number(vacForm.branch_id),
            positions: Number(vacForm.positions),
          },
        });
        onNotify(`Vacancy "${vacForm.title}" created (${vacForm.status}).`, 'success');
      }
      setVacModalOpen(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not save vacancy.', 'error');
    }
  };

  const handleVacancyStatus = async (vid: number, status: string) => {
    try {
      await apiRequest(`/api/hr/vacancies/${vid}/status`, { method: 'POST', body: { status } });
      onNotify(`Vacancy marked ${status}.`, 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Vacancy status change failed.', 'error');
    }
  };

  const openVacancyApplicants = async (vac: any) => {
    try {
      const res = await apiRequest(`/api/hr/vacancies/${vac.id}/applicants`);
      setVacApplicantsModal({ vacancy: vac, applicants: res.applications || [] });
    } catch (err: any) {
      onNotify(err.message || 'Could not load applicants.', 'error');
    }
  };

  const handleAppStatusUpdate = async (appId: number, status: string, extra: Record<string, any> = {}) => {
    try {
      await apiRequest(`/api/hr/applications/${appId}/status`, { method: 'PATCH', body: { status, ...extra } });
      onNotify(`Application moved to ${status}.`, 'success');
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Status update failed.', 'error');
    }
  };

  const handleConfirmRejectApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    await handleAppStatusUpdate(rejectModal.id, 'Not Selected', { rejection_reason: rejectReason.trim() });
    setRejectModal(null);
    setRejectReason('');
  };

  const handleScheduleInterview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedModal) return;
    try {
      await apiRequest('/api/hr/interviews', {
        method: 'POST',
        body: {
          application_id: schedModal.id,
          scheduled_at: schedForm.scheduled_at,
          interviewer_name: schedForm.interviewer_name || undefined,
          interviewer_user_id: schedForm.interviewer_user_id ? Number(schedForm.interviewer_user_id) : null,
          mode: schedForm.mode,
          notes: schedForm.notes,
        },
      });
      onNotify('Interview scheduled and candidate notified.', 'success');
      setSchedModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not schedule interview.', 'error');
    }
  };

  const handleSaveInterviewFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackModal) return;
    try {
      await apiRequest(`/api/hr/interviews/${feedbackModal.id}`, {
        method: 'PATCH',
        body: {
          feedback: feedbackForm.feedback,
          rating: Number(feedbackForm.rating),
          outcome: feedbackForm.outcome,
        },
      });
      onNotify('Interview feedback & rating recorded.', 'success');
      setFeedbackModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Could not update interview.', 'error');
    }
  };

  const handleIssueOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerModal) return;
    try {
      let body: any;
      if (offerLetterFile) {
        const fd = new FormData();
        fd.append('application_id', String(offerModal.id));
        fd.append('offered_salary', offerForm.offered_salary);
        fd.append('joining_date', offerForm.joining_date);
        fd.append('employment_type', offerForm.employment_type);
        fd.append('notes', offerForm.notes);
        fd.append('letter', offerLetterFile);
        body = fd;
      } else {
        body = {
          application_id: offerModal.id,
          offered_salary: Number(offerForm.offered_salary),
          joining_date: offerForm.joining_date,
          employment_type: offerForm.employment_type,
          notes: offerForm.notes,
        };
      }
      await apiRequest('/api/hr/offers', { method: 'POST', body });
      onNotify(`Offer issued to ${offerModal.candidate_name}.`, 'success');
      setOfferModal(null);
      setOfferLetterFile(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message || 'Failed issuing offer.', 'error');
    }
  };

  const exportHrCsv = () => {
    const rows = [
      ['Employee Code', 'Name', 'Email', 'Role', 'Department', 'Designation', 'Type', 'Status'],
      ...(employeesData.employees || []).map((e: any) => [
        e.employee_code,
        `"${e.full_name}"`,
        e.email,
        `"${e.role_name}"`,
        `"${e.department_name || ''}"`,
        `"${e.designation || ''}"`,
        e.employment_type || 'Full-Time',
        e.employment_status,
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `HR_Workforce_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const exportHrPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(15);
    doc.text('CareLine HMS — HR Workforce & Payroll Report', 14, 18);
    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toISOString().slice(0, 16)}`, 14, 24);
    autoTable(doc, {
      startY: 30,
      head: [['Emp ID', 'Name', 'Role', 'Department', 'Designation', 'Status']],
      body: (employeesData.employees || []).map((e: any) => [
        e.employee_code,
        e.full_name,
        e.role_name,
        e.department_name || '—',
        e.designation || '—',
        e.employment_status,
      ]),
    });
    if (reportsData?.payrollSummary?.length) {
      const y = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 10 : 120;
      autoTable(doc, {
        startY: y,
        head: [['Period', 'Employees Paid', 'Gross ($)', 'Deductions ($)', 'Net ($)']],
        body: reportsData.payrollSummary.map((p: any) => [
          p.label,
          p.employees_paid,
          Number(p.total_gross).toFixed(2),
          Number(p.total_deductions).toFixed(2),
          Number(p.total_net).toFixed(2),
        ]),
      });
    }
    doc.save(`HR_Workforce_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
    onNotify('Downloaded HR Workforce PDF report.', 'success');
  };

  const leaveCalendarEntries = useMemo(() => {
    return (leavesData.leaves || []).filter((l) => {
      if (l.status !== 'Approved' && l.status !== 'Pending') return false;
      return String(l.start_date || '').startsWith(leaveCalendarMonth) || String(l.end_date || '').startsWith(leaveCalendarMonth);
    });
  }, [leavesData.leaves, leaveCalendarMonth]);

  const k = dash?.kpis || {};

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">HR, Workforce &amp; Payroll Suite</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Non-clinical staff directory, departments, shifts, attendance, leave approvals, payroll, recruitment, notices &amp; audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setEditingVac(null);
              setVacForm({
                title: '',
                department_id: String(employeesData.departments?.[0]?.id || ''),
                branch_id: String(employeesData.branches?.[0]?.id || 1),
                location: 'Main Campus',
                employment_type: 'Full-Time',
                positions: '1',
                required_experience: '',
                required_qualifications: '',
                description: '',
                opening_date: new Date().toISOString().slice(0, 10),
                closing_date: '',
                status: 'Published',
              });
              setVacModalOpen(true);
            }}
            className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Post Vacancy
          </button>
          <button
            onClick={() => {
              setEditingEmp(null);
              setEmpForm({
                full_name: '',
                email: '',
                phone: '',
                role_id: String(employeesData.staffRoles?.[0]?.id || ''),
                department_id: String(employeesData.departments?.[0]?.id || ''),
                branch_id: String(employeesData.branches?.[0]?.id || 1),
                designation: 'Staff Nurse',
                employment_type: 'Full-Time',
                qualification: '',
                shift: 'Day',
                joining_date: new Date().toISOString().slice(0, 10),
                employee_code: '',
                base_salary: '5000',
                employment_status: 'Active',
                license_number: '',
                emergency_contact: '',
                password: '',
              });
              setEmpModalOpen(true);
            }}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Employee
          </button>
        </div>
      </div>

      {/* HR Navigation Tabs */}
      <div className="bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
        {[
          { id: 'overview', label: 'Overview', icon: Briefcase },
          { id: 'employees', label: `Staff (${employeesData.employees?.length || 0})`, icon: Users },
          { id: 'departments', label: `Departments (${departmentsList.length})`, icon: Building2 },
          { id: 'capacity_analysis', label: 'Capacity & Staffing', icon: BarChart3 },
          { id: 'attendance', label: 'Attendance', icon: Clock },
          { id: 'leaves', label: `Leave (${leavesData.leaves?.filter((l) => l.status === 'Pending').length || 0})`, icon: CalendarDays },
          { id: 'shifts', label: `Shifts (${shiftsList.length})`, icon: Calendar },
          { id: 'doctor_availability', label: 'Doctor Schedules', icon: Stethoscope },
          { id: 'payroll', label: 'Payroll', icon: DollarSign },
          { id: 'vacancies', label: `Vacancies (${vacancies.length})`, icon: FileText },
          { id: 'candidates', label: `Candidates (${applications.length})`, icon: CheckCircle2 },
          { id: 'interviews', label: `Interviews (${interviews.length})`, icon: Calendar },
          { id: 'offers', label: `Offers (${offers.length})`, icon: Award },
          { id: 'announcements', label: 'Announcements', icon: Megaphone },
          { id: 'reports', label: 'Reports', icon: BarChart3 },
          { id: 'audit', label: 'Audit Logs', icon: Shield },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as HrSubTab)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${
                subTab === t.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'Total Staff', val: k.totalEmployees ?? 0, cls: 'text-slate-900 dark:text-slate-100' },
              { label: 'Active Staff', val: k.activeEmployees ?? 0, cls: 'text-emerald-700 dark:text-emerald-400' },
              { label: 'Departments', val: k.activeDepartments ?? departmentsList.length, cls: 'text-blue-700 dark:text-blue-400' },
              { label: 'Pending Leaves', val: k.pendingLeaves ?? 0, cls: 'text-amber-700 dark:text-amber-400' },
              { label: 'Upcoming Shifts', val: k.scheduledShifts ?? shiftsList.length, cls: 'text-indigo-700 dark:text-indigo-400' },
              { label: 'Open Vacancies', val: k.openVacancies ?? 0, cls: 'text-blue-700 dark:text-blue-400' },
              { label: 'New Applications', val: k.newApplications ?? 0, cls: 'text-indigo-700 dark:text-indigo-400' },
              { label: 'Shortlisted', val: k.shortlistedCandidates ?? 0, cls: 'text-blue-700 dark:text-blue-400' },
              { label: 'Interviews', val: k.scheduledInterviews ?? 0, cls: 'text-purple-700 dark:text-purple-400' },
              { label: 'Pending Offers', val: k.pendingOffers ?? 0, cls: 'text-emerald-700 dark:text-emerald-400' },
            ].map((card) => (
              <div key={card.label} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">{card.label}</div>
                <div className={`text-2xl font-bold font-mono mt-1.5 ${card.cls}`}>{card.val}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Recent Recruitment Applications</h3>
              <div className="space-y-2">
                {(dash?.recentApplications || []).map((ra: any) => (
                  <div key={ra.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{ra.candidate_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{ra.vacancy_title} · <span className="font-mono">{ra.application_ref}</span></div>
                    </div>
                    <span className="font-bold text-blue-700 dark:text-blue-400">{ra.status}</span>
                  </div>
                ))}
                {(dash?.recentApplications || []).length === 0 && <p className="text-xs text-slate-400 dark:text-slate-500">No applications yet.</p>}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Upcoming Scheduled Interviews</h3>
              <div className="space-y-2">
                {(dash?.upcomingInterviews || []).map((iv: any) => (
                  <div key={iv.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{iv.candidate_name} — {iv.vacancy_title}</div>
                      <div className="text-slate-500 dark:text-slate-400">{iv.scheduled_at} · {iv.mode} · Interviewer: {iv.interviewer_name}</div>
                    </div>
                    <span className="font-semibold text-indigo-700 dark:text-indigo-400">{iv.outcome}</span>
                  </div>
                ))}
                {(dash?.upcomingInterviews || []).length === 0 && <p className="text-xs text-slate-400 dark:text-slate-500">No pending interviews.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STAFF DIRECTORY */}
      {subTab === 'employees' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={empQuery}
                  onChange={(e) => setEmpQuery(e.target.value)}
                  placeholder="Search staff name, ID, role, department..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl text-xs"
                />
              </div>
              <select
                value={empRoleFilter}
                onChange={(e) => setEmpRoleFilter(e.target.value)}
                aria-label="Filter employees by role"
                className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Roles</option>
                {(employeesData.staffRoles || []).map((r: any) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                value={empDeptFilter}
                onChange={(e) => setEmpDeptFilter(e.target.value)}
                aria-label="Filter employees by department"
                className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Departments ({(employeesData.employees || []).length})</option>
                {(employeesData.departments || []).map((d: any) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                    <th className="p-3">Emp ID</th>
                    <th className="p-3">Employee</th>
                    <th className="p-3">Role / Designation</th>
                    <th className="p-3">Dept / Type</th>
                    <th className="p-3">Joining Date</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedEmployees.map((emp: any) => (
                    <tr key={emp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-mono font-bold text-blue-700 dark:text-blue-400">{emp.employee_code}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{emp.full_name}</div>
                        <div className="text-slate-500 dark:text-slate-400">{emp.email} {emp.phone ? `· ${emp.phone}` : ''}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{emp.role_name}</div>
                        <div className="text-slate-500 dark:text-slate-400">{emp.designation}</div>
                      </td>
                      <td className="p-3 text-slate-700 dark:text-slate-300">
                        <div>{emp.department_name || '—'}</div>
                        <div className="text-slate-500 dark:text-slate-400">{emp.employment_type || 'Full-Time'}</div>
                      </td>
                      <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{emp.joining_date || '—'}</td>
                      <td className="p-3">
                        <span className={`font-semibold ${emp.employment_status === 'Active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {emp.employment_status}
                        </span>
                      </td>
                      <td className="p-3 text-right space-x-1 whitespace-nowrap">
                        <button onClick={() => openEmpProfile(emp.id)} className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-slate-700 dark:text-slate-200 rounded-lg font-semibold inline-flex items-center gap-1">
                          <Eye className="w-3 h-3" /> Details / Docs ({emp.document_count || 0})
                        </button>
                        <button
                          onClick={() => {
                            setEditingEmp(emp);
                            setEmpForm({
                              full_name: emp.full_name,
                              email: emp.email,
                              phone: emp.phone || '',
                              role_id: String(emp.role_id || ''),
                              department_id: String(emp.department_id || ''),
                              branch_id: String(emp.branch_id || 1),
                              designation: emp.designation || '',
                              employment_type: emp.employment_type || 'Full-Time',
                              qualification: emp.qualification || '',
                              shift: emp.shift || 'Day',
                              joining_date: emp.joining_date || '',
                              employee_code: emp.employee_code,
                              base_salary: String(emp.base_salary || 5000),
                              employment_status: emp.employment_status || 'Active',
                              license_number: emp.license_number || '',
                              emergency_contact: emp.emergency_contact || '',
                              password: '',
                            });
                            setEmpModalOpen(true);
                          }}
                          className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-slate-700 dark:text-slate-200 rounded-lg font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          onClick={() => handleToggleEmpStatus(emp)}
                          className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 ${
                            emp.employment_status === 'Active'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100'
                              : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                          }`}
                        >
                          {emp.employment_status === 'Active' ? <UserX className="w-3 h-3" /> : <UserCheck className="w-3 h-3" />}
                          {emp.employment_status === 'Active' ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {pagedEmployees.length === 0 && (
                    <tr><td colSpan={7} className="p-6 text-center text-slate-400 dark:text-slate-500">No matching staff found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredEmployees.length > HR_PAGE_SIZE && (
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                <span>Showing {(empPage - 1) * HR_PAGE_SIZE + 1}–{Math.min(empPage * HR_PAGE_SIZE, filteredEmployees.length)} of {filteredEmployees.length} employees</span>
                <div className="flex items-center gap-1.5">
                  <button disabled={empPage <= 1} onClick={() => setEmpPage((p) => Math.max(1, p - 1))} className="px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 rounded-lg font-semibold">Previous</button>
                  <span className="font-mono px-2">Page {empPage} / {empTotalPages}</span>
                  <button disabled={empPage >= empTotalPages} onClick={() => setEmpPage((p) => Math.min(empTotalPages, p + 1))} className="px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 rounded-lg font-semibold">Next</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* DEPARTMENTS */}
      {subTab === 'departments' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Hospital Departments &amp; Workforce Headcounts</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Create departments, assign department heads, and monitor active staff counts.</p>
            </div>
            <button
              onClick={() => {
                setEditingDept(null);
                setDeptForm({ name: '', code: '', branch_id: String(employeesData.branches?.[0]?.id || 1), category: 'clinical', description: '', head_user_id: '' });
                setDeptModalOpen(true);
              }}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> New Department
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-3">Code</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Category / Branch</th>
                  <th className="p-3">Head</th>
                  <th className="p-3">Active Staff</th>
                  <th className="p-3">Doctors</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {departmentsList.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-3 font-mono font-bold text-blue-700 dark:text-blue-400">{d.code}</td>
                    <td className="p-3">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{d.name}</div>
                      {d.description && <div className="text-slate-500 dark:text-slate-400">{d.description}</div>}
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-300">{d.category} · {d.branch_name || 'Main'}</td>
                    <td className="p-3 text-slate-700 dark:text-slate-300">{d.head_name || 'Unassigned'}</td>
                    <td className="p-3 font-mono font-bold text-emerald-700 dark:text-emerald-400">{d.employee_count ?? 0}</td>
                    <td className="p-3 font-mono font-bold text-indigo-700 dark:text-indigo-400">{d.doctor_count ?? 0}</td>
                    <td className="p-3 text-right">
                      <button
                        onClick={() => {
                          setEditingDept(d);
                          setDeptForm({
                            name: d.name,
                            code: d.code,
                            branch_id: String(d.branch_id || 1),
                            category: d.category || 'clinical',
                            description: d.description || '',
                            head_user_id: String(d.head_user_id || ''),
                          });
                          setDeptModalOpen(true);
                        }}
                        className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg font-semibold"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ATTENDANCE */}
      {subTab === 'attendance' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="month"
                  value={attendanceMonth}
                  onChange={(e) => setAttendanceMonth(e.target.value)}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold"
                />
                <select
                  value={attendanceEmpFilter}
                  onChange={(e) => setAttendanceEmpFilter(e.target.value)}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold"
                >
                  <option value="all">All Staff</option>
                  {(employeesData.employees || []).map((e: any) => (
                    <option key={e.id} value={String(e.id)}>
                      {e.full_name} ({e.employee_code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => handleCheckIn()}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold"
                >
                  My Check-In
                </button>
                <button
                  onClick={() => handleCheckOut()}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
                >
                  My Check-Out
                </button>
                <button
                  onClick={() => {
                    setAttForm({
                      employee_id: String(employeesData.employees?.[0]?.id || ''),
                      attendance_date: new Date().toISOString().slice(0, 10),
                      status: 'Present',
                      check_in: '09:00',
                      check_out: '17:00',
                    });
                    setAttModalOpen(true);
                  }}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Record Attendance
                </button>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-slate-700 dark:text-slate-300 uppercase mb-2">Monthly Summary ({attendanceMonth})</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                      <th className="p-2.5">Staff Member</th>
                      <th className="p-2.5">Department</th>
                      <th className="p-2.5">Present</th>
                      <th className="p-2.5">Late</th>
                      <th className="p-2.5">Half Day</th>
                      <th className="p-2.5">Absent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendanceData.monthlySummary.map((ms) => (
                      <tr key={ms.employee_id}>
                        <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">{ms.employee_name} <span className="font-mono text-slate-400">({ms.employee_code})</span></td>
                        <td className="p-2.5 text-slate-600 dark:text-slate-300">{ms.department_name || '—'}</td>
                        <td className="p-2.5 font-mono font-bold text-emerald-700 dark:text-emerald-400">{ms.present_days}</td>
                        <td className="p-2.5 font-mono font-bold text-amber-700 dark:text-amber-400">{ms.late_days}</td>
                        <td className="p-2.5 font-mono text-slate-700 dark:text-slate-300">{ms.half_days}</td>
                        <td className="p-2.5 font-mono font-bold text-rose-700 dark:text-rose-400">{ms.absent_days}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-slate-700 dark:text-slate-300 uppercase mb-2">Attendance Log</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                      <th className="p-3">Date</th>
                      <th className="p-3">Employee</th>
                      <th className="p-3">Check In / Out</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Audit Reason</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendanceData.attendance.map((att) => (
                      <tr key={att.id}>
                        <td className="p-3 font-mono font-semibold">{att.attendance_date}</td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{att.employee_name}</div>
                          <div className="text-slate-500 dark:text-slate-400">{att.employee_code} · {att.department_name || '—'}</div>
                        </td>
                        <td className="p-3 font-mono">{att.check_in || '—'} → {att.check_out || '—'}</td>
                        <td className="p-3 font-semibold text-blue-700 dark:text-blue-400">{att.status}</td>
                        <td className="p-3 text-slate-500 dark:text-slate-400">{att.correction_reason || '—'}</td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => {
                              setAttCorrectModal(att);
                              setAttCorrectForm({
                                status: att.status || 'Present',
                                check_in: att.check_in || '09:00',
                                check_out: att.check_out || '17:00',
                                reason: '',
                              });
                            }}
                            className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 rounded-lg font-semibold"
                          >
                            Manual Correct
                          </button>
                        </td>
                      </tr>
                    ))}
                    {attendanceData.attendance.length === 0 && (
                      <tr><td colSpan={6} className="p-6 text-center text-slate-400">No attendance entries for {attendanceMonth}.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LEAVE MANAGEMENT */}
      {subTab === 'leaves' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Leave Requests, Balances &amp; Calendar</h3>
            <button
              onClick={() => {
                setLeaveForm({
                  employee_id: String(employeesData.employees?.[0]?.id || ''),
                  leave_type: 'Casual',
                  start_date: new Date().toISOString().slice(0, 10),
                  end_date: new Date().toISOString().slice(0, 10),
                  reason: '',
                });
                setLeaveModalOpen(true);
              }}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Record / Request Leave
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
            <h4 className="font-bold text-xs uppercase text-slate-500 dark:text-slate-400">Leave Approval Queue</h4>
            <div className="space-y-2">
              {(leavesData.leaves || []).map((lv: any) => (
                <div key={lv.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {lv.employee_name} ({lv.employee_code}) — {lv.leave_type}
                      {lv.employee_role === 'doctor' && (
                        <span className="ml-2 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">(Doctor — Approving blocks appointment slots)</span>
                      )}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">{lv.start_date} to {lv.end_date} · {lv.reason}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`font-bold ${lv.status === 'Approved' ? 'text-emerald-700 dark:text-emerald-400' : lv.status === 'Rejected' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {lv.status}
                    </span>
                    {lv.status === 'Pending' && (
                      <>
                        <button onClick={() => handleLeaveAction(lv.id, 'Approved')} className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold">
                          Approve
                        </button>
                        <button onClick={() => handleLeaveAction(lv.id, 'Rejected')} className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-700 dark:text-rose-300 rounded-lg font-semibold">
                          Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
              {(leavesData.leaves || []).length === 0 && <p className="text-xs text-slate-400">No leave requests recorded.</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-xs uppercase text-slate-500 dark:text-slate-400">Leave Calendar View</h4>
                <input
                  type="month"
                  value={leaveCalendarMonth}
                  onChange={(e) => setLeaveCalendarMonth(e.target.value)}
                  className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs font-semibold"
                />
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {leaveCalendarEntries.map((lv: any) => (
                  <div key={lv.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs flex items-center justify-between">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{lv.employee_name}</div>
                      <div className="font-mono text-slate-500 dark:text-slate-400">{lv.start_date} → {lv.end_date}</div>
                    </div>
                    <span className="font-semibold text-blue-700 dark:text-blue-400">{lv.leave_type} ({lv.status})</span>
                  </div>
                ))}
                {leaveCalendarEntries.length === 0 && (
                  <p className="text-xs text-slate-400">No scheduled leaves in {leaveCalendarMonth}.</p>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h4 className="font-bold text-xs uppercase text-slate-500 dark:text-slate-400">Annual Leave Balances</h4>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 uppercase">
                      <th className="p-2">Employee</th>
                      <th className="p-2">Type</th>
                      <th className="p-2">Allocated</th>
                      <th className="p-2">Used</th>
                      <th className="p-2">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(leavesData.balances || []).slice(0, 30).map((b: any) => (
                      <tr key={b.id}>
                        <td className="p-2 font-semibold">{b.employee_name}</td>
                        <td className="p-2">{b.leave_type}</td>
                        <td className="p-2 font-mono">{b.allocated_days}</td>
                        <td className="p-2 font-mono">{b.used_days}</td>
                        <td className="p-2 font-mono font-bold text-emerald-700 dark:text-emerald-400">{b.remaining_days}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SHIFTS & ROSTER */}
      {subTab === 'shifts' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Shift Roster &amp; Overlap Control</h3>
              <select
                value={shiftDeptFilter}
                onChange={(e) => setShiftDeptFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold"
              >
                <option value="all">All Departments</option>
                {(employeesData.departments || []).map((d: any) => (
                  <option key={d.id} value={String(d.id)}>{d.name}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setSwapForm({
                    shift_a_id: String(shiftsList[0]?.id || ''),
                    shift_b_id: String(shiftsList[1]?.id || ''),
                  });
                  setSwapModalOpen(true);
                }}
                className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Swap Shifts
              </button>
              <button
                onClick={() => {
                  setShiftForm({
                    employee_id: String(employeesData.employees?.[0]?.id || ''),
                    department_id: String(employeesData.departments?.[0]?.id || ''),
                    shift_date: new Date().toISOString().slice(0, 10),
                    start_time: '08:00',
                    end_time: '16:00',
                    shift_name: 'Morning Shift',
                    notes: '',
                  });
                  setShiftModalOpen(true);
                }}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Assign Shift
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="p-3">Date</th>
                  <th className="p-3">Time</th>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Shift</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredShifts.map((s) => (
                  <tr key={s.id}>
                    <td className="p-3 font-mono font-semibold">{s.shift_date}</td>
                    <td className="p-3 font-mono">{s.start_time} – {s.end_time}</td>
                    <td className="p-3 font-bold">{s.employee_name} <span className="font-mono text-slate-400">({s.employee_code})</span></td>
                    <td className="p-3">{s.department_name || '—'}</td>
                    <td className="p-3">{s.shift_name}</td>
                    <td className="p-3 font-semibold text-blue-700 dark:text-blue-400">{s.status}</td>
                    <td className="p-3 text-right">
                      <button onClick={() => handleDeleteShift(s.id)} className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 rounded-lg font-semibold">
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredShifts.length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center text-slate-400">No shifts scheduled yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DOCTOR AVAILABILITY (NON-CLINICAL) */}
      {subTab === 'doctor_availability' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Doctor Schedules &amp; Approved Leaves (Non-Clinical HR View)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">Shows configured working days and approved leave windows. Clinical appointments and patient records are isolated.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {doctorsAvail.map((d) => (
              <div key={d.doctor_id} className="p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{d.full_name}</div>
                    <div className="text-slate-500 dark:text-slate-400">{d.specialty_name} · {d.department_name}</div>
                  </div>
                  <span className={`font-bold ${d.availability_status === 'Available' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                    {d.availability_status}
                  </span>
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Working Days: <span className="font-mono">{d.working_days || 'Mon–Fri'}</span> ({d.slot_minutes || 30}m slots)
                </div>
                {d.approvedLeaves?.length > 0 && (
                  <div className="pt-1 space-y-1">
                    <div className="font-semibold text-rose-700 dark:text-rose-400">Approved Leaves (Slots Blocked):</div>
                    {d.approvedLeaves.map((lv: any) => (
                      <div key={lv.id} className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {lv.start_date} to {lv.end_date} ({lv.leave_type})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {doctorsAvail.length === 0 && <p className="text-xs text-slate-400">No doctors registered yet.</p>}
          </div>
        </div>
      )}

      {/* PAYROLL & PAYSLIPS */}
      {subTab === 'payroll' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Monthly Payroll &amp; PDF Payslips</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Configure salary structures, process monthly payroll runs, and download PDF payslips.</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="month"
                  value={payrollPeriod}
                  onChange={(e) => setPayrollPeriod(e.target.value)}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold"
                />
                <button onClick={handleRunPayroll} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold">
                  Run Payroll ({payrollPeriod})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 uppercase">
                    <th className="p-3">Period</th>
                    <th className="p-3">Employee</th>
                    <th className="p-3">Gross ($)</th>
                    <th className="p-3">Deductions ($)</th>
                    <th className="p-3">Net ($)</th>
                    <th className="p-3">Payslip Ref</th>
                    <th className="p-3 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payrollRecords.map((pr) => (
                    <tr key={pr.id}>
                      <td className="p-3 font-mono font-semibold">{pr.pay_period}</td>
                      <td className="p-3 font-bold">{pr.employee_name} <span className="font-mono text-slate-400">({pr.employee_code})</span></td>
                      <td className="p-3 font-mono">${Number(pr.gross_salary).toLocaleString()}</td>
                      <td className="p-3 font-mono text-rose-600">-${Number(pr.deductions).toLocaleString()}</td>
                      <td className="p-3 font-mono font-bold text-emerald-700 dark:text-emerald-400">${Number(pr.net_salary).toLocaleString()}</td>
                      <td className="p-3 font-mono">{pr.payslip_ref || '—'}</td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => downloadPayslipPdf(pr)}
                          className="px-2.5 py-1 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" /> PDF Payslip
                        </button>
                      </td>
                    </tr>
                  ))}
                  {payrollRecords.length === 0 && (
                    <tr><td colSpan={7} className="p-6 text-center text-slate-400">No payroll runs processed yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
            <h4 className="font-bold text-xs uppercase text-slate-500 dark:text-slate-400">Employee Salary Structures</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 uppercase">
                    <th className="p-3">Employee</th>
                    <th className="p-3">Basic</th>
                    <th className="p-3">HRA / Med / Trans</th>
                    <th className="p-3">Tax %</th>
                    <th className="p-3 text-right">Configure</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payrollStructures.map((st) => (
                    <tr key={st.employee_id}>
                      <td className="p-3 font-semibold">{st.employee_name} <span className="font-mono text-slate-400">({st.employee_code})</span></td>
                      <td className="p-3 font-mono">${Number(st.basic_salary).toLocaleString()}</td>
                      <td className="p-3 font-mono">${st.hra_allowance} / ${st.medical_allowance} / ${st.transport_allowance}</td>
                      <td className="p-3 font-mono">{st.tax_rate}%</td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => {
                            setStructModal(st);
                            setStructForm({
                              basic_salary: String(st.basic_salary),
                              hra_allowance: String(st.hra_allowance),
                              medical_allowance: String(st.medical_allowance),
                              transport_allowance: String(st.transport_allowance),
                              tax_rate: String(st.tax_rate),
                              other_deductions: String(st.other_deductions),
                            });
                          }}
                          className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 rounded-lg font-semibold"
                        >
                          Edit Structure
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VACANCIES */}
      {subTab === 'vacancies' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-4">Code &amp; Title</th>
                  <th className="p-4">Dept / Type</th>
                  <th className="p-4">Dates</th>
                  <th className="p-4">Applicants</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {vacancies.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-4">
                      <div className="font-mono font-bold text-blue-700 dark:text-blue-400">{v.vacancy_code}</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100 text-sm">{v.title}</div>
                      <div className="text-slate-500 dark:text-slate-400">{v.positions} position(s) · {v.location || 'Main Campus'}</div>
                    </td>
                    <td className="p-4 text-slate-700 dark:text-slate-300">
                      <div className="font-semibold">{v.department_name || 'Hospital'}</div>
                      <div className="text-slate-500 dark:text-slate-400">{v.employment_type}</div>
                    </td>
                    <td className="p-4 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      <div>Open: {v.opening_date || 'Immediate'}</div>
                      <div className={v.is_expired ? 'text-rose-700 dark:text-rose-400 font-bold' : ''}>Close: {v.closing_date || 'Open-ended'}</div>
                    </td>
                    <td className="p-4">
                      <button onClick={() => openVacancyApplicants(v)} className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-lg font-bold">
                        {v.applicant_count || 0} Applicants
                      </button>
                    </td>
                    <td className="p-4">
                      <span className={`font-bold ${v.status === 'Published' ? 'text-emerald-700 dark:text-emerald-400' : v.status === 'Closed' ? 'text-slate-500 dark:text-slate-400' : 'text-amber-700 dark:text-amber-400'}`}>
                        {v.status}
                      </span>
                    </td>
                    <td className="p-4 text-right space-x-1 whitespace-nowrap">
                      <button
                        onClick={() => {
                          setEditingVac(v);
                          setVacForm({
                            title: v.title,
                            department_id: String(v.department_id || ''),
                            branch_id: String(v.branch_id || 1),
                            location: v.location || 'Main Campus',
                            employment_type: v.employment_type || 'Full-Time',
                            positions: String(v.positions || 1),
                            required_experience: v.required_experience || '',
                            required_qualifications: v.required_qualifications || '',
                            description: v.description || '',
                            opening_date: v.opening_date || '',
                            closing_date: v.closing_date || '',
                            status: v.status,
                          });
                          setVacModalOpen(true);
                        }}
                        className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold"
                      >
                        Edit
                      </button>
                      {v.status === 'Draft' && (
                        <>
                          <button onClick={() => handleVacancyStatus(v.id, 'Pending Approval')} className="px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 rounded-lg font-semibold">
                            Submit
                          </button>
                          <button onClick={() => handleVacancyStatus(v.id, 'Published')} className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold">
                            Publish
                          </button>
                        </>
                      )}
                      {v.status === 'Approved' && (
                        <button onClick={() => handleVacancyStatus(v.id, 'Published')} className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold">
                          Publish
                        </button>
                      )}
                      {v.status === 'Published' && (
                        <button onClick={() => setConfirmCloseVac(v)} className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 rounded-lg font-semibold">
                          Close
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

      {/* CANDIDATES */}
      {subTab === 'candidates' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {['all', 'Submitted', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Offer Issued', 'Joined', 'Not Selected'].map((st) => (
              <button
                key={st}
                onClick={() => setAppStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${appStatusFilter === st ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
              >
                {st === 'all' ? 'All Candidates' : st}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-3">Ref &amp; Candidate</th>
                  <th className="p-3">Vacancy</th>
                  <th className="p-3">Documents</th>
                  <th className="p-3">Stage</th>
                  <th className="p-3 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pagedApplications.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-3">
                      <div className="font-mono font-bold text-blue-700 dark:text-blue-400">{app.application_ref}</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{app.candidate_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{app.candidate_email}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{app.vacancy_title}</div>
                      {app.interview_summary && <div className="text-indigo-700 dark:text-indigo-400 text-[11px]">{app.interview_summary}</div>}
                    </td>
                    <td className="p-3 space-x-1">
                      {app.resume_attachment_id && (
                        <button onClick={() => openAttachment(app.resume_attachment_id, `Resume-${app.application_ref}.pdf`, true)} className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-slate-700 dark:text-slate-200 rounded-lg font-semibold inline-flex items-center gap-1">
                          <Download className="w-3 h-3" /> CV
                        </button>
                      )}
                      {app.cert_attachment_id && (
                        <button onClick={() => openAttachment(app.cert_attachment_id, `Certificate-${app.application_ref}.pdf`, false)} className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-slate-700 dark:text-slate-200 rounded-lg font-semibold inline-flex items-center gap-1">
                          <Eye className="w-3 h-3" /> Cert
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          const d = await apiRequest(`/api/hr/applications/${app.id}`);
                          setAppDetailModal(d);
                        }}
                        className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold"
                      >
                        Details
                      </button>
                    </td>
                    <td className="p-3 font-bold text-blue-700 dark:text-blue-400">
                      {app.status}
                      {app.rejection_reason && <div className="text-[11px] text-rose-600 dark:text-rose-400 font-normal">{app.rejection_reason}</div>}
                    </td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      {app.status === 'Submitted' && (
                        <button onClick={() => handleAppStatusUpdate(app.id, 'Under Review')} className="px-2.5 py-1 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 rounded-lg font-semibold">
                          Review
                        </button>
                      )}
                      {['Submitted', 'Under Review'].includes(app.status) && (
                        <button onClick={() => handleAppStatusUpdate(app.id, 'Shortlisted')} className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">
                          Shortlist
                        </button>
                      )}
                      {['Under Review', 'Shortlisted', 'Interview Scheduled'].includes(app.status) && (
                        <button
                          onClick={() => {
                            setSchedModal(app);
                            setSchedForm({
                              scheduled_at: `${new Date(Date.now() + 86400000).toISOString().slice(0, 10)} 11:00`,
                              interviewer_name: '',
                              interviewer_user_id: '',
                              mode: 'In-Person',
                              notes: '',
                            });
                          }}
                          className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold"
                        >
                          Schedule Interview
                        </button>
                      )}
                      {['Shortlisted', 'Interview Scheduled'].includes(app.status) && (
                        <button onClick={() => handleAppStatusUpdate(app.id, 'Selected')} className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold">
                          Select
                        </button>
                      )}
                      {['Shortlisted', 'Interview Scheduled', 'Selected'].includes(app.status) && !app.offer_id && (
                        <button
                          onClick={() => {
                            setOfferModal(app);
                            setOfferLetterFile(null);
                          }}
                          className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                        >
                          Issue Offer
                        </button>
                      )}
                      {!['Joined', 'Not Selected'].includes(app.status) && (
                        <button onClick={() => setRejectModal(app)} className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 rounded-lg font-semibold">
                          Reject
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {pagedApplications.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-slate-400 dark:text-slate-500">No applications in this stage.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredApplications.length > HR_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              <span>Showing {(appPage - 1) * HR_PAGE_SIZE + 1}–{Math.min(appPage * HR_PAGE_SIZE, filteredApplications.length)} of {filteredApplications.length} applications</span>
              <div className="flex items-center gap-1.5">
                <button disabled={appPage <= 1} onClick={() => setAppPage((p) => Math.max(1, p - 1))} className="px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 rounded-lg font-semibold">Previous</button>
                <span className="font-mono px-2">Page {appPage} / {appTotalPages}</span>
                <button disabled={appPage >= appTotalPages} onClick={() => setAppPage((p) => Math.min(appTotalPages, p + 1))} className="px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 rounded-lg font-semibold">Next</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* INTERVIEWS */}
      {subTab === 'interviews' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-4">Candidate &amp; Role</th>
                  <th className="p-4">Scheduled At &amp; Mode</th>
                  <th className="p-4">Interviewer</th>
                  <th className="p-4">Rating &amp; Feedback</th>
                  <th className="p-4">Outcome</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {interviews.map((iv) => (
                  <tr key={iv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-4">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{iv.candidate_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{iv.vacancy_title} · {iv.application_ref}</div>
                    </td>
                    <td className="p-4 font-mono text-slate-700 dark:text-slate-300">
                      <div>{iv.scheduled_at}</div>
                      <div className="text-slate-500 dark:text-slate-400">{iv.mode}</div>
                    </td>
                    <td className="p-4 text-slate-700 dark:text-slate-300">{iv.assigned_interviewer_name || iv.interviewer_name}</td>
                    <td className="p-4 text-slate-700 dark:text-slate-300">
                      {iv.rating ? <span className="font-bold text-amber-600 dark:text-amber-400">{iv.rating}/5 · </span> : null}
                      <span>{iv.feedback || iv.notes || 'Pending feedback'}</span>
                    </td>
                    <td className="p-4 font-bold text-indigo-700 dark:text-indigo-400">{iv.outcome}</td>
                    <td className="p-4 text-right">
                      <button
                        onClick={() => {
                          setFeedbackModal(iv);
                          setFeedbackForm({
                            feedback: iv.feedback || '',
                            rating: String(iv.rating || 5),
                            outcome: iv.outcome === 'Pending' ? 'Passed' : iv.outcome,
                          });
                        }}
                        className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold"
                      >
                        Record Feedback
                      </button>
                    </td>
                  </tr>
                ))}
                {interviews.length === 0 && (
                  <tr><td colSpan={6} className="p-8 text-center text-slate-400 dark:text-slate-500">No interviews scheduled yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OFFERS */}
      {subTab === 'offers' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase">
                  <th className="p-4">Offer Ref</th>
                  <th className="p-4">Candidate &amp; Vacancy</th>
                  <th className="p-4">Compensation &amp; Joining</th>
                  <th className="p-4">Letter</th>
                  <th className="p-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {offers.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-4 font-mono font-bold text-blue-700 dark:text-blue-400">{o.offer_ref}</td>
                    <td className="p-4">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{o.candidate_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{o.vacancy_title}</div>
                    </td>
                    <td className="p-4 font-mono text-slate-700 dark:text-slate-300">
                      <div>${Number(o.offered_salary).toLocaleString()} / mo ({o.employment_type})</div>
                      <div className="text-slate-500 dark:text-slate-400">Joining: {o.joining_date}</div>
                    </td>
                    <td className="p-4">
                      {o.letter_attachment_id ? (
                        <button onClick={() => openAttachment(o.letter_attachment_id, o.letter_name || `${o.offer_ref}.pdf`, true)} className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold inline-flex items-center gap-1">
                          <Download className="w-3 h-3" /> {o.letter_name || 'Download'}
                        </button>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">No attachment</span>
                      )}
                    </td>
                    <td className="p-4 font-bold text-emerald-700 dark:text-emerald-400">{o.status}</td>
                  </tr>
                ))}
                {offers.length === 0 && (
                  <tr><td colSpan={5} className="p-8 text-center text-slate-400 dark:text-slate-500">No job offers issued yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS */}
      {subTab === 'announcements' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handlePostAnnouncement} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3 text-xs">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Publish HR Notice</h3>
            <input
              required
              placeholder="Notice Title"
              value={noticeForm.title}
              onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <select
              value={noticeForm.department_id}
              onChange={(e) => setNoticeForm({ ...noticeForm, department_id: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            >
              <option value="">All Hospital Staff</option>
              {(employeesData.departments || []).map((d: any) => (
                <option key={d.id} value={d.id}>{d.name} Only</option>
              ))}
            </select>
            <select
              value={noticeForm.priority}
              onChange={(e) => setNoticeForm({ ...noticeForm, priority: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            >
              <option value="Normal">Normal Priority</option>
              <option value="High">High Priority</option>
              <option value="Urgent">Urgent</option>
            </select>
            <textarea
              required
              rows={4}
              placeholder="Notice message to hospital staff..."
              value={noticeForm.body}
              onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <button type="submit" className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
              Publish Staff Notice
            </button>
          </form>

          <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Published Notices ({announcements.length})</h3>
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
              {announcements.map((a) => (
                <div key={a.id} className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-slate-100">{a.title}</span>
                    <span className="font-mono text-[11px] text-blue-700 dark:text-blue-400">
                      {a.department_name || 'All Staff'} · {a.priority}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{a.body}</p>
                  <div className="text-[11px] text-slate-400">By {a.created_by_name || 'HR'} · {String(a.created_at).slice(0, 16)}</div>
                </div>
              ))}
              {announcements.length === 0 && <p className="text-xs text-slate-400">No announcements published yet.</p>}
            </div>
          </div>
        </div>
      )}

      {/* REPORTS */}
      {subTab === 'reports' && reportsData && (
        <div className="space-y-6">
          <div className="flex justify-end gap-2">
            <button onClick={exportHrCsv} className="px-4 py-2 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
            <button onClick={exportHrPdf} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Export PDF Report
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Department Workforce Distribution</h3>
              <div className="space-y-2">
                {(reportsData.departmentDistribution || []).map((d: any) => (
                  <div key={d.label} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{d.label}</span>
                    <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{d.value} total ({d.active_count} active)</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Recruitment Funnel &amp; Offer Metrics</h3>
              <div className="space-y-2">
                {(reportsData.recruitmentFunnel || []).map((rf: any, idx: number) => (
                  <div key={rf.label ?? rf.status ?? idx} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{rf.label ?? rf.status}</span>
                    <span className="font-mono font-bold text-indigo-700 dark:text-indigo-400">{rf.value ?? rf.count}</span>
                  </div>
                ))}
                {(reportsData.offerSummary || []).map((os: any, idx: number) => (
                  <div key={os.label ?? os.status ?? idx} className="flex items-center justify-between p-2.5 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-xs">
                    <span className="font-semibold text-emerald-900 dark:text-emerald-200">Offers {os.label ?? os.status}</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">{os.value ?? os.count} (Avg ${Math.round(os.avg_salary || 0)})</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Attendance &amp; Leave Totals</h3>
              <div className="space-y-2">
                {(reportsData.attendanceSummary || []).map((a: any) => (
                  <div key={a.label} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <span className="font-semibold">Attendance: {a.label}</span>
                    <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{a.value}</span>
                  </div>
                ))}
                {(reportsData.leaveSummary || []).map((l: any) => (
                  <div key={l.label} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <span className="font-semibold">Leave: {l.label}</span>
                    <span className="font-mono font-bold text-amber-700 dark:text-amber-400">{l.value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Monthly Payroll Summary</h3>
              <div className="space-y-2">
                {(reportsData.payrollSummary || []).map((p: any) => (
                  <div key={p.label} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs">
                    <span className="font-mono font-semibold">{p.label} ({p.employees_paid} staff)</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">Net ${Number(p.total_net || 0).toLocaleString()}</span>
                  </div>
                ))}
                {(reportsData.payrollSummary || []).length === 0 && <p className="text-xs text-slate-400">No payroll runs recorded yet.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOGS */}
      {subTab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">HR Activity &amp; Audit Logs</h3>
          <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="p-3">Timestamp</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Entity</th>
                  <th className="p-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((al) => (
                  <tr key={al.id}>
                    <td className="p-3 font-mono text-slate-500">{String(al.created_at).slice(0, 19)}</td>
                    <td className="p-3 font-semibold">{al.actor_name || al.actor_role || 'System'}</td>
                    <td className="p-3 font-mono text-blue-700 dark:text-blue-400">{al.action}</td>
                    <td className="p-3">{al.entity_type} #{al.entity_id}</td>
                    <td className="p-3 font-mono text-[11px] text-slate-500 max-w-xs truncate">{al.details || '—'}</td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-slate-400">No HR audit records yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Employee Add / Edit Modal */}
      {empModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveEmployee} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-3 max-h-[90vh] overflow-y-auto text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{editingEmp ? `Edit Employee — ${editingEmp.employee_code}` : 'Add Hospital Employee'}</h3>
              <button type="button" onClick={() => setEmpModalOpen(false)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Full Name" value={empForm.full_name} onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })} className="col-span-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required disabled={Boolean(editingEmp)} type="email" placeholder="Work Email" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl disabled:opacity-60" />
              <input placeholder="Phone" value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              {!editingEmp && (
                <select value={empForm.role_id} onChange={(e) => setEmpForm({ ...empForm, role_id: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  {(employeesData.staffRoles || []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              )}
              <select value={empForm.department_id} onChange={(e) => setEmpForm({ ...empForm, department_id: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                {(employeesData.departments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <select value={empForm.branch_id} onChange={(e) => setEmpForm({ ...empForm, branch_id: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                {(employeesData.branches || []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <input placeholder="Designation" value={empForm.designation} onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <select value={empForm.employment_type} onChange={(e) => setEmpForm({ ...empForm, employment_type: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Full-Time">Full-Time</option>
                <option value="Part-Time">Part-Time</option>
                <option value="Contract">Contract</option>
                <option value="Visiting">Visiting Consultant</option>
              </select>
              <input placeholder="Qualification" value={empForm.qualification} onChange={(e) => setEmpForm({ ...empForm, qualification: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="License Number (Optional)" value={empForm.license_number} onChange={(e) => setEmpForm({ ...empForm, license_number: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="Emergency Contact (Optional)" value={empForm.emergency_contact} onChange={(e) => setEmpForm({ ...empForm, emergency_contact: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input type="date" value={empForm.joining_date} onChange={(e) => setEmpForm({ ...empForm, joining_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input type="number" placeholder="Base Salary ($)" value={empForm.base_salary} onChange={(e) => setEmpForm({ ...empForm, base_salary: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              {editingEmp && (
                <select value={empForm.employment_status} onChange={(e) => setEmpForm({ ...empForm, employment_status: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <option value="Active">Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Inactive">Inactive</option>
                  <option value="Suspended">Suspended</option>
                </select>
              )}
              {!editingEmp && (
                <>
                  <input placeholder="Employee Code (auto if blank)" value={empForm.employee_code} onChange={(e) => setEmpForm({ ...empForm, employee_code: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                  <input required type="password" minLength={8} placeholder="Password (8+ chars, 1 number)" value={empForm.password} onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })} className="col-span-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                </>
              )}
            </div>
            <button type="submit" className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">Save Employee</button>
          </form>
        </div>
      )}

      {/* Employee Profile & Documents Modal */}
      {empProfileModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base">{empProfileModal.employee.full_name}</h3>
                <p className="font-mono text-slate-500 dark:text-slate-400">
                  {empProfileModal.employee.employee_code} · {empProfileModal.employee.role_name} · {empProfileModal.employee.designation} · {empProfileModal.employee.employment_type}
                </p>
              </div>
              <button onClick={() => setEmpProfileModal(null)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600" /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl">
              <div><span className="text-slate-500 block">Department</span><span className="font-semibold">{empProfileModal.employee.department_name || '—'}</span></div>
              <div><span className="text-slate-500 block">Phone</span><span className="font-semibold">{empProfileModal.employee.phone || '—'}</span></div>
              <div><span className="text-slate-500 block">License No.</span><span className="font-mono font-semibold">{empProfileModal.employee.license_number || '—'}</span></div>
              <div><span className="text-slate-500 block">Emergency Contact</span><span className="font-semibold">{empProfileModal.employee.emergency_contact || '—'}</span></div>
              <div><span className="text-slate-500 block">Joining Date</span><span className="font-mono">{empProfileModal.employee.joining_date || '—'}</span></div>
              <div><span className="text-slate-500 block">Base Salary</span><span className="font-mono font-semibold">${Number(empProfileModal.employee.base_salary || 0).toLocaleString()}</span></div>
            </div>
            <form onSubmit={handleUploadEmpDoc} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"><Upload className="w-3.5 h-3.5 text-blue-600" /> Upload Employee Document (PDF/JPG/PNG/DOC, max 5MB)</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input placeholder="Document Title" value={empDocTitle} onChange={(e) => setEmpDocTitle(e.target.value)} className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
                <select value={empDocType} onChange={(e) => setEmpDocType(e.target.value)} className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <option value="Contract">Employment Contract</option>
                  <option value="ID Proof">ID / Passport</option>
                  <option value="Licence">Medical / Professional Licence</option>
                  <option value="Appointment Letter">Appointment Letter</option>
                </select>
                <input required type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" onChange={(e) => setEmpDocFile(e.target.files?.[0] || null)} className="text-[11px]" />
              </div>
              <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">Upload Document</button>
            </form>
            <div>
              <h4 className="font-bold text-slate-700 dark:text-slate-300 mb-2">Employee Documents ({empProfileModal.documents?.length || 0})</h4>
              <div className="space-y-1.5">
                {(empProfileModal.documents || []).map((doc: any) => (
                  <div key={doc.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-lg">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{doc.title}</span> <span className="text-slate-500">({doc.doc_type})</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {doc.attachment_id && (
                        <button onClick={() => openAttachment(doc.attachment_id, doc.original_name || doc.title)} className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded font-semibold">
                          View
                        </button>
                      )}
                      <button onClick={() => downloadHrEmployeeDoc(doc.id, doc.original_name || doc.title)} className="px-2 py-1 bg-blue-600 text-white rounded font-semibold inline-flex items-center gap-1">
                        <Download className="w-3 h-3" /> Download
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Department Modal */}
      {deptModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveDepartment} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{editingDept ? `Edit Department — ${editingDept.name}` : 'Create Department'}</h3>
              <button type="button" onClick={() => setDeptModalOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <input required placeholder="Department Name *" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <input placeholder="Department Code (e.g. CARD)" disabled={Boolean(editingDept)} value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl disabled:opacity-60" />
            <select value={deptForm.category} onChange={(e) => setDeptForm({ ...deptForm, category: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="clinical">Clinical</option>
              <option value="diagnostic">Diagnostic</option>
              <option value="administrative">Administrative</option>
              <option value="support">Support &amp; Operations</option>
            </select>
            <select value={deptForm.head_user_id} onChange={(e) => setDeptForm({ ...deptForm, head_user_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">— Assign Department Head (Optional) —</option>
              {(employeesData.employees || []).map((e: any) => (
                <option key={e.user_id} value={e.user_id}>{e.full_name} ({e.role_name})</option>
              ))}
            </select>
            <textarea rows={2} placeholder="Description" value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">Save Department</button>
          </form>
        </div>
      )}

      {/* Record Attendance Modal */}
      {attModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleRecordAttendance} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Record Employee Attendance</h3>
              <button type="button" onClick={() => setAttModalOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select required value={attForm.employee_id} onChange={(e) => setAttForm({ ...attForm, employee_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(employeesData.employees || []).map((e: any) => (
                <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <input required type="date" value={attForm.attendance_date} onChange={(e) => setAttForm({ ...attForm, attendance_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <select value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Present">Present</option>
                <option value="Late">Late</option>
                <option value="Half Day">Half Day</option>
                <option value="Absent">Absent</option>
              </select>
              <input type="time" value={attForm.check_in} onChange={(e) => setAttForm({ ...attForm, check_in: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input type="time" value={attForm.check_out} onChange={(e) => setAttForm({ ...attForm, check_out: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Save Attendance</button>
          </form>
        </div>
      )}

      {/* Attendance Manual Correction Modal */}
      {attCorrectModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCorrectAttendance} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Correct Attendance — {attCorrectModal.employee_name}</h3>
              <button type="button" onClick={() => setAttCorrectModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={attCorrectForm.status} onChange={(e) => setAttCorrectForm({ ...attCorrectForm, status: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Present">Present</option>
                <option value="Late">Late</option>
                <option value="Half Day">Half Day</option>
                <option value="Absent">Absent</option>
              </select>
              <input type="time" value={attCorrectForm.check_in} onChange={(e) => setAttCorrectForm({ ...attCorrectForm, check_in: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input type="time" value={attCorrectForm.check_out} onChange={(e) => setAttCorrectForm({ ...attCorrectForm, check_out: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <textarea
              required
              rows={2}
              placeholder="Mandatory audit reason for manual correction..."
              value={attCorrectForm.reason}
              onChange={(e) => setAttCorrectForm({ ...attCorrectForm, reason: e.target.value })}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl"
            />
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Apply Correction</button>
          </form>
        </div>
      )}

      {/* Leave Request Modal */}
      {leaveModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitLeave} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Submit Leave Request</h3>
              <button type="button" onClick={() => setLeaveModalOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select value={leaveForm.employee_id} onChange={(e) => setLeaveForm({ ...leaveForm, employee_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(employeesData.employees || []).map((e: any) => (
                <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
              ))}
            </select>
            <select value={leaveForm.leave_type} onChange={(e) => setLeaveForm({ ...leaveForm, leave_type: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Casual">Casual Leave (12 days/yr)</option>
              <option value="Sick">Sick Leave (10 days/yr)</option>
              <option value="Annual">Annual Leave (18 days/yr)</option>
            </select>
            <div className="grid grid-cols-2 gap-3">
              <input required type="date" value={leaveForm.start_date} onChange={(e) => setLeaveForm({ ...leaveForm, start_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required type="date" value={leaveForm.end_date} onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <textarea required rows={3} placeholder="Reason for leave..." value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Submit Leave Request</button>
          </form>
        </div>
      )}

      {/* Assign Shift Modal */}
      {shiftModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateShift} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Assign Shift</h3>
              <button type="button" onClick={() => setShiftModalOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select required value={shiftForm.employee_id} onChange={(e) => setShiftForm({ ...shiftForm, employee_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(employeesData.employees || []).map((e: any) => (
                <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
              ))}
            </select>
            <select value={shiftForm.department_id} onChange={(e) => setShiftForm({ ...shiftForm, department_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(employeesData.departments || []).map((d: any) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-2">
              <input required type="date" value={shiftForm.shift_date} onChange={(e) => setShiftForm({ ...shiftForm, shift_date: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required type="time" value={shiftForm.start_time} onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required type="time" value={shiftForm.end_time} onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })} className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <select value={shiftForm.shift_name} onChange={(e) => setShiftForm({ ...shiftForm, shift_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Morning Shift">Morning Shift</option>
              <option value="Evening Shift">Evening Shift</option>
              <option value="Night Shift">Night Shift</option>
              <option value="On-Call Rotation">On-Call Rotation</option>
            </select>
            <input placeholder="Shift Notes (Optional)" value={shiftForm.notes} onChange={(e) => setShiftForm({ ...shiftForm, notes: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Assign Shift</button>
          </form>
        </div>
      )}

      {/* Swap Shifts Modal */}
      {swapModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSwapShifts} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Swap Two Shifts</h3>
              <button type="button" onClick={() => setSwapModalOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <select required value={swapForm.shift_a_id} onChange={(e) => setSwapForm({ ...swapForm, shift_a_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {shiftsList.map((s) => (
                <option key={s.id} value={s.id}>{s.employee_name} — {s.shift_date} ({s.start_time}-{s.end_time})</option>
              ))}
            </select>
            <select required value={swapForm.shift_b_id} onChange={(e) => setSwapForm({ ...swapForm, shift_b_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {shiftsList.map((s) => (
                <option key={s.id} value={s.id}>{s.employee_name} — {s.shift_date} ({s.start_time}-{s.end_time})</option>
              ))}
            </select>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Confirm Shift Swap</button>
          </form>
        </div>
      )}

      {/* Payroll Structure Modal */}
      {structModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSavePayrollStructure} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Salary Structure — {structModal.employee_name}</h3>
              <button type="button" onClick={() => setStructModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label>
                <span className="text-slate-500 block mb-1">Basic Salary ($)</span>
                <input required type="number" min={0} value={structForm.basic_salary} onChange={(e) => setStructForm({ ...structForm, basic_salary: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
              <label>
                <span className="text-slate-500 block mb-1">HRA Allowance ($)</span>
                <input type="number" min={0} value={structForm.hra_allowance} onChange={(e) => setStructForm({ ...structForm, hra_allowance: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
              <label>
                <span className="text-slate-500 block mb-1">Medical Allowance ($)</span>
                <input type="number" min={0} value={structForm.medical_allowance} onChange={(e) => setStructForm({ ...structForm, medical_allowance: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
              <label>
                <span className="text-slate-500 block mb-1">Transport Allowance ($)</span>
                <input type="number" min={0} value={structForm.transport_allowance} onChange={(e) => setStructForm({ ...structForm, transport_allowance: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
              <label>
                <span className="text-slate-500 block mb-1">Tax Rate (%)</span>
                <input type="number" min={0} max={60} step="0.5" value={structForm.tax_rate} onChange={(e) => setStructForm({ ...structForm, tax_rate: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
              <label>
                <span className="text-slate-500 block mb-1">Other Deductions ($)</span>
                <input type="number" min={0} value={structForm.other_deductions} onChange={(e) => setStructForm({ ...structForm, other_deductions: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </label>
            </div>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Save Salary Structure</button>
          </form>
        </div>
      )}

      {/* Vacancy Modal */}
      {vacModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveVacancy} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-3 max-h-[90vh] overflow-y-auto text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{editingVac ? `Edit Vacancy — ${editingVac.vacancy_code}` : 'Create Job Vacancy'}</h3>
              <button type="button" onClick={() => setVacModalOpen(false)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Job Title" value={vacForm.title} onChange={(e) => setVacForm({ ...vacForm, title: e.target.value })} className="col-span-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <select value={vacForm.department_id} onChange={(e) => setVacForm({ ...vacForm, department_id: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                {(employeesData.departments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <select value={vacForm.employment_type} onChange={(e) => setVacForm({ ...vacForm, employment_type: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Full-Time">Full-Time</option>
                <option value="Part-Time">Part-Time</option>
                <option value="Contract">Contract</option>
              </select>
              <input placeholder="Location" value={vacForm.location} onChange={(e) => setVacForm({ ...vacForm, location: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input type="number" min={1} placeholder="Positions" value={vacForm.positions} onChange={(e) => setVacForm({ ...vacForm, positions: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="Required Experience" value={vacForm.required_experience} onChange={(e) => setVacForm({ ...vacForm, required_experience: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input placeholder="Required Qualifications" value={vacForm.required_qualifications} onChange={(e) => setVacForm({ ...vacForm, required_qualifications: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <div>
                <label className="block text-slate-500 mb-1">Opening Date</label>
                <input type="date" value={vacForm.opening_date} onChange={(e) => setVacForm({ ...vacForm, opening_date: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Closing Date</label>
                <input type="date" value={vacForm.closing_date} onChange={(e) => setVacForm({ ...vacForm, closing_date: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              </div>
              {!editingVac && (
                <select value={vacForm.status} onChange={(e) => setVacForm({ ...vacForm, status: e.target.value })} className="col-span-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">
                  <option value="Published">Publish Immediately</option>
                  <option value="Draft">Save as Draft</option>
                  <option value="Pending Approval">Submit for Approver Review</option>
                </select>
              )}
              <textarea required rows={3} placeholder="Role responsibilities & requirements..." value={vacForm.description} onChange={(e) => setVacForm({ ...vacForm, description: e.target.value })} className="col-span-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <button type="submit" className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">Save Vacancy</button>
          </form>
        </div>
      )}

      {/* Reject Candidate Modal */}
      {rejectModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleConfirmRejectApp} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs text-slate-900 dark:text-slate-100">
            <h3 className="font-bold text-base">Reject Candidate — {rejectModal.candidate_name}</h3>
            <textarea required rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Provide clear rejection reason..." className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <div className="flex gap-2">
              <button type="button" onClick={() => setRejectModal(null)} className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button type="submit" className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold">Confirm Rejection</button>
            </div>
          </form>
        </div>
      )}

      {/* Schedule Interview Modal */}
      {schedModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleScheduleInterview} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Schedule Interview — {schedModal.candidate_name}</h3>
              <button type="button" onClick={() => setSchedModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <input required value={schedForm.scheduled_at} onChange={(e) => setSchedForm({ ...schedForm, scheduled_at: e.target.value })} placeholder="YYYY-MM-DD HH:MM" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <select value={schedForm.interviewer_user_id} onChange={(e) => setSchedForm({ ...schedForm, interviewer_user_id: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="">— Assign Staff Interviewer (Optional) —</option>
              {(employeesData.employees || []).map((emp: any) => (
                <option key={emp.user_id} value={emp.user_id}>{emp.full_name} ({emp.role_name})</option>
              ))}
            </select>
            <input placeholder="Or Interviewer Panel Name" value={schedForm.interviewer_name} onChange={(e) => setSchedForm({ ...schedForm, interviewer_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <select value={schedForm.mode} onChange={(e) => setSchedForm({ ...schedForm, mode: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="In-Person">In-Person</option>
              <option value="Video Call">Video Call</option>
              <option value="Panel">Clinical Panel</option>
            </select>
            <textarea rows={2} placeholder="Interview instructions / notes..." value={schedForm.notes} onChange={(e) => setSchedForm({ ...schedForm, notes: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <button type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold">Schedule Interview</button>
          </form>
        </div>
      )}

      {/* Interview Feedback Modal */}
      {feedbackModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveInterviewFeedback} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs text-slate-900 dark:text-slate-100">
            <h3 className="font-bold text-base">Interview Evaluation — {feedbackModal.candidate_name}</h3>
            <div className="grid grid-cols-2 gap-3">
              <select value={feedbackForm.rating} onChange={(e) => setFeedbackForm({ ...feedbackForm, rating: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="5">5 / 5 — Exceptional</option>
                <option value="4">4 / 5 — Strong</option>
                <option value="3">3 / 5 — Satisfactory</option>
                <option value="2">2 / 5 — Below Bar</option>
                <option value="1">1 / 5 — Not Suitable</option>
              </select>
              <select value={feedbackForm.outcome} onChange={(e) => setFeedbackForm({ ...feedbackForm, outcome: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <option value="Passed">Passed</option>
                <option value="Recommended">Recommended</option>
                <option value="On Hold">On Hold</option>
                <option value="Failed">Failed</option>
              </select>
            </div>
            <textarea required rows={3} placeholder="Detailed interview evaluation..." value={feedbackForm.feedback} onChange={(e) => setFeedbackForm({ ...feedbackForm, feedback: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <div className="flex gap-2">
              <button type="button" onClick={() => setFeedbackModal(null)} className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button type="submit" className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold">Save Feedback</button>
            </div>
          </form>
        </div>
      )}

      {/* Issue Offer Modal */}
      {offerModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleIssueOffer} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-3 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Issue Job Offer — {offerModal.candidate_name}</h3>
              <button type="button" onClick={() => setOfferModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required type="number" placeholder="Offered Monthly Salary ($)" value={offerForm.offered_salary} onChange={(e) => setOfferForm({ ...offerForm, offered_salary: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <input required type="date" value={offerForm.joining_date} onChange={(e) => setOfferForm({ ...offerForm, joining_date: e.target.value })} className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
            <select value={offerForm.employment_type} onChange={(e) => setOfferForm({ ...offerForm, employment_type: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <option value="Full-Time">Full-Time</option>
              <option value="Part-Time">Part-Time</option>
              <option value="Contract">Contract</option>
            </select>
            <textarea rows={2} placeholder="Offer terms & benefits summary..." value={offerForm.notes} onChange={(e) => setOfferForm({ ...offerForm, notes: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            <label className="block text-slate-600 dark:text-slate-300">
              Appointment Letter (PDF/Doc, Optional)
              <input type="file" accept=".pdf,.doc,.docx,image/*" onChange={(e) => setOfferLetterFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-[11px]" />
            </label>
            <button type="submit" className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold">Generate &amp; Issue Offer</button>
          </form>
        </div>
      )}

      {/* Candidate Detail Modal */}
      {appDetailModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-3 text-xs max-h-[85vh] overflow-y-auto text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h3 className="font-bold text-base">{appDetailModal.application.candidate_name} ({appDetailModal.application.application_ref})</h3>
              <button onClick={() => setAppDetailModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl space-y-1">
              <div><strong>Vacancy:</strong> {appDetailModal.application.vacancy_title}</div>
              <div><strong>Cover Note:</strong> {appDetailModal.application.cover_note || 'None provided'}</div>
              <div><strong>Current Status:</strong> {appDetailModal.application.status}</div>
            </div>
            <div>
              <h4 className="font-bold mb-1">Timeline &amp; History</h4>
              {(appDetailModal.history || []).map((h: any) => (
                <div key={h.id} className="p-2 bg-slate-50 dark:bg-slate-800/70 rounded-lg mb-1">
                  <strong>{h.from_status || 'Start'} → {h.to_status}</strong> by {h.actor_name || 'System'} · <span className="font-mono">{String(h.created_at).slice(0, 16)}</span>
                  {h.notes && <div className="text-slate-600 dark:text-slate-300">{h.notes}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Vacancy Applicants Modal */}
      {vacApplicantsModal && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full p-6 space-y-3 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h3 className="font-bold text-base">Applicants for {vacApplicantsModal.vacancy.title}</h3>
              <button onClick={() => setVacApplicantsModal(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            {vacApplicantsModal.applicants.map((a) => (
              <div key={a.id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl flex items-center justify-between">
                <div>
                  <div className="font-bold">{a.candidate_name}</div>
                  <div className="text-slate-500">{a.candidate_email} · {a.application_ref}</div>
                </div>
                <span className="font-bold text-blue-700 dark:text-blue-400">{a.status}</span>
              </div>
            ))}
            {vacApplicantsModal.applicants.length === 0 && <p className="text-slate-400 text-center py-4">No applications yet.</p>}
          </div>
        </div>
      )}

      {previewDoc && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-5 space-y-3 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">{previewDoc.title}</h3>
              <button onClick={() => setPreviewDoc(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            {previewDoc.mime.startsWith('image/') ? (
              <img src={previewDoc.url} alt={previewDoc.title} className="max-h-[70vh] mx-auto rounded-lg border border-slate-200 dark:border-slate-700" />
            ) : (
              <iframe src={previewDoc.url} title={previewDoc.title} className="w-full h-[65vh] border border-slate-200 dark:border-slate-700 rounded-lg bg-white" />
            )}
          </div>
        </div>
      )}

      {confirmCloseVac && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 space-y-4 text-xs">
            <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Close Published Vacancy?</h3>
            <p className="text-slate-600 dark:text-slate-300">
              Closing <strong>{confirmCloseVac.title}</strong> ({confirmCloseVac.vacancy_code}) removes it from candidate job listings.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmCloseVac(null)} className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  await handleVacancyStatus(confirmCloseVac.id, 'Closed');
                  setConfirmCloseVac(null);
                }}
                className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold"
              >
                Confirm Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
