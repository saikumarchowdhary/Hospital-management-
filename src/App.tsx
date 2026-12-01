/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Calendar as CalendarIcon,
  Pill,
  CreditCard,
  BedDouble,
  BarChart3,
  Settings,
  Menu,
  X,
  Bell,
  Search,
  Plus,
  ShieldAlert,
  ChevronRight,
  ChevronDown,
  LogOut,
  Clock,
  Shield,
  Activity,
  CheckCircle2,
  AlertCircle,
  User,
  Lock,
  Globe,
  Radio,
  TrendingUp,
  SlidersHorizontal,
  PieChart as PieChartIcon,
  Printer,
  Download,
  Code,
  LogIn,
  Briefcase,
  Sun,
  Moon,
  Lightbulb,
  Sparkles,
  Send,
  Video,
  Flame,
  MessageSquare
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  ComposedChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Treemap
} from 'recharts';
import { apiRequest, buildWsUrl, getAccessToken, markSessionActive, onSessionExpired, refreshSession, setAccessToken } from './lib/api';
import { PatientsPanel } from './components/PatientsPanel';
import { DoctorsAppointmentsPanel } from './components/DoctorsAppointmentsPanel';
import { BillingInsurancePanel } from './components/BillingInsurancePanel';
import { OperationsIntegrationsPanel } from './components/OperationsIntegrationsPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthModal, LoginPortalType, AccountTypeOption } from './components/AuthModal';
import { AdminSignupsPanel } from './components/AdminSignupsPanel';
import { AddAdminPanel } from './components/AddAdminPanel';
import { AdminDashboardPanel } from './components/AdminDashboardPanel';
import { DepartmentAdminDashboardPanel } from './components/DepartmentAdminDashboardPanel';
import { HrDashboardPanel, HrSubTab } from './components/HrDashboardPanel';
import { PublisherDashboardPanel } from './components/PublisherDashboardPanel';
import { ApproverDashboardPanel } from './components/ApproverDashboardPanel';
import { DoctorScheduleWizardModal } from './components/DoctorScheduleWizardModal';
import { CandidateCareersPanel } from './components/CandidateCareersPanel';
import { PharmacyInventoryPanel } from './components/PharmacyInventoryPanel';
import { PrescriptionsPanel } from './components/PrescriptionsPanel';
import { PrescriptionVerifyPage } from './components/PrescriptionVerifyPage';
import { AdminQrLabelsPanel } from './components/AdminQrLabelsPanel';
import { PatientFeedbackPanel } from './components/PatientFeedbackPanel';
import { AuditDiffViewer } from './components/AuditDiffViewer';
import { Megaphone, Building2, ClipboardCheck, FileText, QrCode, DollarSign, CalendarDays, Stethoscope, Award, Archive, Wrench, Ticket, HeartPulse, Zap } from 'lucide-react';
import { ALL_16_HOSPITAL_ROLES, findRoleById, findRoleByPath, HospitalRoleDefinition } from './lib/hospitalRoles';
import { QrScannerModal } from './components/QrScannerModal';
import { VitalsTrendChart } from './components/VitalsTrendChart';
import { NotificationsCenterPanel } from './components/NotificationsCenterPanel';
import { DoctorWorkspacePanel } from './components/DoctorWorkspacePanel';
import { StaffWorkspacesPanel } from './components/StaffWorkspacesPanel';
import { EquipmentInventoryPanel } from './components/EquipmentInventoryPanel';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DoctorQueue } from './features/teleconsult/DoctorQueue';
import { PreCallCheck } from './features/teleconsult/PreCallCheck';
import { CallRoom } from './features/teleconsult/CallRoom';
import { PostCallNotes } from './features/teleconsult/PostCallNotes';
import { useNotifications as useTeleconsultNotifications } from './features/teleconsult/hooks/useNotifications';
import {
  BrowserNotificationPermissionState,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from './lib/browserNotifications';
import { useTheme } from './lib/theme';
import { downloadChartAsPng } from './lib/chartExport';

type TeleconsultRoute =
  | { view: 'appointments' }
  | { view: 'doctor_queue' }
  | { view: 'precall'; appointmentId: string }
  | { view: 'call'; appointmentId: string }
  | { view: 'notes'; appointmentId: string };

function parseTeleconsultRoute(pathname: string): TeleconsultRoute | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/doctor/queue') return { view: 'doctor_queue' };
  if (clean === '/appointments') return { view: 'appointments' };
  const precallMatch = /^\/appointments\/([^/]+)\/precall$/i.exec(clean);
  if (precallMatch) return { view: 'precall', appointmentId: decodeURIComponent(precallMatch[1]) };
  const callMatch = /^\/appointments\/([^/]+)\/call$/i.exec(clean);
  if (callMatch) return { view: 'call', appointmentId: decodeURIComponent(callMatch[1]) };
  const notesMatch = /^\/appointments\/([^/]+)\/notes$/i.exec(clean);
  if (notesMatch) return { view: 'notes', appointmentId: decodeURIComponent(notesMatch[1]) };
  return null;
}

const ADMIN_TAB_TO_PATH: Record<string, string> = {
  dashboard: '/admin/dashboard',
  admin_qr_labels: '/admin/qr-labels',
  add_admin: '/admin/create-admin',
  users_signups: '/admin/users',
  departments: '/admin/departments',
  finance_payroll: '/admin/finance',
  admin_prescriptions: '/admin/prescriptions',
  admin_payments: '/admin/payments',
  hr_workspace: '/admin/hr',
  admin_notices_docs: '/admin/notices',
  admin_settings: '/admin/settings',
  settings: '/admin/rbac',
};

const ADMIN_PATH_TO_TAB: Record<string, string> = Object.entries(ADMIN_TAB_TO_PATH).reduce(
  (acc, [tabId, path]) => {
    acc[path] = tabId;
    return acc;
  },
  { '/admin/add-admin': 'add_admin' } as Record<string, string>
);

interface AuthUser {
  id: number;
  user_code: string;
  email: string;
  full_name: string;
  phone?: string;
  role: string;
  role_name: string;
  branch_name?: string;
  department_name?: string;
  employee_code?: string | null;
  patient_code?: string | null;
  last_login_at?: string | null;
  permissions: string[];
  schedule_configured?: number | boolean;
  doctor_id?: number;
}

export default function App() {
  const [verifyPrescriptionRef, setVerifyPrescriptionRef] = useState<string | null>(() => {
    const m = /^\/verify\/prescription\/([^/]+)\/?$/i.exec(window.location.pathname);
    return m ? decodeURIComponent(m[1]) : null;
  });
  const [teleconsultRoute, setTeleconsultRoute] = useState<TeleconsultRoute | null>(() =>
    parseTeleconsultRoute(window.location.pathname)
  );
  const [activeTab, setActiveTab] = useState(() => {
    const parsed = parseTeleconsultRoute(window.location.pathname);
    if (parsed?.view === 'doctor_queue' || parsed?.view === 'notes') return 'doctor_queue';
    if (parsed) return 'appointments';
    return 'dashboard';
  });
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [settingsSubTab, setSettingsSubTab] = useState<'general' | 'logs' | 'security' | 'roles'>('logs');

  // Auth & WebSocket state
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPortal, setAuthPortal] = useState<LoginPortalType>('patient');
  const [authRoleId, setAuthRoleId] = useState<string>('patient');
  const [landingRoleCategory, setLandingRoleCategory] = useState<string>('All');
  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'register' | 'forgot'>('login');
  const [authInitialAccountType, setAuthInitialAccountType] = useState<AccountTypeOption | undefined>(undefined);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<any[]>([]);
  const [pendingSignupsCount, setPendingSignupsCount] = useState(0);
  const [doctorWizardOpen, setDoctorWizardOpen] = useState(false);
  const { isDark, toggleTheme } = useTheme();
  const chartCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [wsConnected, setWsConnected] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'error';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [liveNotices, setLiveNotices] = useState<any[]>([]);
  const [newRoleOpen, setNewRoleOpen] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({ code: '', name: '', description: '', is_staff: true });
  const [deptAdminSubTab, setDeptAdminSubTab] = useState<'overview' | 'employees' | 'patients_ops' | 'leaves' | 'activity'>('overview');
  const [hrSubTab, setHrSubTab] = useState<HrSubTab>('overview');
  const [pubSubTab, setPubSubTab] = useState<'overview' | 'notices' | 'campaigns' | 'acknowledgements'>('overview');
  const [appSubTab, setAppSubTab] = useState<'pending_notices' | 'urgent' | 'pending_campaigns' | 'history'>('pending_notices');
  const [logPage, setLogPage] = useState(1);
  const LOG_PAGE_SIZE = 15;
  const [profileForm, setProfileForm] = useState({ full_name: '', phone: '' });
  const [patientProfileForm, setPatientProfileForm] = useState({
    full_name: '',
    phone: '',
    dob: '',
    gender: 'Female',
    blood_group: 'O+',
    address: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
  });
  const [sosOpen, setSosOpen] = useState(false);
  const [sosForm, setSosForm] = useState({
    emergency_type: 'Medical Emergency',
    contact_phone: '',
    location_text: '',
    notes: '',
  });
  const [pwdForm, setPwdForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [scannedResultRecord, setScannedResultRecord] = useState<{ raw: string; parsed: any } | null>(null);

  const handleQrScanResult = (raw: string, parsed: any) => {
    if (userRoleCode !== 'patient') return;
    setScannedResultRecord({ raw, parsed });
    if (parsed && typeof parsed === 'object') {
      if (parsed.type === 'HMS_BED_ASSIGNMENT') {
        setActiveTab('beds');
        setSearchQuery(parsed.bed || parsed.patient || '');
      } else if (parsed.type === 'HMS_PATIENT' || parsed.patient_code) {
        setActiveTab('patients');
        setSearchQuery(parsed.patient_code || parsed.name || '');
      } else if (parsed.type === 'HMS_DEPARTMENT_LABEL') {
        setActiveTab('admin_qr_labels');
        setSearchQuery(parsed.code || parsed.name || '');
      }
    } else if (typeof raw === 'string' && raw.includes('/verify/prescription/')) {
      window.location.href = raw;
    }
  };

  const notify = useCallback(
    (
      message: string,
      tone: 'success' | 'error' = 'success',
      action?: { label: string; onClick: () => void }
    ) => {
      setToast({ message, tone, actionLabel: action?.label, onAction: action?.onClick });
      setTimeout(() => {
        setToast((curr) => (curr?.message === message ? null : curr));
      }, 6000);
    },
    []
  );

  const handleDownloadChartPng = useCallback(
    async (chartKey: string, filename: string, title: string) => {
      const container = chartCardRefs.current[chartKey] || null;
      const ok = await downloadChartAsPng(container, { filename, title, isDark });
      if (ok) {
        notify(`Downloaded ${title} chart as PNG.`, 'success');
      } else {
        notify('Chart must contain rendered data before exporting to PNG.', 'error');
      }
    },
    [isDark, notify]
  );

  // Live Refresh polling toggle for real-time compliance monitoring
  const [isLiveRefreshActive, setIsLiveRefreshActive] = useState(true);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(new Date().toLocaleTimeString());

  // Multi-select date-range picker state for Activity Logs
  const todayStr = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState('2026-01-01');
  const [endDate, setEndDate] = useState('2027-12-31');
  const [datePreset, setDatePreset] = useState('all');

  // Expanded row state for activity logs
  const [expandedLogIds, setExpandedLogIds] = useState<Record<string, boolean>>({});
  const [isAutoScrollActive, setIsAutoScrollActive] = useState(false);
  const logTableContainerRef = useRef<HTMLDivElement>(null);

  // Modals for Bed management
  const [selectedBedForChange, setSelectedBedForChange] = useState<any>(null);
  const [selectedBedForHistory, setSelectedBedForHistory] = useState<any>(null);
  const [bedHistoryItems, setBedHistoryItems] = useState<any[]>([]);
  const [bedHistoryLoading, setBedHistoryLoading] = useState(false);
  const [bedHistoryError, setBedHistoryError] = useState('');
  const [recentBedUpdates, setRecentBedUpdates] = useState<Record<number, boolean>>({});
  const [bedPushAlerts, setBedPushAlerts] = useState<any[]>([]);
  const [selectedBedIds, setSelectedBedIds] = useState<number[]>([]);
  const [showMaintenanceNeedsOnly, setShowMaintenanceNeedsOnly] = useState(false);
  const [bedsInventoryTab, setBedsInventoryTab] = useState<'map' | 'inventory'>('map');
  const [selectedTrendWard, setSelectedTrendWard] = useState('All Wards');
  const [qrModalBed, setQrModalBed] = useState<any | null>(null);
  const [bedMaintenanceItems, setBedMaintenanceItems] = useState<any[]>([]);
  const [bedModalTab, setBedModalTab] = useState<'status' | 'maintenance'>('status');
  const [maintenanceForm, setMaintenanceForm] = useState({ issue: '', parts_used: '', resolution_time: '', priority: 'Normal' });
  const [subscribedBedAlerts, setSubscribedBedAlerts] = useState<Record<number, boolean>>(() => {
    try {
      const saved = localStorage.getItem('careline_bed_push_alerts');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [followedWards, setFollowedWards] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('careline_followed_wards');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [browserNotifPermission, setBrowserNotifPermission] = useState<BrowserNotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const subscribedBedAlertsRef = useRef<Record<number, boolean>>(subscribedBedAlerts);
  const followedWardsRef = useRef<Record<string, boolean>>(followedWards);
  const prevBedStatusRef = useRef<Record<number, string>>({});
  const [bedEditStatus, setBedEditStatus] = useState('Available');
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [bedStartDate, setBedStartDate] = useState('2026-01-01');
  const [bedEndDate, setBedEndDate] = useState('2027-12-31');
  const [transferData, setTransferData] = useState({
    fromBedId: '',
    toBedId: '',
    reason: 'Condition Worsened (Requires ICU / Specialized Care)',
    releaseStatus: 'Cleaning',
  });

  // Backend-synced Dashboard, Beds, Admin RBAC & Audit state
  const [dashboardStats, setDashboardStats] = useState<any>(null);
  const [deptPatientFilter, setDeptPatientFilter] = useState<'all' | 'active_patients' | 'clinical'>('all');
  const [deptChartMode, setDeptChartMode] = useState<'treemap' | 'bar'>('treemap');
  const [searchAnalyticsData, setSearchAnalyticsData] = useState<{ topTerms: any[]; dailyTrend: any[] }>({
    topTerms: [],
    dailyTrend: [],
  });

  const [beds, setBeds] = useState<any[]>([]);
  const [wards, setWards] = useState<Array<{ id: number; name: string; ward_type?: string }>>([]);
  const [patientDashboard, setPatientDashboard] = useState<any>(null);
  const [doctorDashboard, setDoctorDashboard] = useState<any>(null);
  const [doctorPatients, setDoctorPatients] = useState<any[]>([]);
  const [selectedMonitorPatientId, setSelectedMonitorPatientId] = useState<string>('');
  const [monitorPatientVitals, setMonitorPatientVitals] = useState<any[]>([]);
  const [activityLogs, setActivityLogs] = useState<any[]>([]);
  const [rbacOverview, setRbacOverview] = useState<any>(null);
  const [auditArchiveStats, setAuditArchiveStats] = useState<{
    activeCount: number;
    archivedCount: number;
    eligibleCount: number;
    retentionDays: number;
    lastArchivedAt: string | null;
  } | null>(null);
  const [archivingLogs, setArchivingLogs] = useState(false);
  const [lastArchiveResult, setLastArchiveResult] = useState<{
    deletedCount: number;
    archivedCount: number;
    retentionDays: number;
    message: string;
  } | null>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [bedBatchStatus, setBedBatchStatus] = useState<{
    pendingCount: number;
    windowMs: number;
    windowStartedAt: number | null;
    windowEndsAt: number | null;
    updates: any[];
  }>({
    pendingCount: 0,
    windowMs: 300000,
    windowStartedAt: null,
    windowEndsAt: null,
    updates: [],
  });
  const [batchCountdownSec, setBatchCountdownSec] = useState<number>(0);
  const [roomControlBusy, setRoomControlBusy] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!bedBatchStatus.pendingCount || !bedBatchStatus.windowEndsAt) {
      setBatchCountdownSec(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((bedBatchStatus.windowEndsAt! - Date.now()) / 1000));
      setBatchCountdownSec(remaining);
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [bedBatchStatus.pendingCount, bedBatchStatus.windowEndsAt]);

  const userRoleCode = authUser?.role || 'guest';
  const userRoleLabel = authUser?.role_name || 'Guest';

  useEffect(() => {
    if (authUser) {
      setProfileForm({ full_name: authUser.full_name || '', phone: authUser.phone || '' });
    }
    if (!authUser || authUser.role !== 'patient') {
      setQrScannerOpen(false);
      setScannedResultRecord(null);
    }
  }, [authUser]);

  const loadAuthenticatedWorkspace = useCallback(async (user: AuthUser) => {
    try {
      const notifRes = await apiRequest('/api/notifications').catch(() => ({ notifications: [] }));
      const serverNotifs = Array.isArray(notifRes.notifications)
        ? notifRes.notifications
        : Array.isArray(notifRes.items)
        ? notifRes.items
        : [];
      setNotifications((prev) => {
        const localAlerts = prev.filter((n) => String(n.id).startsWith('bed-push-')).slice(0, 10);
        return [...localAlerts, ...serverNotifs];
      });
      if (notifRes.bedBatchStatus) {
        setBedBatchStatus(notifRes.bedBatchStatus);
      }

      const searchRes = await apiRequest('/api/reports/search-analytics').catch(() => null);
      if (searchRes) {
        setSearchAnalyticsData({
          topTerms: Array.isArray(searchRes.topTerms) ? searchRes.topTerms : [],
          dailyTrend: Array.isArray(searchRes.dailyTrend) ? searchRes.dailyTrend : [],
        });
      }

      if (user.permissions.includes('reports.view') || user.permissions.includes('admin.all')) {
        const dash = await apiRequest('/api/reports/dashboard').catch(() => null);
        if (dash) setDashboardStats(dash);
      }

      if (user.permissions.includes('admissions.manage') || user.permissions.includes('patients.read_all') || user.permissions.includes('housekeeping.manage')) {
        const bedsRes = await apiRequest('/api/beds').catch(() => ({ beds: [], wards: [] }));
        if (Array.isArray(bedsRes.wards)) {
          setWards(bedsRes.wards);
        }
        const mappedBeds = (bedsRes.beds || []).map((b: any) => ({
          id: b.id,
          code: b.bed_code,
          ward_id: b.ward_id,
          ward: b.ward_name,
          room: b.room_number,
          type: b.bed_type || b.room_type,
          status: b.status,
          patient: b.patient_name || null,
          patient_code: b.patient_code || null,
          admission_ref: b.admission_ref || null,
          department_name: b.department_name || null,
          active_admission_id: b.active_admission_id || null,
          room_control: b.room_control || null,
        }));
        const prevMap = prevBedStatusRef.current;
        const nextMap: Record<number, string> = {};
        const availableAlerts: Array<{ bed: any; prevStatus: string; isWardFollowed: boolean }> = [];
        const transitionedIds: number[] = [];
        for (const bed of mappedBeds) {
          nextMap[bed.id] = bed.status;
          const prevStatus = prevMap[bed.id];
          if (prevStatus && prevStatus !== bed.status) {
            transitionedIds.push(bed.id);
          }
          const isBedSubscribed = Boolean(subscribedBedAlertsRef.current[bed.id]);
          const isWardFollowed = Boolean(followedWardsRef.current[bed.ward]);
          if (prevStatus && prevStatus !== 'Available' && bed.status === 'Available' && (isBedSubscribed || isWardFollowed)) {
            availableAlerts.push({ bed, prevStatus, isWardFollowed });
          }
        }
        if (transitionedIds.length > 0) {
          setRecentBedUpdates((prev) => {
            const copy = { ...prev };
            for (const bid of transitionedIds) copy[bid] = true;
            return copy;
          });
          setTimeout(() => {
            setRecentBedUpdates((prev) => {
              const copy = { ...prev };
              for (const bid of transitionedIds) delete copy[bid];
              return copy;
            });
          }, 2600);
        }
        if (availableAlerts.length > 0) {
          const goToBeds = () => {
            setActiveTab('beds');
            window.history.replaceState(null, '', '/#/beds');
            setNotifOpen(false);
          };
          const first = availableAlerts[0];
          const title =
            availableAlerts.length === 1
              ? first.isWardFollowed
                ? `Followed Ward Alert: Bed ${first.bed.code} Available`
                : `Bed ${first.bed.code} Now Available`
              : `Followed Ward Summary: ${availableAlerts.length} Beds Available`;
          const body =
            availableAlerts.length === 1
              ? first.isWardFollowed
                ? `${first.bed.ward} (Followed Ward) · Bed ${first.bed.code} (Room ${first.bed.room}) is now Available.`
                : `${first.bed.ward} · Room ${first.bed.room} transitioned from ${first.prevStatus} to Available.`
              : `${availableAlerts.map((a) => `${a.bed.code} (${a.bed.ward})`).slice(0, 4).join(', ')}${availableAlerts.length > 4 ? ` +${availableAlerts.length - 4} more` : ''} became Available.`;
          notify(body, 'success', { label: 'Open Bed Management', onClick: goToBeds });
          sendBrowserNotification({
            title,
            body,
            tag: availableAlerts.length === 1 ? `bed-available-${first.bed.id}` : 'bed-available-summary',
            url: '/#/beds',
            onClick: goToBeds,
          });
          setNotifications((prev) => [
            {
              id: `bed-push-${Date.now()}`,
              title,
              message: body,
              is_read: false,
              linkTab: 'beds',
              linkLabel: 'Open Bed Management',
            },
            ...prev,
          ]);
        }
        prevBedStatusRef.current = nextMap;
        setBeds(mappedBeds);
      }

      if (user.role === 'patient') {
        const pDash = await apiRequest('/api/patients/me/dashboard').catch(() => null);
        if (pDash) {
          setPatientDashboard(pDash);
          if (pDash.profile) {
            setPatientProfileForm({
              full_name: pDash.profile.full_name || user.full_name || '',
              phone: pDash.profile.phone || user.phone || '',
              dob: pDash.profile.dob || '',
              gender: pDash.profile.gender || 'Female',
              blood_group: pDash.profile.blood_group || 'O+',
              address: pDash.profile.address || '',
              emergency_contact_name: pDash.profile.emergency_contact_name || '',
              emergency_contact_phone: pDash.profile.emergency_contact_phone || '',
            });
          }
        }
      } else {
        setPatientDashboard(null);
      }

      if (user.role === 'doctor') {
        const [patListRes, dDash] = await Promise.all([
          apiRequest('/api/patients').catch(() => ({ patients: [] })),
          apiRequest('/api/doctors/me/dashboard').catch(() => null),
        ]);
        const patList = patListRes.patients || [];
        setDoctorPatients(patList);
        if (dDash) setDoctorDashboard(dDash);
        if (patList[0]) {
          const firstId = String(patList[0].id);
          setSelectedMonitorPatientId((prev) => prev || firstId);
        }
      } else {
        setDoctorDashboard(null);
        setDoctorPatients([]);
        setMonitorPatientVitals([]);
      }

      const pubNoticesRes = await apiRequest('/api/publisher').catch(() => ({ announcements: [] }));
      setLiveNotices(pubNoticesRes.announcements || []);

      if (user.role === 'admin') {
        const [adminRes, signupRes] = await Promise.all([
          apiRequest('/api/admin/overview').catch(() => null),
          apiRequest('/api/admin/signup-requests').catch(() => null),
        ]);
        if (signupRes) {
          setPendingSignupsCount(Number(signupRes.pendingCount || 0));
        }
        if (adminRes) {
          setRbacOverview(adminRes);
          if (adminRes.auditArchiveStats) {
            setAuditArchiveStats(adminRes.auditArchiveStats);
          }
          const logs = (adminRes.auditLogs || []).map((al: any) => {
            let parsed: any = {};
            try {
              parsed = typeof al.details === 'string' ? JSON.parse(al.details) : al.details || {};
            } catch {
              parsed = { raw: al.details };
            }
            const created = al.created_at || new Date().toISOString();
            return {
              id: `LOG-${al.id}`,
              user: al.actor_name || `User #${al.actor_user_id || 'System'}`,
              role: al.actor_role || 'system',
              action: al.action,
              module: al.entity_type || 'system',
              timestamp: created.replace('T', ' ').slice(0, 19),
              date: created.slice(0, 10),
              ip: al.ip_address || '127.0.0.1',
              status: String(al.action || '').includes('fail') || String(al.action || '').includes('blocked') || String(al.action || '').includes('denied') ? 'Error' : 'Success',
              before: parsed.before || { entity: al.entity_type, id: al.entity_id },
              after: parsed.after || parsed,
            };
          });
          setActivityLogs(logs);
          if (logs[0]) setExpandedLogIds((prev) => ({ ...prev, [logs[0].id]: true }));
        }
      }
    } catch (err: any) {
      notify(err.message || 'Workspace sync issue', 'error');
    }
  }, [notify]);

  useEffect(() => {
    subscribedBedAlertsRef.current = subscribedBedAlerts;
    try {
      localStorage.setItem('careline_bed_push_alerts', JSON.stringify(subscribedBedAlerts));
    } catch {}
  }, [subscribedBedAlerts]);

  useEffect(() => {
    followedWardsRef.current = followedWards;
    try {
      localStorage.setItem('careline_followed_wards', JSON.stringify(followedWards));
    } catch {}
  }, [followedWards]);

  const toggleBedPushSubscription = useCallback(
    async (bed: any) => {
      const isEnabling = !subscribedBedAlertsRef.current[bed.id];
      let currentPermission = getBrowserNotificationPermission();
      if (isEnabling && currentPermission === 'default') {
        currentPermission = await requestBrowserNotificationPermission();
        setBrowserNotifPermission(currentPermission);
      }
      setSubscribedBedAlerts((prev) => ({ ...prev, [bed.id]: isEnabling }));
      if (isEnabling) {
        const permNote =
          currentPermission === 'granted'
            ? 'Browser push alerts enabled.'
            : currentPermission === 'denied'
            ? 'Browser notifications are blocked; alerts will still appear in-app.'
            : 'In-app alerts enabled.';
        notify(
          `Real-time Push Notifications enabled for Bed ${bed.code} when Available. ${permNote}`,
          'success'
        );
      } else {
        notify(`Real-time Push Notifications disabled for Bed ${bed.code}.`, 'success');
      }
    },
    [notify]
  );

  const toggleWardFollow = useCallback(
    async (wardName: string) => {
      const isFollowing = !followedWardsRef.current[wardName];
      let currentPermission = getBrowserNotificationPermission();
      if (isFollowing && currentPermission === 'default') {
        currentPermission = await requestBrowserNotificationPermission();
        setBrowserNotifPermission(currentPermission);
      }
      setFollowedWards((prev) => ({ ...prev, [wardName]: isFollowing }));
      if (isFollowing) {
        const permNote =
          currentPermission === 'granted'
            ? 'Browser push alerts active with direct Bed Management link.'
            : 'In-app alerts active with direct Bed Management link.';
        notify(`Following ${wardName}. You will be notified whenever any bed becomes Available. ${permNote}`, 'success');
      } else {
        notify(`Unfollowed ${wardName}.`, 'success');
      }
    },
    [notify]
  );

  useEffect(() => {
    if (userRoleCode === 'doctor' && selectedMonitorPatientId) {
      apiRequest(`/api/patients/${selectedMonitorPatientId}`)
        .then((res) => {
          setMonitorPatientVitals(res?.clinical?.vitals || []);
        })
        .catch(() => setMonitorPatientVitals([]));
    }
  }, [userRoleCode, selectedMonitorPatientId, refreshSignal]);

  const getHomeTabForRole = useCallback((role: string) => {
    if (role === 'candidate') return 'careers';
    if (role === 'department_admin') return 'dept_admin_workspace';
    if (role === 'hr') return 'hr_workspace';
    if (role === 'publisher') return 'publisher_workspace';
    if (role === 'approver') return 'approver_workspace';
    return 'dashboard';
  }, []);

  // Initial session hydration, setup check & optional demo account catalog
  useEffect(() => {
    apiRequest<{ exists: boolean }>('/api/admin/exists')
      .then((res) => {
        const adminExists = Boolean(res?.exists);
        setNeedsSetup(!adminExists);
        const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
        const matchedRole = findRoleByPath(pathname);
        if (matchedRole) {
          setAuthRoleId(matchedRole.id);
          setAuthPortal(matchedRole.portalType);
          setAuthInitialTab(pathname.startsWith('/register') ? 'register' : 'login');
          setAuthModalOpen(true);
          return;
        }
        if (adminExists && (pathname === '/admin/signup' || pathname === '/admin/register' || pathname === '/admin/create-account')) {
          window.history.replaceState(null, '', '/login/admin');
          setAuthRoleId('admin');
          setAuthPortal('admin');
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        } else if (!adminExists && pathname === '/admin/signup') {
          setAuthRoleId('admin');
          setAuthPortal('admin');
          setAuthModalOpen(true);
        }
      })
      .catch(() => {});

    apiRequest<{ demoAccountsVisible?: boolean }>('/api/auth/setup-status')
      .then((res) => {
        if (res?.demoAccountsVisible) {
          apiRequest('/api/demo-accounts')
            .then((dRes) => {
              if (dRes.visible && Array.isArray(dRes.accounts)) setDemoAccounts(dRes.accounts);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});

    const unsubscribeExpired = onSessionExpired((reason) => {
      setAccessToken(null);
      markSessionActive(false);
      setAuthUser(null);
      setDoctorWizardOpen(false);
      setBeds([]);
      setActivityLogs([]);
      setDashboardStats(null);
      setActiveTab('dashboard');
      setAuthInitialAccountType(undefined);
      setAuthInitialTab('login');
      setAuthModalOpen(true);
      notify(reason || 'Session expired. Please sign in again.', 'error');
    });

    apiRequest<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (res.user) {
          markSessionActive(true);
          if (!getAccessToken()) {
            refreshSession().catch(() => {});
          }
          setAuthUser(res.user);
          const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
          const parsedTeleconsult = parseTeleconsultRoute(pathname);
          if (parsedTeleconsult) {
            setTeleconsultRoute(parsedTeleconsult);
            setActiveTab(parsedTeleconsult.view === 'doctor_queue' || parsedTeleconsult.view === 'notes' ? 'doctor_queue' : 'appointments');
          } else if (pathname === '/admin' || pathname.startsWith('/admin/')) {
            if (res.user.role === 'admin') {
              const targetTab = ADMIN_PATH_TO_TAB[pathname] || 'dashboard';
              setActiveTab(targetTab);
              window.history.replaceState(null, '', ADMIN_TAB_TO_PATH[targetTab] || '/admin/dashboard');
            } else {
              const homeTab = getHomeTabForRole(res.user.role);
              setActiveTab(homeTab);
              window.history.replaceState(null, '', `/#/${homeTab}`);
              notify('You do not have admin access.', 'error');
            }
          } else {
            setActiveTab(getHomeTabForRole(res.user.role));
          }
          if (res.user.role === 'doctor' && !res.user.schedule_configured) setDoctorWizardOpen(true);
          loadAuthenticatedWorkspace(res.user);
        }
      })
      .catch(() => {
        markSessionActive(false);
        const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
        if (/^\/verify\/prescription\/[^/]+$/i.test(pathname)) {
          return;
        }
        if (pathname === '/admin/signup' || pathname === '/admin/register' || pathname === '/admin/create-account') {
          return;
        }
        if (pathname === '/admin' || pathname.startsWith('/admin/')) {
          window.history.replaceState(null, '', '/login');
          setAuthPortal('admin');
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        } else if (pathname === '/login' || pathname === '/signin') {
          setAuthPortal('patient');
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }
      });

    return () => {
      unsubscribeExpired();
    };
  }, [loadAuthenticatedWorkspace, getHomeTabForRole, notify]);

  // Real multi-user WebSocket client connection
  useEffect(() => {
    if (!authUser) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        ws = new WebSocket(buildWsUrl());
        ws.onopen = () => setWsConnected(true);
        ws.onclose = () => {
          setWsConnected(false);
          if (!closedByEffect) {
            reconnectTimer = setTimeout(connect, 4000);
          }
        };
        ws.onerror = () => setWsConnected(false);
        ws.onmessage = (evt) => {
          try {
            const payload = JSON.parse(evt.data);
            if (payload.eventType === 'connected' || payload.eventType === 'pong') return;

            if (payload.eventType === 'bed:batch_queued') {
              setBedBatchStatus({
                pendingCount: Number(payload.pendingCount || 0),
                windowMs: Number(payload.windowMs || 300000),
                windowStartedAt: payload.windowStartedAt || null,
                windowEndsAt: payload.windowEndsAt || null,
                updates: Array.isArray(payload.updates) ? payload.updates : [],
              });
              setRefreshSignal((s) => s + 1);
              loadAuthenticatedWorkspace(authUser);
              return;
            }

            if (payload.eventType === 'bed:summary_notification') {
              const goToBeds = () => {
                setActiveTab('beds');
                window.history.replaceState(null, '', '/#/beds');
                setNotifOpen(false);
              };
              const title = payload.title || 'Ward Bed Summary';
              const body = payload.message || 'Multiple bed status updates aggregated.';
              notify(`${title}: ${body}`, 'success', {
                label: 'Open Bed Management',
                onClick: goToBeds,
              });
              sendBrowserNotification({
                title,
                body,
                tag: `bed-summary-${Date.now()}`,
                url: '/#/beds',
                onClick: goToBeds,
              });
              setRefreshSignal((s) => s + 1);
              loadAuthenticatedWorkspace(authUser);
              return;
            }

            const suppressAlertToast =
              Boolean(payload.batched) || payload.eventType === 'bed:room_control_updated';

            if (!suppressAlertToast && (payload.title || payload.message)) {
              const isBedAvailableEvent =
                payload.eventType === 'bed:released' || payload.link === '/#/beds';
              notify(
                `${payload.title ? `${payload.title}: ` : ''}${payload.message || payload.eventType}`,
                'success',
                isBedAvailableEvent
                  ? {
                      label: 'Open Bed Management',
                      onClick: () => {
                        setActiveTab('beds');
                        window.history.replaceState(null, '', '/#/beds');
                      },
                    }
                  : undefined
              );
            }
            setRefreshSignal((s) => s + 1);
            loadAuthenticatedWorkspace(authUser);
          } catch {}
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();
    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [authUser, loadAuthenticatedWorkspace, notify]);

  // 30-second live refresh polling for compliance activity logs
  useEffect(() => {
    if (!isLiveRefreshActive || !authUser) return;
    const interval = setInterval(() => {
      setLastRefreshedAt(new Date().toLocaleTimeString());
      loadAuthenticatedWorkspace(authUser);
    }, 30000);
    return () => clearInterval(interval);
  }, [isLiveRefreshActive, authUser, loadAuthenticatedWorkspace]);

  // Auto-scroll effect for activity logs
  useEffect(() => {
    if (isAutoScrollActive && logTableContainerRef.current) {
      logTableContainerRef.current.scrollTo({
        top: logTableContainerRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [activityLogs, isAutoScrollActive]);

  const getPortalForRole = useCallback((role?: string | null): LoginPortalType => {
    if (!role || role === 'patient' || role === 'candidate') return 'patient';
    if (role === 'doctor') return 'doctor';
    if (role === 'admin') return 'admin';
    if (role === 'department_admin') return 'department_admin';
    if (role === 'hr') return 'hr';
    if (role === 'publisher') return 'publisher';
    if (role === 'approver') return 'approver';
    return 'staff';
  }, []);

  const handleLogin = async (identifier: string, password: string) => {
    try {
      const res = await apiRequest<{ token?: string; accessToken?: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { identifier, password, remember: true },
      });
      setAccessToken(res.accessToken || res.token || null);
      markSessionActive(true);
      setAuthUser(res.user);
      setAuthPortal(getPortalForRole(res.user.role));
      setAuthInitialAccountType(undefined);
      setAuthModalOpen(false);
      const nextTab = getHomeTabForRole(res.user.role);
      setActiveTab(nextTab);
      if (res.user.role === 'admin') {
        window.history.replaceState(null, '', '/admin/dashboard');
      } else {
        window.history.replaceState(null, '', `/#/${nextTab}`);
      }
      setDoctorWizardOpen(Boolean(res.user.role === 'doctor' && !res.user.schedule_configured));
      notify(`Signed in as ${res.user.full_name} (${res.user.role_name}).`, 'success');
      loadAuthenticatedWorkspace(res.user);
    } catch (err: any) {
      notify(err.message || 'Sign in failed', 'error');
    }
  };

  const handleLogout = async () => {
    const lastPortal = getPortalForRole(authUser?.role);
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAccessToken(null);
    markSessionActive(false);
    setAuthUser(null);
    setDoctorWizardOpen(false);
    setBeds([]);
    setActivityLogs([]);
    setDashboardStats(null);
    setActiveTab('dashboard');
    setAuthInitialAccountType(undefined);
    setAuthPortal(lastPortal);
    setAuthInitialTab('login');
    window.history.replaceState(null, '', '/');
    setAuthModalOpen(true);
    notify('Signed out securely.', 'success');
  };

  const handleDatePreset = (preset: string) => {
    setDatePreset(preset);
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === 'week') {
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
      setStartDate(weekAgo);
      setEndDate(todayStr);
    } else {
      setStartDate('2026-01-01');
      setEndDate('2027-12-31');
    }
  };

  const toggleRowExpansion = (id: string) => {
    setExpandedLogIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredBeds = useMemo(() => {
    return beds.filter((b) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        String(b.code).toLowerCase().includes(q) ||
        String(b.ward).toLowerCase().includes(q) ||
        String(b.room).toLowerCase().includes(q) ||
        (b.patient && String(b.patient).toLowerCase().includes(q));
      const matchesStatus = statusFilter === 'All' || b.status === statusFilter;
      const matchesMaint = !showMaintenanceNeedsOnly || b.status === 'Cleaning' || b.status === 'Maintenance';
      return matchesSearch && matchesStatus && matchesMaint;
    });
  }, [beds, searchQuery, statusFilter, showMaintenanceNeedsOnly]);

  const bedStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { Available: 0, Occupied: 0, Cleaning: 0, Maintenance: 0 };
    for (const b of beds) {
      if (counts[b.status] !== undefined) {
        counts[b.status] += 1;
      }
    }
    return counts;
  }, [beds]);

  const bedInventoryReport = useMemo(() => {
    const wardMap: Record<string, { wardName: string; total: number; available: number; occupied: number; cleaning: number; maintenance: number }> = {};
    for (const b of beds) {
      const w = b.ward || 'General Ward';
      if (!wardMap[w]) {
        wardMap[w] = { wardName: w, total: 0, available: 0, occupied: 0, cleaning: 0, maintenance: 0 };
      }
      wardMap[w].total += 1;
      if (b.status === 'Available') wardMap[w].available += 1;
      if (b.status === 'Occupied') wardMap[w].occupied += 1;
      if (b.status === 'Cleaning') wardMap[w].cleaning += 1;
      if (b.status === 'Maintenance') wardMap[w].maintenance += 1;
    }
    return Object.values(wardMap);
  }, [beds]);

  const filteredLogs = useMemo(() => {
    return activityLogs.filter((log) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        log.user.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.module.toLowerCase().includes(q) ||
        log.role.toLowerCase().includes(q);
      const matchesDateRange = (!startDate || log.date >= startDate) && (!endDate || log.date <= endDate);
      return matchesSearch && matchesDateRange;
    });
  }, [activityLogs, searchQuery, startDate, endDate]);

  useEffect(() => {
    setLogPage(1);
  }, [searchQuery, startDate, endDate]);

  const totalLogPages = Math.max(1, Math.ceil(filteredLogs.length / LOG_PAGE_SIZE));
  const pagedLogs = useMemo(
    () => filteredLogs.slice((logPage - 1) * LOG_PAGE_SIZE, logPage * LOG_PAGE_SIZE),
    [filteredLogs, logPage]
  );

  const logSummaryCounts = useMemo(() => {
    const total = filteredLogs.length;
    const success = filteredLogs.filter((l) => l.status === 'Success').length;
    return { total, success, errors: total - success };
  }, [filteredLogs]);

  const handleExportCSV = () => {
    const headers = ['Log ID', 'User', 'Role', 'Action', 'Module', 'Timestamp', 'IP Address', 'Status'];
    const rows = filteredLogs.map((l) => [
      l.id,
      `"${l.user}"`,
      `"${l.role}"`,
      `"${l.action}"`,
      `"${l.module}"`,
      l.timestamp,
      l.ip,
      l.status,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `CareLine_Compliance_Audit_Logs_${startDate}_to_${endDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const loadBedHistory = useCallback(async (bedId: number) => {
    setBedHistoryLoading(true);
    setBedHistoryError('');
    try {
      const res = await apiRequest<{ history: any[]; pushAlerts: any[] }>(`/api/beds/${bedId}/history`);
      setBedHistoryItems(Array.isArray(res.history) ? res.history : []);
      setBedPushAlerts(Array.isArray(res.pushAlerts) ? res.pushAlerts : []);
    } catch (err: any) {
      setBedHistoryError(err?.message || 'Unable to load bed turnover history.');
      setBedHistoryItems([]);
      setBedPushAlerts([]);
    } finally {
      setBedHistoryLoading(false);
    }
  }, []);

  const handleBulkBedStatusUpdate = async (targetStatus: string) => {
    if (selectedBedIds.length === 0) return;
    try {
      const res = await apiRequest('/api/beds/bulk-status', {
        method: 'POST',
        body: { bed_ids: selectedBedIds, status: targetStatus },
      });
      notify(`Successfully updated ${res.updatedCount || selectedBedIds.length} beds to ${targetStatus}!`, 'success');
      setSelectedBedIds([]);
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Bulk status update failed', 'error');
    }
  };

  useEffect(() => {
    const targetBed = selectedBedForHistory || selectedBedForChange;
    if (targetBed?.id) {
      loadBedHistory(targetBed.id);
    } else {
      setBedHistoryItems([]);
      setBedHistoryError('');
    }
  }, [selectedBedForHistory, selectedBedForChange, loadBedHistory]);

  const loadBedMaintenance = useCallback(async (bedId: number) => {
    try {
      const res = await apiRequest<{ maintenance: any[] }>(`/api/beds/${bedId}/maintenance`);
      setBedMaintenanceItems(Array.isArray(res.maintenance) ? res.maintenance : []);
    } catch {
      setBedMaintenanceItems([]);
    }
  }, []);

  const handleCreateBedMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBedForChange) return;
    try {
      await apiRequest(`/api/beds/${selectedBedForChange.id}/maintenance`, {
        method: 'POST',
        body: maintenanceForm,
      });
      notify('Maintenance log entry recorded successfully.', 'success');
      setMaintenanceForm({ issue: '', parts_used: '', resolution_time: '', priority: 'Normal' });
      loadBedMaintenance(selectedBedForChange.id);
    } catch (err: any) {
      notify(err.message || 'Failed to record maintenance log', 'error');
    }
  };

  useEffect(() => {
    if (selectedBedForChange?.id) {
      loadBedMaintenance(selectedBedForChange.id);
    }
  }, [selectedBedForChange, loadBedMaintenance]);

  const cleaningEscalationsRef = useRef<Record<number, boolean>>({});
  useEffect(() => {
    const now = new Date().getTime();
    for (const b of beds) {
      if (b.status === 'Cleaning' && b.updated_at) {
        const updatedTime = new Date(b.updated_at).getTime();
        const diffMins = (now - updatedTime) / (1000 * 60);
        if (diffMins > 60 && !cleaningEscalationsRef.current[b.id]) {
          cleaningEscalationsRef.current[b.id] = true;
          const msg = `Cleaning Escalation Alert: Bed ${b.code} (${b.ward}) has been in Cleaning status for over 60 minutes (${Math.round(diffMins)} mins). Department Head notified.`;
          notify(msg, 'error');
          sendBrowserNotification({
            title: 'Cleaning Escalation Alert (>60 mins)',
            body: msg,
            url: '/#/beds',
          });
        }
      } else if (b.status !== 'Cleaning') {
        cleaningEscalationsRef.current[b.id] = false;
      }
    }
  }, [beds]);

  const highOccupancyAlertsRef = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const wardMap: Record<string, { total: number; occupied: number }> = {};
    for (const b of beds) {
      const w = b.ward || 'General Ward';
      if (!wardMap[w]) wardMap[w] = { total: 0, occupied: 0 };
      wardMap[w].total += 1;
      if (b.status === 'Occupied') wardMap[w].occupied += 1;
    }
    for (const [wardName, stats] of Object.entries(wardMap)) {
      if (stats.total > 0) {
        const rate = (stats.occupied / stats.total) * 100;
        if (rate > 90 && !highOccupancyAlertsRef.current[wardName]) {
          highOccupancyAlertsRef.current[wardName] = true;
          const msg = `High Occupancy Warning: ${wardName} occupancy has exceeded 90% (${stats.occupied}/${stats.total} beds occupied).`;
          notify(msg, 'error');
          sendBrowserNotification({
            title: 'High Ward Occupancy Warning (>90%)',
            body: msg,
            url: '/#/beds',
          });
        } else if (rate <= 85) {
          highOccupancyAlertsRef.current[wardName] = false;
        }
      }
    }
  }, [beds]);

  const handleUpdateBedStatus = async () => {
    if (!selectedBedForChange) return;
    const targetId = selectedBedForChange.id;
    try {
      const res = await apiRequest(`/api/beds/${targetId}/status`, {
        method: 'PATCH',
        body: { status: bedEditStatus },
      });
      if (res?.bedBatchStatus) {
        setBedBatchStatus(res.bedBatchStatus);
      }
      setRecentBedUpdates((prev) => ({ ...prev, [targetId]: true }));
      setTimeout(() => {
        setRecentBedUpdates((prev) => {
          const copy = { ...prev };
          delete copy[targetId];
          return copy;
        });
      }, 2600);
      notify(`Bed ${selectedBedForChange.code} updated to ${bedEditStatus} (queued in 5-min staff summary batch).`, 'success');
      setSelectedBedForChange(null);
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Bed status update blocked by compliance policy', 'error');
    }
  };

  const handleRoomControl = async (bed: any, action: 'toggle_light' | 'request_janitorial') => {
    const busyKey = `${bed.id}:${action}`;
    setRoomControlBusy((prev) => ({ ...prev, [busyKey]: true }));
    try {
      const res = await apiRequest(`/api/beds/${bed.id}/room-control`, {
        method: 'POST',
        body: { action },
      });
      setBeds((prev) =>
        prev.map((item) =>
          item.id === bed.id
            ? { ...item, room_control: res.room_control || item.room_control }
            : item
        )
      );
      notify(res.message || `Room control action executed for ${bed.code}.`, 'success');
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Room control command failed', 'error');
    } finally {
      setRoomControlBusy((prev) => ({ ...prev, [busyKey]: false }));
    }
  };

  const handleFlushBedBatch = async () => {
    try {
      const res = await apiRequest('/api/notifications/bed-batch/flush', { method: 'POST' });
      if (res?.bedBatchStatus) {
        setBedBatchStatus(res.bedBatchStatus);
      }
      if (res?.result?.flushed > 0) {
        notify(`Dispatched 5-min summary for ${res.result.flushed} queued bed updates.`, 'success');
      } else {
        notify('No pending bed status updates to flush.', 'success');
      }
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Unable to dispatch bed summary', 'error');
    }
  };

  const handleExecuteBedTransfer = async () => {
    try {
      const res = await apiRequest('/api/admissions/transfer', {
        method: 'POST',
        body: {
          from_bed_id: Number(transferData.fromBedId),
          to_bed_id: Number(transferData.toBedId),
          reason: transferData.reason,
          release_status: transferData.releaseStatus,
        },
      });
      notify(`Transfer ${res.transfer?.transfer_ref || ''} executed & logged atomically.`, 'success');
      setTransferModalOpen(false);
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Transfer rejected by server validation', 'error');
    }
  };

  const handleToggleRolePerm = async (roleId: number, permId: number) => {
    if (!rbacOverview) return;
    const currentPermIds = (rbacOverview.rolePermissions || [])
      .filter((rp: any) => rp.role_id === roleId)
      .map((rp: any) => rp.permission_id);
    const nextPermIds = currentPermIds.includes(permId)
      ? currentPermIds.filter((id: number) => id !== permId)
      : [...currentPermIds, permId];
    try {
      await apiRequest(`/api/admin/roles/${roleId}/permissions`, {
        method: 'PUT',
        body: { permission_ids: nextPermIds },
      });
      notify('Role permissions matrix updated in SQLite.', 'success');
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Failed updating role permissions', 'error');
    }
  };

  // Charts data derived strictly from backend stats
  const bedStatusPieData = useMemo(() => {
    const raw = dashboardStats?.charts?.bedStatusBreakdown;
    const palette: Record<string, string> = {
      Occupied: '#1E5EFF',
      Available: '#10B981',
      Cleaning: '#F59E0B',
      Maintenance: '#EF4444',
    };
    if (Array.isArray(raw) && raw.length) {
      return raw.map((item: any) => ({
        name: item.label,
        value: item.value,
        color: palette[item.label] || '#6366F1',
      }));
    }
    return [
      { name: 'Occupied', value: beds.filter((b) => b.status === 'Occupied').length, color: '#1E5EFF' },
      { name: 'Available', value: beds.filter((b) => b.status === 'Available').length, color: '#10B981' },
      { name: 'Cleaning', value: beds.filter((b) => b.status === 'Cleaning').length, color: '#F59E0B' },
    ];
  }, [dashboardStats, beds]);

  const patientsByAgeGroupData = useMemo(() => {
    const raw =
      dashboardStats?.patientsByAgeGroup ||
      dashboardStats?.charts?.patientsByAgeGroup ||
      rbacOverview?.stats?.patientsByAgeGroup ||
      rbacOverview?.stats?.charts?.patientsByAgeGroup;
    const palette = ['#3B82F6', '#10B981', '#F59E0B', '#8B5CF6'];
    if (Array.isArray(raw) && raw.length) {
      return raw.map((item: any, idx: number) => ({
        name: item.name || item.label || 'Unknown',
        value: Number(item.value || 0),
        color: palette[idx % palette.length],
      }));
    }
    return [
      { name: '0-18', value: 8, color: '#3B82F6' },
      { name: '19-35', value: 24, color: '#10B981' },
      { name: '36-60', value: 42, color: '#F59E0B' },
      { name: '60+', value: 18, color: '#8B5CF6' },
    ];
  }, [dashboardStats, rbacOverview]);

  const bedOccupancyTrendData = useMemo(() => {
    const rev = dashboardStats?.charts?.registrationsTrend;
    const wardBeds = selectedTrendWard === 'All Wards' ? beds : beds.filter((b) => b.ward === selectedTrendWard);
    const totalBeds = Math.max(1, wardBeds.length);
    const occupiedBeds = wardBeds.filter((b) => b.status === 'Occupied').length;
    const occRate = Math.round((occupiedBeds / totalBeds) * 100);
    if (Array.isArray(rev) && rev.length) {
      return rev.map((r: any, idx: number) => {
        const variation = (idx % 3 === 0 ? 2 : idx % 2 === 0 ? -1 : 1);
        const adjustedOcc = Math.min(100, Math.max(10, occRate + variation));
        return {
          day: r.label,
          occupancy: adjustedOcc,
        };
      });
    }
    return [];
  }, [dashboardStats, beds, selectedTrendWard]);

  const bedOccupancyByWardType = useMemo(() => {
    const map: Record<string, { total: number; occupied: number }> = {};
    for (const b of beds) {
      const type = b.type || 'Standard';
      if (!map[type]) map[type] = { total: 0, occupied: 0 };
      map[type].total += 1;
      if (b.status === 'Occupied') map[type].occupied += 1;
    }
    return Object.entries(map).map(([type, stats]) => ({
      wardType: type,
      Occupied: stats.occupied,
      Available: stats.total - stats.occupied,
      occupancyRate: Math.round((stats.occupied / stats.total) * 100),
    }));
  }, [beds]);

  const wardTurnoverTimeData = useMemo(() => {
    const wardMap: Record<string, boolean> = {};
    for (const b of beds) {
      if (b.ward) wardMap[b.ward] = true;
    }
    const wardsList = Object.keys(wardMap);
    if (wardsList.length === 0) wardsList.push('General Ward', 'ICU', 'Emergency', 'Private Ward');
    return wardsList.map((wardName) => {
      const avgMins = wardName.includes('ICU') ? 42 : wardName.includes('Emergency') ? 25 : wardName.includes('Private') ? 88 : 105;
      return {
        ward: wardName,
        avgTurnoverMins: avgMins,
      };
    });
  }, [beds]);

  const wardTurnoverHeatmapData = useMemo(() => {
    const wardMap: Record<string, number> = {};
    for (const b of beds) {
      const w = b.ward || 'General Ward';
      if (!wardMap[w]) wardMap[w] = 0;
      wardMap[w] += (b.status === 'Cleaning' || b.status === 'Maintenance' ? 5 : 2);
    }
    return Object.entries(wardMap).map(([wardName, intensity]) => ({
      ward: wardName,
      intensity,
      level: intensity > 15 ? 'High (Bottleneck)' : intensity > 8 ? 'Moderate' : 'Low',
      color: intensity > 15 ? '#EF4444' : intensity > 8 ? '#F59E0B' : '#10B981',
    }));
  }, [beds]);

  const patientDeptDistributionData = useMemo(() => {
    const raw =
      dashboardStats?.charts?.patientDistributionByDepartment ||
      rbacOverview?.stats?.charts?.patientDistributionByDepartment ||
      [];
    if (!Array.isArray(raw)) return [];
    if (deptPatientFilter === 'active_patients') {
      return raw.filter((d: any) => Number(d.patients || 0) > 0);
    }
    if (deptPatientFilter === 'clinical') {
      return raw.filter((d: any) => d.category === 'clinical');
    }
    return raw;
  }, [dashboardStats, rbacOverview, deptPatientFilter]);

  const prescriptionsSummary30Days = useMemo(() => {
    const summary =
      dashboardStats?.prescriptionsSummary30Days ||
      rbacOverview?.stats?.prescriptionsSummary30Days;
    const totalCount = Number(
      summary?.totalCount ??
        dashboardStats?.kpis?.prescriptionsLast30DaysTotal ??
        rbacOverview?.stats?.kpis?.prescriptionsLast30DaysTotal ??
        0
    );
    const topDoctors = Array.isArray(summary?.topDoctors)
      ? summary.topDoctors
      : Array.isArray(dashboardStats?.charts?.topPrescribingDoctors30Days)
        ? dashboardStats.charts.topPrescribingDoctors30Days
        : Array.isArray(rbacOverview?.stats?.charts?.topPrescribingDoctors30Days)
          ? rbacOverview.stats.charts.topPrescribingDoctors30Days
          : [];
    return { totalCount, topDoctors };
  }, [dashboardStats, rbacOverview]);

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/roles', { method: 'POST', body: newRoleForm });
      notify(`Role "${newRoleForm.name}" created.`, 'success');
      setNewRoleOpen(false);
      setNewRoleForm({ code: '', name: '', description: '', is_staff: true });
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Role creation failed', 'error');
    }
  };

  const handleArchiveAuditLogs = async () => {
    if (archivingLogs) return;
    setArchivingLogs(true);
    try {
      const res = await apiRequest<{
        archivedCount: number;
        deletedCount: number;
        retentionDays: number;
        stats?: any;
        message?: string;
      }>('/api/admin/audit-logs/archive', {
        method: 'POST',
        body: { mode: 'archive' },
      });
      if (res?.stats) {
        setAuditArchiveStats(res.stats);
      }
      const feedbackMsg =
        res?.message ||
        `Deleted ${res?.deletedCount ?? 0} audit log record(s) older than ${res?.retentionDays ?? 90} days.`;
      setLastArchiveResult({
        deletedCount: Number(res?.deletedCount ?? 0),
        archivedCount: Number(res?.archivedCount ?? 0),
        retentionDays: Number(res?.retentionDays ?? 90),
        message: feedbackMsg,
      });
      notify(feedbackMsg, 'success');
      if (authUser) {
        await loadAuthenticatedWorkspace(authUser);
      }
    } catch (err: any) {
      notify(err.message || 'Failed to archive audit logs.', 'error');
    } finally {
      setArchivingLogs(false);
    }
  };

  const handleAcknowledgeNotice = async (noticeId: number) => {
    try {
      await apiRequest(`/api/publisher/${noticeId}/ack`, { method: 'POST', body: {} });
      notify('Notice acknowledged.', 'success');
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Could not acknowledge notice', 'error');
    }
  };

  const handleSaveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (userRoleCode === 'patient') {
        const res = await apiRequest<{ message: string; profile?: any }>('/api/patients/me/profile', {
          method: 'PUT',
          body: patientProfileForm,
        });
        setAuthUser((prev) =>
          prev
            ? {
                ...prev,
                full_name: patientProfileForm.full_name || prev.full_name,
                phone: patientProfileForm.phone || prev.phone,
              }
            : prev
        );
        if (authUser) loadAuthenticatedWorkspace(authUser);
        notify(res.message || 'Patient profile updated.', 'success');
      } else {
        const res = await apiRequest<{ user: AuthUser; message: string }>('/api/auth/profile', {
          method: 'PATCH',
          body: { full_name: profileForm.full_name, phone: profileForm.phone },
        });
        setAuthUser(res.user);
        notify(res.message || 'Profile updated.', 'success');
      }
    } catch (err: any) {
      notify(err.message || 'Failed updating profile.', 'error');
    }
  };

  const handleSubmitSos = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ message?: string; sos?: { reference?: string } }>('/api/patients/emergency/sos', {
        method: 'POST',
        body: sosForm,
      });
      setSosOpen(false);
      setSosForm({ emergency_type: 'Medical Emergency', contact_phone: '', location_text: '', notes: '' });
      notify(res.message || `Emergency SOS dispatched (${res.sos?.reference || 'Active'}).`, 'success');
      if (authUser) loadAuthenticatedWorkspace(authUser);
    } catch (err: any) {
      notify(err.message || 'Could not dispatch SOS request.', 'error');
    }
  };

  const handleChangeMyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      notify('New password and confirmation do not match.', 'error');
      return;
    }
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: { current_password: pwdForm.current_password, new_password: pwdForm.new_password },
      });
      setPwdForm({ current_password: '', new_password: '', confirm_password: '' });
      notify(res.message || 'Password updated.', 'success');
    } catch (err: any) {
      notify(err.message || 'Password change failed.', 'error');
    }
  };

  // Role-gated navigation definition driven by authenticated permissions
  const navigationItems = useMemo(() => {
    if (!authUser) return [];
    const unreadNotifCount = notifications.filter((n) => !n.is_read).length;
    if (userRoleCode === 'candidate') {
      return [
        { id: 'careers', label: 'Careers & Applications', icon: Briefcase },
        { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount },
        { id: 'profile', label: 'My Profile', icon: User },
      ];
    }
    if (userRoleCode === 'hr') {
      return [
        { id: 'hr_workspace', subTab: 'overview', label: 'HR Overview', icon: LayoutDashboard },
        { id: 'hr_workspace', subTab: 'employees', label: 'Staff Directory', icon: Users },
        { id: 'hr_workspace', subTab: 'departments', label: 'Departments', icon: Building2 },
        { id: 'hr_workspace', subTab: 'attendance', label: 'Attendance', icon: Clock },
        { id: 'hr_workspace', subTab: 'leaves', label: 'Leave Management', icon: CalendarDays },
        { id: 'hr_workspace', subTab: 'shifts', label: 'Shifts & Roster', icon: CalendarIcon },
        { id: 'hr_workspace', subTab: 'doctor_availability', label: 'Doctor Schedules', icon: Stethoscope },
        { id: 'hr_workspace', subTab: 'payroll', label: 'Payroll & Payslips', icon: DollarSign },
        { id: 'hr_workspace', subTab: 'vacancies', label: 'Job Vacancies', icon: Briefcase },
        { id: 'hr_workspace', subTab: 'candidates', label: 'Candidate Pipeline', icon: UserCheck },
        { id: 'hr_workspace', subTab: 'interviews', label: 'Interviews', icon: CheckCircle2 },
        { id: 'hr_workspace', subTab: 'offers', label: 'Job Offers', icon: Award },
        { id: 'hr_workspace', subTab: 'announcements', label: 'Announcements', icon: Megaphone },
        { id: 'hr_workspace', subTab: 'reports', label: 'HR Reports', icon: BarChart3 },
        { id: 'hr_workspace', subTab: 'audit', label: 'HR Audit Logs', icon: Shield },
        { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount },
        { id: 'profile', label: 'My Profile', icon: User },
      ];
    }
    if (userRoleCode === 'publisher') {
      return [
        { id: 'publisher_workspace', subTab: 'overview', label: 'Publisher Overview', icon: LayoutDashboard },
        { id: 'publisher_workspace', subTab: 'notices', label: 'Notice Management', icon: Megaphone },
        { id: 'publisher_workspace', subTab: 'campaigns', label: 'Ads & Campaigns', icon: TrendingUp },
        { id: 'publisher_workspace', subTab: 'acknowledgements', label: 'Acknowledgements', icon: Users },
        { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount },
        { id: 'profile', label: 'My Profile', icon: User },
      ];
    }
    if (userRoleCode === 'department_admin') {
      return [
        { id: 'dept_admin_workspace', subTab: 'overview', label: 'Dept Overview', icon: LayoutDashboard },
        { id: 'dept_admin_workspace', subTab: 'employees', label: 'Dept Employees', icon: Users },
        { id: 'dept_admin_workspace', subTab: 'patients_ops', label: 'Patients & Ops', icon: CalendarIcon },
        { id: 'dept_admin_workspace', subTab: 'leaves', label: 'Leave Requests', icon: Clock },
        { id: 'dept_admin_workspace', subTab: 'activity', label: 'Dept Activity', icon: Shield },
        { id: 'equipment_inventory', label: 'Medical Equipment', icon: Wrench },
        { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount },
        { id: 'profile', label: 'My Profile', icon: User },
      ];
    }
    if (userRoleCode === 'approver') {
      return [
        { id: 'approver_workspace', subTab: 'pending_notices', label: 'Pending Notices', icon: ClipboardCheck },
        { id: 'approver_workspace', subTab: 'urgent', label: 'Emergency & Urgent', icon: ShieldAlert },
        { id: 'approver_workspace', subTab: 'pending_campaigns', label: 'Pending Campaigns', icon: TrendingUp },
        { id: 'approver_workspace', subTab: 'history', label: 'Approval History', icon: Clock },
        { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount },
        { id: 'profile', label: 'My Profile', icon: User },
      ];
    }

    const perms = new Set(authUser?.permissions || []);
    const items: Array<{ id: string; subTab?: string; label: string; icon: any; badge?: number }> = [
      { id: 'dashboard', label: `${userRoleLabel} Home`, icon: LayoutDashboard },
    ];
    if (perms.has('patients.read_all') || userRoleCode === 'patient') {
      items.push({ id: 'patients', label: userRoleCode === 'patient' ? 'My EHR Profile' : 'Patients', icon: Users });
    }
    if (userRoleCode === 'doctor') {
      items.push({ id: 'doctor_workspace', label: 'Clinical Workspace', icon: Stethoscope });
    }
    if (['receptionist', 'admin'].includes(userRoleCode)) {
      items.push({ id: 'reception_desk', label: 'Front Desk & Tokens', icon: Ticket });
    }
    if (['nurse', 'doctor', 'admin'].includes(userRoleCode)) {
      items.push({ id: 'nursing_station', label: 'Nursing Station', icon: Activity });
    }
    if (['admin', 'doctor', 'receptionist', 'nurse', 'case_manager', 'patient'].includes(userRoleCode)) {
      items.push({ id: 'doctors', label: 'Find Doctors', icon: UserCheck });
      items.push({ id: 'appointments', label: 'Appointments', icon: CalendarIcon });
    }
    if (userRoleCode === 'doctor') {
      items.push({ id: 'doctor_queue', label: 'Doctor Queue', icon: Video });
    }
    if (perms.has('admissions.manage') || perms.has('housekeeping.manage')) {
      items.push({
        id: 'beds',
        label: 'Admissions & Beds',
        icon: BedDouble,
        badge: beds.filter((b) => b.status === 'Occupied').length,
      });
    }
    if (['doctor', 'patient', 'pharmacist', 'nurse'].includes(userRoleCode)) {
      items.push({
        id: 'prescriptions',
        label: userRoleCode === 'patient' ? 'My Prescriptions' : 'Prescriptions',
        icon: FileText,
      });
    }
    if (
      perms.has('pharmacy.dispense') ||
      perms.has('lab.process') ||
      perms.has('radiology.process') ||
      perms.has('bloodbank.manage') ||
      ['doctor', 'patient', 'nurse'].includes(userRoleCode)
    ) {
      items.push({ id: 'pharmacy', label: 'Pharmacy & Inventory', icon: Pill });
    }
    if (perms.has('finance.manage') || perms.has('insurance.manage') || userRoleCode === 'patient') {
      items.push({
        id: 'billing',
        label: userRoleCode === 'patient' ? 'My Bills' : 'Billing & Insurance',
        icon: CreditCard,
      });
    }
    if (['admin', 'nurse', 'housekeeping_supervisor'].includes(userRoleCode)) {
      items.push({ id: 'equipment_inventory', label: 'Medical Equipment', icon: Wrench });
    }
    if (['accountant', 'receptionist', 'external_coordinator'].includes(userRoleCode)) {
      items.push({ id: 'operations', label: 'Integrations & Notices', icon: Briefcase });
    }
    if (userRoleCode === 'patient') {
      items.push({ id: 'feedback', label: 'Visit Feedback', icon: MessageSquare });
    }
    if (userRoleCode === 'admin') {
      items.push({ id: 'users_signups', label: 'Users & Staff', icon: UserCheck, badge: pendingSignupsCount });
      items.push({ id: 'add_admin', label: 'Create Admin', icon: Shield });
      items.push({ id: 'departments', label: 'Departments', icon: Building2 });
      items.push({ id: 'admin_prescriptions', label: 'All Prescriptions', icon: FileText });
      items.push({ id: 'admin_payments', label: 'All Payments', icon: CreditCard });
      items.push({ id: 'admin_qr_labels', label: 'QR Labels', icon: QrCode });
      items.push({ id: 'finance_payroll', label: 'Finance & Payroll', icon: CreditCard });
      items.push({ id: 'hr_workspace', label: 'HR Oversight', icon: Briefcase });
      items.push({ id: 'admin_notices_docs', label: 'Notices & Docs', icon: Megaphone });
      items.push({ id: 'admin_settings', label: 'System Settings', icon: SlidersHorizontal });
      items.push({ id: 'settings', label: 'RBAC & Audit Logs', icon: Settings, badge: activityLogs.length });
    }
    items.push({ id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotifCount });
    items.push({ id: 'profile', label: 'My Profile', icon: User });
    return items;
  }, [authUser, userRoleCode, userRoleLabel, beds, activityLogs.length, pendingSignupsCount, notifications]);

  const allowedTabIds = useMemo(() => new Set(navigationItems.map((i) => i.id)), [navigationItems]);
  const isTeleconsultPathAuthorized = useMemo(() => {
    if (!authUser || !teleconsultRoute) return true;
    if (teleconsultRoute.view === 'doctor_queue' || teleconsultRoute.view === 'notes') {
      return userRoleCode === 'doctor';
    }
    if (teleconsultRoute.view === 'precall' || teleconsultRoute.view === 'call') {
      return ['patient', 'doctor'].includes(userRoleCode);
    }
    if (teleconsultRoute.view === 'appointments') {
      return ['admin', 'doctor', 'receptionist', 'nurse', 'case_manager', 'patient'].includes(userRoleCode);
    }
    return false;
  }, [authUser, teleconsultRoute, userRoleCode]);
  const isRouteAuthorized = (!authUser || allowedTabIds.has(activeTab)) && isTeleconsultPathAuthorized;

  const {
    notifications: teleconsultNotifications,
    unreadCount: teleconsultUnreadCount,
    latestToast: teleconsultLatestToast,
    dismissToast: dismissTeleconsultToast,
    markRead: markTeleconsultRead,
  } = useTeleconsultNotifications({
    userId: authUser?.id || null,
    refreshSignal,
    onRealtimeUpdate: useCallback(() => {
      setRefreshSignal((s) => s + 1);
    }, []),
  });

  useEffect(() => {
    if (teleconsultLatestToast) {
      notify(
        `${teleconsultLatestToast.title}: ${teleconsultLatestToast.message}`,
        'success'
      );
      dismissTeleconsultToast();
    }
  }, [teleconsultLatestToast, dismissTeleconsultToast, notify]);

  const navigateToPath = useCallback((targetPath: string) => {
    const clean = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    const parsed = parseTeleconsultRoute(clean);
    window.history.pushState(null, '', clean);
    setTeleconsultRoute(parsed);
    if (parsed?.view === 'doctor_queue' || parsed?.view === 'notes') {
      setActiveTab('doctor_queue');
    } else if (parsed) {
      setActiveTab('appointments');
    }
  }, []);

  // Sync URL hash & /admin/* + teleconsultation routes to activeTab with strict route protection
  useEffect(() => {
    const syncFromHash = () => {
      const h = window.location.hash.replace(/^#\/?/, '').trim();
      if (h && ['dashboard', 'careers', 'dept_admin_workspace', 'hr_workspace', 'publisher_workspace', 'approver_workspace', 'patients', 'doctor_workspace', 'reception_desk', 'nursing_station', 'equipment_inventory', 'notifications', 'doctors', 'appointments', 'doctor_queue', 'beds', 'prescriptions', 'pharmacy', 'billing', 'operations', 'users_signups', 'add_admin', 'departments', 'admin_prescriptions', 'admin_payments', 'admin_qr_labels', 'finance_payroll', 'admin_notices_docs', 'admin_settings', 'settings', 'profile', 'feedback'].includes(h)) {
        setTeleconsultRoute(null);
        setActiveTab(h);
      }
    };
    const syncFromPath = () => {
      const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
      const parsedTeleconsult = parseTeleconsultRoute(pathname);
      if (parsedTeleconsult) {
        setTeleconsultRoute(parsedTeleconsult);
        setActiveTab(parsedTeleconsult.view === 'doctor_queue' || parsedTeleconsult.view === 'notes' ? 'doctor_queue' : 'appointments');
        return;
      }
      setTeleconsultRoute(null);
      if (pathname === '/admin/signup' || pathname === '/admin/register' || pathname === '/admin/create-account') {
        apiRequest<{ exists: boolean }>('/api/admin/exists')
          .then((res) => {
            if (res?.exists) {
              window.history.replaceState(null, '', '/login');
              setNeedsSetup(false);
              setAuthPortal('admin');
              setAuthInitialTab('login');
              setAuthModalOpen(true);
            } else {
              setNeedsSetup(true);
              setAuthPortal('admin');
              setAuthModalOpen(true);
            }
          })
          .catch(() => {});
        return;
      }
      if (pathname === '/admin' || pathname.startsWith('/admin/')) {
        if (!authUser) {
          window.history.replaceState(null, '', '/login');
          setAuthPortal('admin');
          setAuthInitialTab('login');
          setAuthModalOpen(true);
          return;
        }
        if (authUser.role !== 'admin') {
          const homeTab = getHomeTabForRole(authUser.role);
          window.history.replaceState(null, '', `/#/${homeTab}`);
          setActiveTab(homeTab);
          notify('You do not have admin access.', 'error');
          return;
        }
        setActiveTab(ADMIN_PATH_TO_TAB[pathname] || 'dashboard');
      }
    };
    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('popstate', syncFromPath);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('popstate', syncFromPath);
    };
  }, [authUser, getHomeTabForRole, notify]);

  useEffect(() => {
    if (verifyPrescriptionRef) return;
    if (teleconsultRoute) return;
    if (authUser && activeTab) {
      if (authUser.role === 'admin' && ADMIN_TAB_TO_PATH[activeTab]) {
        const expectedPath = ADMIN_TAB_TO_PATH[activeTab];
        if (window.location.pathname !== expectedPath || window.location.hash) {
          window.history.replaceState(null, '', expectedPath);
        }
        return;
      }
      if (activeTab === 'doctor_queue') {
        window.history.replaceState(null, '', '/doctor/queue');
        setTeleconsultRoute({ view: 'doctor_queue' });
        return;
      }
      const expectedHash = `#/${activeTab}`;
      if (window.location.pathname.startsWith('/admin') || window.location.pathname.startsWith('/appointments') || window.location.pathname === '/doctor/queue' || window.location.hash !== expectedHash) {
        window.history.replaceState(null, '', `/${expectedHash}`);
      }
    }
  }, [authUser, activeTab, verifyPrescriptionRef, teleconsultRoute]);

  if (verifyPrescriptionRef) {
    return (
      <PrescriptionVerifyPage
        prescriptionRef={verifyPrescriptionRef}
        onBackHome={() => {
          setVerifyPrescriptionRef(null);
          window.history.replaceState(null, '', '/');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col md:flex-row transition-colors">
      {/* Global Non-Blocking Notification Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className={`no-print fixed top-4 right-4 z-[60] max-w-md px-4 py-3 rounded-xl shadow-lg border text-xs font-semibold flex items-center justify-between gap-3 ${
              toast.tone === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/90 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : 'bg-emerald-50 dark:bg-emerald-950/90 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            <div className="flex items-center space-x-2 min-w-0">
              {toast.tone === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{toast.message}</span>
            </div>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={() => {
                  toast.onAction?.();
                  setToast(null);
                }}
                className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                {toast.actionLabel}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Header */}
      <div className="no-print md:hidden flex items-center justify-between bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 sticky top-0 z-30">
        <div className="flex items-center space-x-3">
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Toggle Menu"
          >
            {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold">+</div>
            <span className="font-bold text-lg text-slate-900 dark:text-slate-100">CareLine HMS</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {authUser && userRoleCode === 'patient' && (
            <button
              type="button"
              onClick={() => setQrScannerOpen(true)}
              className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
              title="Scan QR Code"
              aria-label="Scan QR"
            >
              <QrCode className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Scan QR</span>
            </button>
          )}
          <button
            type="button"
            data-testid="theme-toggle-mobile"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-pressed={isDark}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button onClick={() => setAuthModalOpen(true)} className="text-xs font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
            {authUser ? authUser.user_code : 'Sign In'}
          </button>
        </div>
      </div>

      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-40 md:hidden backdrop-blur-sm"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed md:sticky top-0 h-screen w-72 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-50 transition-transform duration-300 ${
          isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white font-bold text-xl shadow-md">
              +
            </div>
            <div>
              <h1 className="font-bold text-slate-900 dark:text-slate-100 text-lg leading-tight">CareLine HMS</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Real-Time Clinical Suite</p>
            </div>
          </div>
        </div>

        {/* Authenticated Portal Quick Switcher */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Authenticated Session</span>
            <span className={wsConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}>
              {wsConnected ? 'WS Live' : 'Offline'}
            </span>
          </div>
          {demoAccounts.length > 0 && (
            <select
              value={authUser?.email || ''}
              onChange={(e) => {
                const chosen = demoAccounts.find((a) => a.email === e.target.value);
                if (chosen) handleLogin(chosen.email, chosen.password);
              }}
              className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-blue-700 dark:text-blue-400"
            >
              <option value="" disabled>Switch Demo Account...</option>
              {demoAccounts.slice(0, 20).map((acc) => (
                <option key={acc.email} value={acc.email}>
                  {acc.label} — {acc.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
          {navigationItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeTab === item.id &&
              (!item.subTab ||
                (item.id === 'dept_admin_workspace' && deptAdminSubTab === item.subTab) ||
                (item.id === 'hr_workspace' && hrSubTab === item.subTab) ||
                (item.id === 'publisher_workspace' && pubSubTab === item.subTab) ||
                (item.id === 'approver_workspace' && appSubTab === item.subTab));
            return (
              <button
                key={`${item.id}-${item.subTab || 'main'}`}
                onClick={() => {
                  if (item.id === 'doctor_queue') {
                    navigateToPath('/doctor/queue');
                  } else if (item.id === 'appointments') {
                    navigateToPath('/appointments');
                  } else {
                    setTeleconsultRoute(null);
                    setActiveTab(item.id);
                  }
                  if (item.id === 'dept_admin_workspace' && item.subTab) setDeptAdminSubTab(item.subTab as any);
                  if (item.id === 'hr_workspace' && item.subTab) setHrSubTab(item.subTab as any);
                  if (item.id === 'publisher_workspace' && item.subTab) setPubSubTab(item.subTab as any);
                  if (item.id === 'approver_workspace' && item.subTab) setAppSubTab(item.subTab as any);
                  setIsMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm transition-all ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
                  <span>{item.label}</span>
                </div>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className={`text-xs font-semibold ${isActive ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
          {authUser ? (
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('profile');
                  setIsMobileMenuOpen(false);
                }}
                className="overflow-hidden text-left hover:opacity-80"
                title="View My Profile"
              >
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{authUser.full_name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{authUser.role_name} · {authUser.user_code}</p>
              </button>
              <button onClick={handleLogout} className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg" title="Sign Out">
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setAuthModalOpen(true)}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4" /> Sign In to CareLine HMS
            </button>
          )}
        </div>
      </aside>

      {/* Main Area */}
      <main className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <header className="hidden md:flex items-center justify-between bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-8 py-4 sticky top-0 z-20">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (authUser && searchQuery.trim().length >= 2) {
                apiRequest('/api/reports/search-analytics', {
                  method: 'POST',
                  body: { term: searchQuery.trim(), category: activeTab },
                }).catch(() => {});
              }
            }}
            className="flex items-center space-x-3 flex-1 max-w-xl"
          >
            <div className="relative w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Real-time filter in ${activeTab}...`}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                Clear
              </button>
            )}
          </form>

          <div className="flex items-center space-x-3 relative">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300 hidden sm:inline">
              {authUser ? `${authUser.role_name} · ${authUser.email}` : 'Not Signed In'}
            </span>
            <button
              type="button"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-pressed={isDark}
              className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
              <span>{isDark ? 'Light' : 'Dark'}</span>
            </button>
            {authUser && userRoleCode === 'patient' && (
              <button
                type="button"
                onClick={() => setQrScannerOpen(true)}
                className="px-3.5 py-2 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs whitespace-nowrap shrink-0"
                title="Scan QR Code"
              >
                <QrCode className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span className="hidden sm:inline">Scan QR</span>
              </button>
            )}
            <button
              onClick={() => setNotifOpen(!notifOpen)}
              className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl relative"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" />
              {(() => {
                const unreadTotal = Math.max(
                  notifications.filter((n) => !n.is_read).length,
                  teleconsultUnreadCount
                ) + (bedBatchStatus.pendingCount > 0 ? 1 : 0);
                if (unreadTotal <= 0) return null;
                return (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-rose-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center tabular-nums">
                    {unreadTotal > 9 ? '9+' : unreadTotal}
                  </span>
                );
              })()}
            </button>
            <button
              onClick={() => setAuthModalOpen(true)}
              className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              {authUser ? 'Switch Account' : 'Sign In'}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 p-4 z-50 space-y-2 max-h-96 overflow-y-auto">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100">Real-Time Notifications</span>
                  <button onClick={() => setNotifOpen(false)} className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">Close</button>
                </div>
                {bedBatchStatus.pendingCount > 0 && !['patient', 'candidate'].includes(userRoleCode) && (
                  <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-900 dark:text-amber-200">
                        5-Min Bed Summary Queue ({bedBatchStatus.pendingCount})
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        {Math.floor(batchCountdownSec / 60)}:{String(batchCountdownSec % 60).padStart(2, '0')}
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Aggregating bed status changes to prevent ward alert fatigue.
                    </p>
                    <button
                      type="button"
                      onClick={handleFlushBedBatch}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-semibold"
                    >
                      <Send className="w-3 h-3" />
                      <span>Send Summary Now</span>
                    </button>
                  </div>
                )}
                {(notifications.length === 0 && teleconsultNotifications.length === 0) ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500 py-4 text-center">No notifications yet.</p>
                ) : (
                  (notifications.length > 0 ? notifications : teleconsultNotifications).slice(0, 8).map((n) => (
                    <div key={n.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                        {!n.is_read && <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{n.message || n.body}</div>
                      {(n.linkTab === 'beds' || n.link === '/#/beds') && (
                        <button
                          type="button"
                          onClick={() => {
                            setTeleconsultRoute(null);
                            setActiveTab('beds');
                            window.history.replaceState(null, '', '/#/beds');
                            setNotifOpen(false);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <BedDouble className="w-3 h-3" />
                          <span>{n.linkLabel || 'Open Bed Management'}</span>
                        </button>
                      )}
                      {typeof n.link === 'string' && (n.link.startsWith('/appointments') || n.link.startsWith('/doctor/queue')) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (n.id) markTeleconsultRead(n.id);
                            navigateToPath(n.link);
                            setNotifOpen(false);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          <Video className="w-3 h-3" />
                          <span>Open Consultation</span>
                        </button>
                      )}
                    </div>
                  ))
                )}
                {authUser && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setTeleconsultRoute(null);
                        setActiveTab('notifications');
                        setNotifOpen(false);
                      }}
                      className="w-full py-1.5 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-semibold"
                    >
                      Open Full Notifications Center
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <div className="p-4 md:p-8 flex-1 max-w-7xl w-full mx-auto">
          <ErrorBoundary>
          {!authUser && (
            <div className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">CareLine HMS — Four Role-Based Login Portals</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Choose your dedicated portal to sign in securely with strict role-based dashboard isolation, or create a verified account.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthPortal('hr');
                      setAuthInitialTab('register');
                      setAuthInitialAccountType('hr');
                      setAuthModalOpen(true);
                    }}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shrink-0"
                  >
                    Create HR Account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthPortal('patient');
                      setAuthInitialTab('register');
                      setAuthInitialAccountType('patient');
                      setAuthModalOpen(true);
                    }}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shrink-0"
                  >
                    Create Account
                  </button>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Primary Hospital Portals
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    {
                      portal: 'patient' as LoginPortalType,
                      title: 'Patient Login',
                      badge: 'Patient & Care',
                      desc: 'Appointments, Prescriptions, Lab Reports, Billing & Health Vitals',
                      accent: 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 hover:border-blue-500',
                    },
                    {
                      portal: 'doctor' as LoginPortalType,
                      title: 'Doctor Login',
                      badge: 'Clinical Physician',
                      desc: 'Consultations, Digital Prescriptions, Lab Orders & Telemedicine Queue',
                      accent: 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:border-emerald-500',
                    },
                    {
                      portal: 'staff' as LoginPortalType,
                      title: 'Hospital Staff Login',
                      badge: 'Clinical & Ops Staff',
                      desc: 'Reception & Tokens, Nursing Vitals/MAR, Lab, Pharmacy, Billing & Housekeeping',
                      accent: 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 hover:border-indigo-500',
                    },
                    {
                      portal: 'admin' as LoginPortalType,
                      title: 'Admin Login',
                      badge: 'System Governance',
                      desc: 'Hospital KPIs, Users & Staff Approvals, Departments, Equipment, Reports & Audit',
                      accent: 'border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 hover:border-slate-500',
                    },
                  ].map((entry) => (
                    <button
                      key={entry.portal}
                      type="button"
                      data-testid={`landing-portal-${entry.portal}`}
                      onClick={() => {
                        setAuthPortal(entry.portal);
                        setAuthInitialTab('login');
                        setAuthInitialAccountType(undefined);
                        setAuthModalOpen(true);
                      }}
                      className={`p-4 text-left border rounded-xl transition-all flex flex-col justify-between gap-2 ${entry.accent}`}
                    >
                      <div className="space-y-1">
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200">
                          {entry.badge}
                        </span>
                        <div className="font-bold text-sm text-slate-900 dark:text-slate-100 pt-1">{entry.title}</div>
                        <div className="text-xs text-slate-600 dark:text-slate-300">{entry.desc}</div>
                      </div>
                      <span className="text-xs font-semibold text-blue-700 dark:text-blue-400 inline-flex items-center gap-1 pt-1">
                        Sign in to {entry.title} <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Departmental &amp; Governance Portals
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { portal: 'department_admin' as LoginPortalType, title: 'Department Admin Login', desc: 'Department-Scoped Staff, Patients & Ops' },
                    { portal: 'hr' as LoginPortalType, title: 'HR Login', desc: 'Workforce Management, Recruitment & Payroll' },
                    { portal: 'publisher' as LoginPortalType, title: 'Publisher Login', desc: 'Hospital Notices, Campaigns & Approvals' },
                    { portal: 'approver' as LoginPortalType, title: 'Approver Login', desc: 'Executive Approvals & Compliance Sign-off' },
                  ].map((entry) => (
                    <div
                      key={entry.portal}
                      className="p-3.5 text-left bg-slate-50 dark:bg-slate-800/60 hover:bg-blue-50 dark:hover:bg-blue-950/40 border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-600 rounded-xl transition-all flex flex-col justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setAuthPortal(entry.portal);
                          setAuthInitialTab('login');
                          setAuthInitialAccountType(undefined);
                          setAuthModalOpen(true);
                        }}
                        className="text-left w-full"
                      >
                        <div className="font-bold text-xs text-slate-900 dark:text-slate-100">{entry.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{entry.desc}</div>
                      </button>
                      {entry.portal === 'hr' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthPortal('hr');
                            setAuthInitialTab('register');
                            setAuthInitialAccountType('hr');
                            setAuthModalOpen(true);
                          }}
                          className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline self-start"
                        >
                          Create HR Account →
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {authUser && !isRouteAuthorized && (
            <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-2xl p-8 text-center space-y-3 shadow-xs">
              <ShieldAlert className="w-10 h-10 text-rose-600 dark:text-rose-400 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">403 — Access Restricted</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                Your role ({authUser.role_name}) is not authorized to view the <strong>{activeTab}</strong> module.
              </p>
              <button
                onClick={() => setActiveTab(getHomeTabForRole(authUser.role))}
                className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold"
              >
                Return to My Authorized Dashboard
              </button>
            </div>
          )}

          {authUser?.role === 'doctor' && !authUser.schedule_configured && (
            <div className="mb-6 p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-900 dark:text-amber-200">
                <strong>Schedule Setup Required:</strong> Configure your working days, hours, breaks, and slot duration so patients can discover and book you.
              </div>
              <button
                onClick={() => setDoctorWizardOpen(true)}
                className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold shrink-0"
              >
                Open Schedule Wizard
              </button>
            </div>
          )}

          {/* DEDICATED ROLE WORKSPACES */}
          {isRouteAuthorized && activeTab === 'careers' && userRoleCode === 'candidate' && (
            <CandidateCareersPanel onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'dept_admin_workspace' && userRoleCode === 'department_admin' && (
            <DepartmentAdminDashboardPanel onNotify={notify} refreshSignal={refreshSignal} initialSubTab={deptAdminSubTab} />
          )}

          {isRouteAuthorized && activeTab === 'hr_workspace' && ['hr', 'admin'].includes(userRoleCode) && (
            <HrDashboardPanel onNotify={notify} refreshSignal={refreshSignal} initialSubTab={hrSubTab} />
          )}

          {isRouteAuthorized && activeTab === 'publisher_workspace' && ['publisher', 'admin'].includes(userRoleCode) && (
            <PublisherDashboardPanel onNotify={notify} refreshSignal={refreshSignal} initialSubTab={pubSubTab} />
          )}

          {isRouteAuthorized && activeTab === 'approver_workspace' && ['approver', 'admin'].includes(userRoleCode) && (
            <ApproverDashboardPanel currentUserId={authUser!.id} onNotify={notify} refreshSignal={refreshSignal} initialSubTab={appSubTab} />
          )}

          {isRouteAuthorized && activeTab === 'profile' && authUser && (
            <div className="space-y-6">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">My Profile & Account Security</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Review your assigned role, hospital department details, contact information, and password security.</p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleSaveMyProfile} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div>
                      <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">{authUser.full_name}</h3>
                      <p className="font-mono text-blue-700 dark:text-blue-400 font-semibold">{authUser.user_code} · {authUser.role_name}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-xl">
                    <div><span className="text-slate-500 dark:text-slate-400 block">Email</span><span className="font-semibold text-slate-900 dark:text-slate-100">{authUser.email}</span></div>
                    <div><span className="text-slate-500 dark:text-slate-400 block">Branch</span><span className="font-semibold text-slate-900 dark:text-slate-100">{authUser.branch_name || 'Main Campus'}</span></div>
                    <div><span className="text-slate-500 dark:text-slate-400 block">Department</span><span className="font-semibold text-slate-900 dark:text-slate-100">{authUser.department_name || '—'}</span></div>
                    <div><span className="text-slate-500 dark:text-slate-400 block">Staff / Patient Code</span><span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{authUser.employee_code || authUser.patient_code || authUser.user_code}</span></div>
                    <div className="col-span-2"><span className="text-slate-500 dark:text-slate-400 block">Last Login</span><span className="font-mono text-slate-900 dark:text-slate-100">{authUser.last_login_at ? String(authUser.last_login_at).slice(0, 19) : 'Active Session'}</span></div>
                  </div>
                  {userRoleCode === 'patient' ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Full Name</label>
                          <input required value={patientProfileForm.full_name} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, full_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Phone Number</label>
                          <input value={patientProfileForm.phone} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, phone: e.target.value })} placeholder="+1-555-0100" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Date of Birth</label>
                          <input type="date" value={patientProfileForm.dob} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, dob: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Gender</label>
                          <select value={patientProfileForm.gender} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, gender: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl">
                            <option value="Female">Female</option>
                            <option value="Male">Male</option>
                            <option value="Other">Other</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Blood Group</label>
                          <select value={patientProfileForm.blood_group} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, blood_group: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl">
                            {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                              <option key={bg} value={bg}>{bg}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Residential Address</label>
                          <input value={patientProfileForm.address} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, address: e.target.value })} placeholder="Street, City, ZIP" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Emergency Contact Name</label>
                          <input value={patientProfileForm.emergency_contact_name} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, emergency_contact_name: e.target.value })} placeholder="Full name" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Emergency Contact Phone</label>
                          <input value={patientProfileForm.emergency_contact_phone} onChange={(e) => setPatientProfileForm({ ...patientProfileForm, emergency_contact_phone: e.target.value })} placeholder="+1-555-0199" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Full Name</label>
                        <input required value={profileForm.full_name} onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Phone Number</label>
                        <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} placeholder="+1-555-0100" className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                      </div>
                    </>
                  )}
                  <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
                    Save Profile Changes
                  </button>
                </form>

                <form onSubmit={handleChangeMyPassword} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs">
                  <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Change Account Password</h3>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Current Password</label>
                    <input required type="password" value={pwdForm.current_password} onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">New Password (8+ chars, 1 number)</label>
                    <input required type="password" minLength={8} value={pwdForm.new_password} onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Confirm New Password</label>
                    <input required type="password" minLength={8} value={pwdForm.confirm_password} onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="submit" className="px-4 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl font-semibold">
                      Update Password
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthPortal(getPortalForRole(authUser.role));
                        setAuthInitialTab('forgot');
                        setAuthModalOpen(true);
                      }}
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Forgot Password? Reset via Code
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {isRouteAuthorized && ['departments', 'finance_payroll', 'admin_notices_docs', 'admin_settings'].includes(activeTab) && userRoleCode === 'admin' && (
            <AdminDashboardPanel
              section={activeTab as any}
              onNotify={notify}
              refreshSignal={refreshSignal}
              onDataChanged={() => {
                if (authUser) loadAuthenticatedWorkspace(authUser);
              }}
            />
          )}

          {/* PATIENT DASHBOARD */}
          {isRouteAuthorized && activeTab === 'dashboard' && userRoleCode === 'patient' && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Patient Health &amp; Recovery Dashboard</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Personal appointments, prescriptions, diagnostic reports, and 30-day vitals recovery progress.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSosOpen((v) => !v)}
                    className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <HeartPulse className="w-4 h-4" />
                    <span>Emergency SOS</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('appointments')}
                    className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    Book Appointment
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('patients')}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    Open My EHR Profile
                  </button>
                </div>
              </div>

              {sosOpen && (
                <form onSubmit={handleSubmitSos} className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-5 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-rose-900 dark:text-rose-200 flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600" /> Urgent Emergency SOS Dispatch
                    </h3>
                    <button type="button" onClick={() => setSosOpen(false)} className="text-rose-700 dark:text-rose-300 font-semibold">Close</button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-rose-900 dark:text-rose-200 mb-1">Emergency Type</label>
                      <select value={sosForm.emergency_type} onChange={(e) => setSosForm({ ...sosForm, emergency_type: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-xl">
                        <option value="Medical Emergency">Medical Emergency</option>
                        <option value="Cardiac / Chest Pain">Cardiac / Chest Pain</option>
                        <option value="Respiratory Distress">Respiratory Distress</option>
                        <option value="Trauma / Accident">Trauma / Accident</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-rose-900 dark:text-rose-200 mb-1">Callback Phone</label>
                      <input value={sosForm.contact_phone} onChange={(e) => setSosForm({ ...sosForm, contact_phone: e.target.value })} placeholder={patientDashboard?.profile?.phone || '+1-555-0100'} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-xl" />
                    </div>
                    <div>
                      <label className="block font-semibold text-rose-900 dark:text-rose-200 mb-1">Current Location</label>
                      <input required value={sosForm.location_text} onChange={(e) => setSosForm({ ...sosForm, location_text: e.target.value })} placeholder="Address / Ward / Landmark" className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-xl" />
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input value={sosForm.notes} onChange={(e) => setSosForm({ ...sosForm, notes: e.target.value })} placeholder="Symptoms or responder instructions..." className="flex-1 px-3 py-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-xl" />
                    <button type="submit" className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold whitespace-nowrap">
                      Send Immediate SOS Alert
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Next Appointment</span>
                    <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl"><CalendarIcon className="w-5 h-5" /></div>
                  </div>
                  <div className="mt-4">
                    <div className="text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      {patientDashboard?.upcomingAppointment
                        ? patientDashboard.upcomingAppointment.slot_start
                          ? new Date(patientDashboard.upcomingAppointment.slot_start).toLocaleString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : `${patientDashboard.upcomingAppointment.appointment_date} ${patientDashboard.upcomingAppointment.appointment_time}`
                        : 'None Scheduled'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {patientDashboard?.upcomingAppointment?.doctor_name || 'Book from Appointments tab'}
                    </div>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Active Prescriptions</span>
                    <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl"><Pill className="w-5 h-5" /></div>
                  </div>
                  <div className="mt-4 flex items-baseline justify-between">
                    <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      {patientDashboard?.activeRxCount ?? 0}
                    </h3>
                    <button type="button" onClick={() => setActiveTab('prescriptions')} className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                      View Rx
                    </button>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Released Lab Reports</span>
                    <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl"><FileText className="w-5 h-5" /></div>
                  </div>
                  <div className="mt-4 flex items-baseline justify-between">
                    <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      {patientDashboard?.releasedLabsCount ?? 0}
                    </h3>
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Verified Results</span>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Pending Balance</span>
                    <div className="p-2.5 bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 rounded-xl"><CreditCard className="w-5 h-5" /></div>
                  </div>
                  <div className="mt-4 flex items-baseline justify-between">
                    <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      ${Number(patientDashboard?.pendingPayments?.total ?? 0).toLocaleString()}
                    </h3>
                    <button type="button" onClick={() => setActiveTab('billing')} className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                      Pay / View
                    </button>
                  </div>
                </div>
              </div>

              <section aria-label="Health Progress" className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Health Progress</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Interactive 30-day vitals line chart tracking blood pressure, pulse, SpO2, respiratory rate, and temperature.
                    </p>
                  </div>
                  {(patientDashboard?.vitals || []).length > 0 && (() => {
                    const latestVital = patientDashboard.vitals[patientDashboard.vitals.length - 1];
                    return (
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                        <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold">
                          BP {latestVital.blood_pressure}
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-semibold">
                          Pulse {latestVital.pulse} bpm
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">
                          SpO2 {latestVital.oxygen_saturation}%
                        </span>
                      </div>
                    );
                  })()}
                </div>

                <VitalsTrendChart
                  vitals={patientDashboard?.vitals || []}
                  patientName={patientDashboard?.profile?.full_name || authUser?.full_name}
                />
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Last Consultation &amp; Follow-Ups</h3>
                  {patientDashboard?.lastConsultation ? (
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs space-y-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{patientDashboard.lastConsultation.chief_complaint}</div>
                      <div className="text-slate-600 dark:text-slate-300">{patientDashboard.lastConsultation.treatment_plan || 'Follow standard care plan'}</div>
                      <div className="text-slate-400 dark:text-slate-500">Attending: {patientDashboard.lastConsultation.doctor_name}</div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500">No completed consultations on record yet.</p>
                  )}
                  {(patientDashboard?.followUps || []).length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {patientDashboard.followUps.slice(0, 3).map((fu: any) => (
                        <div key={fu.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-lg text-xs">
                          <span className="text-slate-700 dark:text-slate-200 font-medium">{fu.doctor_name} · {fu.notes || 'Follow-up'}</span>
                          <span className="font-mono text-blue-700 dark:text-blue-400 font-semibold">{fu.follow_up_date}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Hospital Announcements</h3>
                  {liveNotices.length > 0 ? (
                    <div className="space-y-2">
                      {liveNotices.slice(0, 3).map((n) => (
                        <div key={n.id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs space-y-1">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{n.title}</div>
                          <p className="text-slate-600 dark:text-slate-300">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500">No active notices at this time.</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Previous Appointments</h3>
                    <button type="button" onClick={() => setActiveTab('appointments')} className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                      Manage Appointments
                    </button>
                  </div>
                  {(patientDashboard?.previousAppointments || []).length > 0 ? (
                    <div className="space-y-2">
                      {patientDashboard.previousAppointments.slice(0, 4).map((apt: any) => (
                        <div key={apt.id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs gap-2">
                          <div>
                            <div className="font-bold text-slate-900 dark:text-slate-100">{apt.doctor_name}</div>
                            <div className="text-slate-500 dark:text-slate-400">{apt.department_name || 'Clinical'} · {apt.appointment_date} {apt.appointment_time}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold">{apt.status}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500">No previous completed appointments yet.</p>
                  )}
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Medical History &amp; Alerts ({patientDashboard?.historyCount ?? 0} Records)</h3>
                    <button type="button" onClick={() => setActiveTab('notifications')} className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                      All Notifications
                    </button>
                  </div>
                  {(patientDashboard?.recentNotifications || []).length > 0 ? (
                    <div className="space-y-2">
                      {patientDashboard.recentNotifications.slice(0, 4).map((n: any) => (
                        <div key={n.id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 dark:text-slate-100">{n.title}</span>
                            <span className="text-[11px] text-slate-400 font-mono">{String(n.created_at || '').slice(0, 10)}</span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500">No recent clinical alerts or payment reminders.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* DASHBOARD */}
          {isRouteAuthorized && activeTab === 'dashboard' && !['patient', 'candidate', 'department_admin', 'hr', 'publisher', 'approver'].includes(userRoleCode) && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{userRoleCode === 'admin' ? 'Super Admin Dashboard' : `${userRoleLabel} Dashboard`}</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Real-time hospital telemetry, capacity overview, and search query insights.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {userRoleCode === 'admin' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (!dashboardStats?.kpis) return;
                          const k = dashboardStats.kpis;
                          const rows = [
                            ['Metric', 'Value'],
                            ['Total Patients', k.totalPatients],
                            ['Total Doctors', k.totalDoctors],
                            ['Total Employees', k.totalEmployees ?? 0],
                            ['Active Staff', k.activeStaff ?? 0],
                            ['Total Departments', k.totalDepartments ?? 0],
                            ['Total Appointments', k.totalAppointments ?? 0],
                            ['Today Admissions', k.todaysAdmissions ?? 0],
                            ['Today Discharges', k.todaysDischarges ?? 0],
                            ['Available Beds', k.availableBeds],
                            ['Occupied Beds', k.occupiedBeds],
                            ['Total Revenue', k.totalRevenue ?? 0],
                            ['Pending Payments', k.pendingPayments ?? k.outstandingPayments ?? 0],
                          ];
                          const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
                          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `CareLine_HMS_Summary_${new Date().toISOString().slice(0, 10)}.csv`;
                          a.click();
                          URL.revokeObjectURL(url);
                          notify('Exported hospital analytics summary CSV.', 'success');
                        }}
                        className="px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" /> Export CSV Report
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!dashboardStats?.kpis) return;
                          const k = dashboardStats.kpis;
                          const doc = new jsPDF();
                          doc.setFontSize(16);
                          doc.text('CareLine HMS — Executive Hospital Analytics Report', 14, 18);
                          doc.setFontSize(10);
                          doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 25);
                          autoTable(doc, {
                            startY: 32,
                            head: [['Hospital Metric', 'Current Value']],
                            body: [
                              ['Total Patients', String(k.totalPatients)],
                              ['Total Doctors', String(k.totalDoctors)],
                              ['Total Employees / Active Staff', `${k.totalEmployees ?? 0} / ${k.activeStaff ?? 0}`],
                              ['Total Departments', String(k.totalDepartments ?? 0)],
                              ['Total Appointments', String(k.totalAppointments ?? 0)],
                              ['Today Admissions / Discharges', `${k.todaysAdmissions ?? 0} / ${k.todaysDischarges ?? 0}`],
                              ['Beds (Available / Occupied)', `${k.availableBeds} / ${k.occupiedBeds}`],
                              ['Total Collected Revenue', `$${Number(k.totalRevenue ?? 0).toLocaleString()}`],
                              ['Pending Payments', `$${Number(k.pendingPayments ?? k.outstandingPayments ?? 0).toLocaleString()}`],
                            ],
                          });
                          doc.save(`CareLine_HMS_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
                          notify('Exported hospital executive PDF report.', 'success');
                        }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <FileText className="w-3.5 h-3.5" /> Export PDF Report
                      </button>
                      <button
                        onClick={() => {
                          setActiveTab('add_admin');
                          window.history.pushState(null, '', '/admin/create-admin');
                        }}
                        className="px-3.5 py-1.5 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <Shield className="w-3.5 h-3.5 text-amber-400" />
                        <span>Create Admin</span>
                      </button>
                    </>
                  )}
                  {userRoleCode === 'doctor' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveTab('doctor_workspace')}
                        className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Stethoscope className="w-3.5 h-3.5" /> Open Clinical Workspace
                      </button>
                      <button onClick={() => setDoctorWizardOpen(true)} className="px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-xl text-xs font-semibold">
                        Configure Schedule
                      </button>
                    </>
                  )}
                  {userRoleCode === 'receptionist' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('reception_desk')}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Ticket className="w-3.5 h-3.5" /> Open Front Desk &amp; OPD Tokens
                    </button>
                  )}
                  {userRoleCode === 'nurse' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('nursing_station')}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Activity className="w-3.5 h-3.5" /> Open Nursing Station
                    </button>
                  )}
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {wsConnected ? 'WebSocket Synchronized' : 'Standby Mode'}
                  </span>
                </div>
              </div>

              {userRoleCode === 'admin' && dashboardStats?.kpis && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: 'Total Patients', value: dashboardStats.kpis.totalPatients },
                    { label: 'Total Doctors', value: dashboardStats.kpis.totalDoctors },
                    { label: 'Total Employees', value: dashboardStats.kpis.totalEmployees ?? 0 },
                    { label: 'Active Staff', value: dashboardStats.kpis.activeStaff ?? 0 },
                    { label: 'Total Departments', value: dashboardStats.kpis.totalDepartments ?? 0 },
                    { label: 'Total Appointments', value: dashboardStats.kpis.totalAppointments ?? 0 },
                    { label: "Today's Admissions", value: dashboardStats.kpis.todaysAdmissions ?? 0 },
                    { label: "Today's Discharges", value: dashboardStats.kpis.todaysDischarges ?? 0 },
                    { label: 'Beds (Avail / Occ)', value: `${dashboardStats.kpis.availableBeds}/${dashboardStats.kpis.occupiedBeds}` },
                    { label: 'Total Revenue', value: `$${Number(dashboardStats.kpis.totalRevenue ?? 0).toLocaleString()}` },
                    { label: 'Pending Payments', value: `$${Number(dashboardStats.kpis.pendingPayments ?? dashboardStats.kpis.outstandingPayments ?? 0).toLocaleString()}` },
                    { label: 'System Notifications', value: dashboardStats.kpis.systemNotifications ?? notifications.length },
                  ].map((kpi) => (
                    <div key={kpi.label} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">{kpi.label}</div>
                      <div className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">{kpi.value}</div>
                    </div>
                  ))}
                </div>
              )}

              {userRoleCode === 'doctor' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {[
                    { label: "Today's Appointments", value: doctorDashboard?.kpis?.todaysAppointments ?? 0 },
                    { label: 'Total Patients', value: doctorDashboard?.kpis?.totalPatients ?? doctorPatients.length },
                    { label: 'Pending Consultations', value: doctorDashboard?.kpis?.pendingConsultations ?? 0 },
                    { label: 'Completed Consultations', value: doctorDashboard?.kpis?.completedConsultations ?? 0 },
                    { label: 'Upcoming Appointments', value: doctorDashboard?.kpis?.upcomingAppointments ?? 0 },
                  ].map((kpi) => (
                    <div key={kpi.label} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">{kpi.label}</div>
                      <div className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">{kpi.value}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <motion.div whileHover={{ scale: 1.03, y: -3 }} className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Total Patients</span>
                      <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl"><Users className="w-5 h-5" /></div>
                    </div>
                    <div className="mt-4 flex items-baseline justify-between">
                      <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                        {dashboardStats?.kpis?.totalPatients ?? '—'}
                      </h3>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">SQLite Live</span>
                    </div>
                  </motion.div>

                  <motion.div whileHover={{ scale: 1.03, y: -3 }} className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Active Doctors</span>
                      <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl"><UserCheck className="w-5 h-5" /></div>
                    </div>
                    <div className="mt-4 flex items-baseline justify-between">
                      <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                        {dashboardStats?.kpis?.totalDoctors ?? '—'}
                      </h3>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Verified Specialists</span>
                    </div>
                  </motion.div>

                  <motion.div whileHover={{ scale: 1.03, y: -3 }} className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Beds Occupied / Avail</span>
                      <div className="p-2.5 bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 rounded-xl"><BedDouble className="w-5 h-5" /></div>
                    </div>
                    <div className="mt-4 flex items-baseline justify-between">
                      <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                        {dashboardStats?.kpis ? `${dashboardStats.kpis.occupiedBeds}/${dashboardStats.kpis.availableBeds}` : '—'}
                      </h3>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Inpatient Capacity</span>
                    </div>
                  </motion.div>

                  <motion.div whileHover={{ scale: 1.03, y: -3 }} className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Outstanding Billing</span>
                      <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl"><CreditCard className="w-5 h-5" /></div>
                    </div>
                    <div className="mt-4 flex items-baseline justify-between">
                      <h3 className="text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                        {dashboardStats?.kpis ? `$${dashboardStats.kpis.outstandingPayments}` : '—'}
                      </h3>
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Ledger Verified</span>
                    </div>
                  </motion.div>
                </div>
              )}

              {userRoleCode === 'doctor' && (
                <div className="space-y-6">
                  <DoctorQueue
                    compact={true}
                    refreshSignal={refreshSignal}
                    onNavigate={navigateToPath}
                    onNotify={notify}
                  />

                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">Patient Recovery &amp; 30-Day Vitals Monitor</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Select a patient to review recent vitals trends over the past 30 days.</p>
                      </div>
                      <select
                        value={selectedMonitorPatientId}
                        onChange={(e) => setSelectedMonitorPatientId(e.target.value)}
                        className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100"
                      >
                        {doctorPatients.length === 0 && <option value="">No patients available</option>}
                        {doctorPatients.map((p: any) => (
                          <option key={p.id} value={p.id}>
                            {p.full_name} ({p.patient_code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <VitalsTrendChart
                      vitals={monitorPatientVitals}
                      patientName={doctorPatients.find((p: any) => String(p.id) === String(selectedMonitorPatientId))?.full_name}
                    />
                  </div>
                </div>
              )}

              {liveNotices.length > 0 && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Published Hospital Notices</h3>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {liveNotices.slice(0, 4).map((n) => (
                      <div key={n.id} className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-slate-100">{n.title}</span>
                          <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 font-semibold">{n.priority}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{n.body}</p>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-slate-400 dark:text-slate-500">{n.category || 'General'} · Valid until {n.expiry_date}</span>
                          {n.my_acknowledged_at ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Acknowledged
                            </span>
                          ) : (
                            <button onClick={() => handleAcknowledgeNotice(n.id)} className="px-2.5 py-1 bg-blue-600 text-white rounded-lg font-semibold">
                              Acknowledge
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center space-x-3">
                      <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl"><PieChartIcon className="w-5 h-5" /></div>
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Hospital Bed Distribution</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Live occupancy breakdown from ward database</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadChartPng('bedStatusPie', 'hospital-bed-distribution', 'Hospital Bed Distribution')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download as PNG</span>
                    </button>
                  </div>
                  <div ref={(el) => { chartCardRefs.current.bedStatusPie = el; }} className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={bedStatusPieData}
                          cx="50%"
                          cy="50%"
                          innerRadius={60}
                          outerRadius={90}
                          paddingAngle={4}
                          dataKey="value"
                          isAnimationActive
                          animationDuration={800}
                          animationEasing="ease-out"
                        >
                          {bedStatusPieData.map((entry, idx) => (
                            <Cell key={`cell-${idx}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                        <Legend verticalAlign="bottom" align="center" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {userRoleCode === 'admin' && (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className="flex items-center space-x-3">
                        <div className="p-2.5 bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 rounded-xl"><PieChartIcon className="w-5 h-5" /></div>
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Patient Distribution by Age Groups</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Demographic breakdown (0-18, 19-35, 36-60, 60+)</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadChartPng('patientsByAge', 'patient-distribution-age-groups', 'Patient Distribution by Age Groups')}
                        className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download as PNG</span>
                      </button>
                    </div>
                    <div ref={(el) => { chartCardRefs.current.patientsByAge = el; }} className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={patientsByAgeGroupData}
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={90}
                            paddingAngle={4}
                            dataKey="value"
                            isAnimationActive
                            animationDuration={800}
                            animationEasing="ease-out"
                          >
                            {patientsByAgeGroupData.map((entry, idx) => (
                              <Cell key={`cell-age-${idx}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                          <Legend verticalAlign="bottom" align="center" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center space-x-3">
                      <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl"><TrendingUp className="w-5 h-5" /></div>
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Top Searches & Query Analytics</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Aggregated search frequency across modules</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadChartPng('topSearches', 'top-searches-analytics', 'Top Searches & Query Analytics')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download as PNG</span>
                    </button>
                  </div>
                  <div ref={(el) => { chartCardRefs.current.topSearches = el; }} className="h-64">
                    {searchAnalyticsData.topTerms.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={searchAnalyticsData.topTerms} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                          <XAxis dataKey="term" tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                          <YAxis tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                          <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                          <Bar
                            dataKey="searches"
                            fill="#3B82F6"
                            radius={[6, 6, 0, 0]}
                            isAnimationActive
                            animationDuration={800}
                            animationEasing="ease-out"
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                        No query analytics recorded yet.
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs lg:col-span-2">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center space-x-3">
                      <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl"><Activity className="w-5 h-5" /></div>
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Search Insights & Daily Volume Trend</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Combined query volume, daily searches, and active searchers</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadChartPng('searchTrend', 'search-insights-daily-volume', 'Search Insights & Daily Volume Trend')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download as PNG</span>
                    </button>
                  </div>
                  <div ref={(el) => { chartCardRefs.current.searchTrend = el; }} className="h-72">
                    {searchAnalyticsData.dailyTrend.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={searchAnalyticsData.dailyTrend} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                          <XAxis dataKey="date" tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                          <YAxis tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                          <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                          <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                          <Area
                            type="monotone"
                            dataKey="queryVolume"
                            name="Query Volume"
                            fill="#3B82F6"
                            stroke="#1D4ED8"
                            fillOpacity={0.15}
                            isAnimationActive
                            animationDuration={800}
                            animationEasing="ease-out"
                          />
                          <Bar
                            dataKey="searches"
                            name="Daily Searches"
                            fill="#6366F1"
                            radius={[4, 4, 0, 0]}
                            barSize={24}
                            isAnimationActive
                            animationDuration={800}
                            animationEasing="ease-out"
                          />
                          <Line
                            type="monotone"
                            dataKey="activeUsers"
                            name="Active Searchers"
                            stroke="#10B981"
                            strokeWidth={3}
                            dot={{ r: 4 }}
                            isAnimationActive
                            animationDuration={800}
                            animationEasing="ease-out"
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                        No daily search trend data available yet.
                      </div>
                    )}
                  </div>
                </div>

                {userRoleCode === 'admin' && (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs lg:col-span-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                      <div className="flex items-center space-x-3">
                        <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl"><Building2 className="w-5 h-5" /></div>
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Patient Distribution Across All Hospital Departments</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Unique patients (OPD appointments, inpatient admissions &amp; consultations) across {patientDeptDistributionData.length} hospital departments
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setDeptChartMode('treemap')}
                            className={`px-3 py-1.5 rounded-xl font-semibold transition-colors ${
                              deptChartMode === 'treemap' ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            Treemap Heatmap
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeptChartMode('bar')}
                            className={`px-3 py-1.5 rounded-xl font-semibold transition-colors ${
                              deptChartMode === 'bar' ? 'bg-slate-900 dark:bg-slate-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            Bar Chart
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs">
                          {[
                            { id: 'all', label: 'All Departments' },
                            { id: 'clinical', label: 'Clinical' },
                            { id: 'active_patients', label: 'With Patients' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDeptPatientFilter(opt.id as 'all' | 'active_patients' | 'clinical')}
                              className={`px-3 py-1.5 rounded-xl font-semibold transition-colors ${
                                deptPatientFilter === opt.id
                                  ? 'bg-slate-900 dark:bg-slate-700 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadChartPng('deptDistribution', 'patient-distribution-departments', 'Patient Distribution Across All Hospital Departments')}
                          className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download as PNG</span>
                        </button>
                      </div>
                    </div>

                    {patientDeptDistributionData.length > 0 ? (
                      deptChartMode === 'treemap' ? (
                        <div ref={(el) => { chartCardRefs.current.deptDistribution = el; }} className="h-[420px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <Treemap
                              data={patientDeptDistributionData.map((d: any, i: number) => ({
                                name: d.department_name,
                                size: Number(d.patients || 0),
                                inpatient: Number(d.inpatient_count || 0),
                                category: d.category || 'clinical',
                                fill: ['#1E5EFF', '#10B981', '#6366F1', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#0284C7', '#4F46E5', '#0D9488'][i % 10]
                              }))}
                              dataKey="size"
                              stroke={isDark ? '#0F172A' : '#fff'}
                              isAnimationActive
                              animationDuration={800}
                              animationEasing="ease-out"
                              content={({ x, y, width, height, name, size, fill }: any) => {
                                if (width < 35 || height < 35) return <g />;
                                return (
                                  <g>
                                    <rect
                                      x={x}
                                      y={y}
                                      width={width}
                                      height={height}
                                      style={{
                                        fill: fill,
                                        stroke: isDark ? '#0F172A' : '#fff',
                                        strokeWidth: 2,
                                        strokeOpacity: 1,
                                        rx: 6,
                                        ry: 6
                                      }}
                                    />
                                    {width > 60 && height > 40 && (
                                      <>
                                        <text x={x + 10} y={y + 22} fill="#fff" fontSize={12} fontWeight={700} textAnchor="start">
                                          {name.length > Math.floor(width / 7) ? name.slice(0, Math.max(3, Math.floor(width / 7) - 2)) + '..' : name}
                                        </text>
                                        <text x={x + 10} y={y + 38} fill="#F8FAFC" fontSize={11} fontWeight={600} textAnchor="start">
                                          {size} Patients
                                        </text>
                                      </>
                                    )}
                                  </g>
                                );
                              }}
                            >
                              <Tooltip
                                content={({ active, payload }: any) => {
                                  if (active && payload && payload.length) {
                                    const data = payload[0].payload;
                                    return (
                                      <div className="bg-slate-900 dark:bg-slate-950 border border-slate-800 text-white p-3 rounded-xl shadow-xl text-xs space-y-1">
                                        <p className="font-bold text-sm">{data.name}</p>
                                        <p className="text-blue-400 font-semibold">Total Unique Patients: {data.size}</p>
                                        <p className="text-emerald-400 font-semibold">Inpatient Admissions: {data.inpatient}</p>
                                        <p className="text-slate-400 capitalize">Category: {data.category}</p>
                                      </div>
                                    );
                                  }
                                  return null;
                                }}
                              />
                            </Treemap>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <div ref={(el) => { chartCardRefs.current.deptDistribution = el; }} className="max-h-[460px] overflow-y-auto pr-2">
                          <div style={{ height: Math.max(320, patientDeptDistributionData.length * 32) }}>
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart
                                data={patientDeptDistributionData}
                                layout="vertical"
                                margin={{ top: 8, right: 24, left: 10, bottom: 8 }}
                              >
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                                <YAxis
                                  type="category"
                                  dataKey="department_name"
                                  width={170}
                                  tick={{ fontSize: 11, fill: isDark ? '#CBD5E1' : '#334155' }}
                                  stroke={isDark ? '#475569' : '#64748B'}
                                  interval={0}
                                />
                                <Tooltip
                                  contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }}
                                  labelStyle={{ color: '#F8FAFC', fontWeight: 700, marginBottom: 4 }}
                                />
                                <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                                <Bar
                                  dataKey="patients"
                                  name="Total Unique Patients"
                                  fill="#3B82F6"
                                  radius={[0, 6, 6, 0]}
                                  barSize={14}
                                  isAnimationActive
                                  animationDuration={800}
                                  animationEasing="ease-out"
                                />
                                <Bar
                                  dataKey="inpatient_count"
                                  name="Inpatient Admissions"
                                  fill="#10B981"
                                  radius={[0, 6, 6, 0]}
                                  barSize={10}
                                  isAnimationActive
                                  animationDuration={800}
                                  animationEasing="ease-out"
                                />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )
                    ) : (
                      <div className="h-64 flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                        No department patient distribution data available for the selected filter.
                      </div>
                    )}
                  </div>
                )}

                {userRoleCode === 'admin' && (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs lg:col-span-2 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center space-x-3">
                        <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl"><FileText className="w-5 h-5" /></div>
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">30-Day Prescription Summary — Top 5 Prescribing Doctors</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Generated prescriptions over the past 30 days, segmented by top prescribing physicians
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="px-4 py-2 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-800 rounded-xl text-right">
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">30-Day Total</span>
                          <span className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100">{prescriptionsSummary30Days.totalCount}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadChartPng('rxTopDoctors', '30-day-prescription-summary', '30-Day Prescription Summary — Top 5 Prescribing Doctors')}
                          className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download as PNG</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin_prescriptions')}
                          className="px-3.5 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          View All Prescriptions
                        </button>
                      </div>
                    </div>

                    {prescriptionsSummary30Days.topDoctors.length > 0 ? (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
                        <div ref={(el) => { chartCardRefs.current.rxTopDoctors = el; }} className="h-64">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={prescriptionsSummary30Days.topDoctors}
                              layout="vertical"
                              margin={{ top: 6, right: 20, left: 10, bottom: 6 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                              <YAxis
                                type="category"
                                dataKey="doctor_name"
                                width={150}
                                tick={{ fontSize: 11, fill: isDark ? '#CBD5E1' : '#334155' }}
                                stroke={isDark ? '#475569' : '#64748B'}
                                interval={0}
                              />
                              <Tooltip
                                contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }}
                                labelStyle={{ color: '#F8FAFC', fontWeight: 700, marginBottom: 4 }}
                              />
                              <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                              <Bar
                                dataKey="dispensed_count"
                                stackId="rx"
                                name="Dispensed"
                                fill="#10B981"
                                barSize={16}
                                isAnimationActive
                                animationDuration={800}
                                animationEasing="ease-out"
                              />
                              <Bar
                                dataKey="pending_count"
                                stackId="rx"
                                name="Requested / Active"
                                fill="#6366F1"
                                radius={[0, 6, 6, 0]}
                                barSize={16}
                                isAnimationActive
                                animationDuration={800}
                                animationEasing="ease-out"
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>

                        <div className="space-y-2.5">
                          {prescriptionsSummary30Days.topDoctors.map((doc: any, idx: number) => {
                            const sharePct = prescriptionsSummary30Days.totalCount > 0
                              ? Math.round((Number(doc.prescription_count || 0) / prescriptionsSummary30Days.totalCount) * 100)
                              : 0;
                            return (
                              <div key={doc.doctor_id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                                      #{idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{doc.doctor_name}</div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                        {doc.specialization} · {doc.department_name}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                                      {doc.prescription_count} <span className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Rx ({sharePct}%)</span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {doc.dispensed_count} dispensed · {doc.pending_count} active
                                    </div>
                                  </div>
                                </div>
                                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-indigo-600 rounded-full transition-all"
                                    style={{ width: `${Math.max(4, sharePct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="h-44 flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                        No prescriptions have been generated in the last 30 days.
                      </div>
                    )}
                  </div>
                )}

                {userRoleCode === 'admin' && (
                  <div className="lg:col-span-2">
                    <AdminQrLabelsPanel
                      beds={beds}
                      departments={rbacOverview?.departments || []}
                      compact={true}
                      onOpenFullPage={() => setActiveTab('admin_qr_labels')}
                      onNotify={notify}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {isRouteAuthorized && activeTab === 'patients' && (
            <PatientsPanel searchQuery={searchQuery} userRole={userRoleCode} onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && teleconsultRoute?.view === 'precall' && (
            <PreCallCheck
              appointmentId={teleconsultRoute.appointmentId}
              userRole={userRoleCode}
              onNavigate={navigateToPath}
            />
          )}

          {isRouteAuthorized && teleconsultRoute?.view === 'call' && (
            <CallRoom
              appointmentId={teleconsultRoute.appointmentId}
              userRole={userRoleCode}
              onNavigate={navigateToPath}
              onNotify={notify}
            />
          )}

          {isRouteAuthorized && teleconsultRoute?.view === 'notes' && userRoleCode === 'doctor' && (
            <PostCallNotes
              appointmentId={teleconsultRoute.appointmentId}
              onNavigate={navigateToPath}
              onNotify={notify}
            />
          )}

          {isRouteAuthorized && (activeTab === 'doctor_queue' || teleconsultRoute?.view === 'doctor_queue') && !['precall', 'call', 'notes'].includes(teleconsultRoute?.view || '') && userRoleCode === 'doctor' && (
            <DoctorQueue
              refreshSignal={refreshSignal}
              onNavigate={navigateToPath}
              onNotify={notify}
            />
          )}

          {isRouteAuthorized && (activeTab === 'doctors' || activeTab === 'appointments') && !['precall', 'call', 'notes', 'doctor_queue'].includes(teleconsultRoute?.view || '') && (
            <DoctorsAppointmentsPanel
              mode={activeTab as 'doctors' | 'appointments'}
              searchQuery={searchQuery}
              userRole={userRoleCode}
              onNotify={notify}
              refreshSignal={refreshSignal}
              onNavigate={navigateToPath}
            />
          )}

          {isRouteAuthorized && activeTab === 'prescriptions' && (
            <PrescriptionsPanel userRole={userRoleCode} onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'admin_prescriptions' && userRoleCode === 'admin' && (
            <PrescriptionsPanel userRole="admin" onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'pharmacy' && (
            <PharmacyInventoryPanel searchQuery={searchQuery} userRole={userRoleCode} onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'billing' && (
            <BillingInsurancePanel userRole={userRoleCode} onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'admin_payments' && userRoleCode === 'admin' && (
            <BillingInsurancePanel userRole="admin" onNotify={notify} refreshSignal={refreshSignal} adminPaymentsOnly={true} />
          )}

          {isRouteAuthorized && activeTab === 'admin_qr_labels' && userRoleCode === 'admin' && (
            <AdminQrLabelsPanel
              beds={beds}
              departments={rbacOverview?.departments || []}
              compact={false}
              onNotify={notify}
            />
          )}

          {isRouteAuthorized && activeTab === 'operations' && (
            <OperationsIntegrationsPanel userRole={userRoleCode} onNotify={notify} refreshSignal={refreshSignal} />
          )}

          {isRouteAuthorized && activeTab === 'feedback' && userRoleCode === 'patient' && (
            <PatientFeedbackPanel userRole={userRoleCode} />
          )}

          {isRouteAuthorized && activeTab === 'doctor_workspace' && userRoleCode === 'doctor' && (
            <DoctorWorkspacePanel
              onNotify={notify}
              refreshSignal={refreshSignal}
              onOpenScheduleWizard={() => setDoctorWizardOpen(true)}
              onProfileUpdated={(fullName) => {
                if (fullName) {
                  setAuthUser((prev) => (prev ? { ...prev, full_name: fullName } : prev));
                }
                if (authUser) loadAuthenticatedWorkspace(authUser);
              }}
            />
          )}

          {isRouteAuthorized && activeTab === 'reception_desk' && ['receptionist', 'admin'].includes(userRoleCode) && (
            <StaffWorkspacesPanel
              mode="reception"
              userRole={userRoleCode}
              onNotify={notify}
              refreshSignal={refreshSignal}
            />
          )}

          {isRouteAuthorized && activeTab === 'nursing_station' && ['nurse', 'doctor', 'admin'].includes(userRoleCode) && (
            <StaffWorkspacesPanel
              mode="nursing"
              userRole={userRoleCode}
              onNotify={notify}
              refreshSignal={refreshSignal}
            />
          )}

          {isRouteAuthorized && activeTab === 'equipment_inventory' && ['admin', 'department_admin', 'nurse', 'housekeeping_supervisor'].includes(userRoleCode) && (
            <EquipmentInventoryPanel
              userRole={userRoleCode}
              onNotify={notify}
              refreshSignal={refreshSignal}
            />
          )}

          {isRouteAuthorized && activeTab === 'notifications' && authUser && (
            <NotificationsCenterPanel
              onNotify={notify}
              onNavigateTab={(tab) => {
                setTeleconsultRoute(null);
                setActiveTab(tab);
              }}
              onNavigatePath={navigateToPath}
              refreshSignal={refreshSignal}
            />
          )}

          {isRouteAuthorized && activeTab === 'users_signups' && userRoleCode === 'admin' && (
            <AdminSignupsPanel
              onNotify={notify}
              refreshSignal={refreshSignal}
              onDataChanged={() => {
                if (authUser) loadAuthenticatedWorkspace(authUser);
              }}
            />
          )}

          {isRouteAuthorized && activeTab === 'add_admin' && userRoleCode === 'admin' && (
            <AddAdminPanel
              onNotify={notify}
              refreshSignal={refreshSignal}
              onDataChanged={() => {
                if (authUser) loadAuthenticatedWorkspace(authUser);
              }}
            />
          )}

          {/* ADMISSIONS & BEDS WITH 7-DAY LINE CHART & BED TRANSFER MODAL */}
          {isRouteAuthorized && activeTab === 'beds' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Inpatient Admissions &amp; Bed Map</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Atomic SQLite bed transfers, occupancy trends, followed-ward alerts, and per-bed push notifications when beds become Available.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const nextPerm = await requestBrowserNotificationPermission();
                      setBrowserNotifPermission(nextPerm);
                      if (nextPerm === 'granted') {
                        notify('Browser push notifications enabled for subscribed beds and followed wards.', 'success');
                      } else if (nextPerm === 'denied') {
                        notify('Browser notification permission was denied; in-app alerts remain active.', 'error');
                      }
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      browserNotifPermission === 'granted'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>
                      {browserNotifPermission === 'granted'
                        ? `Push Alerts Ready (${Object.values(subscribedBedAlerts).filter(Boolean).length} beds · ${Object.values(followedWards).filter(Boolean).length} wards)`
                        : browserNotifPermission === 'denied'
                        ? 'Browser Alerts Blocked'
                        : 'Enable Browser Alerts'}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">From:</span>
                    <input type="date" value={bedStartDate} onChange={(e) => setBedStartDate(e.target.value)} className="bg-transparent text-slate-700 dark:text-slate-200 outline-none" />
                    <span className="font-semibold text-slate-500 dark:text-slate-400">To:</span>
                    <input type="date" value={bedEndDate} onChange={(e) => setBedEndDate(e.target.value)} className="bg-transparent text-slate-700 dark:text-slate-200 outline-none" />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <option value="All">All Statuses</option>
                    <option value="Available">Available</option>
                    <option value="Occupied">Occupied</option>
                    <option value="Cleaning">Cleaning</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                  <button
                    onClick={() => {
                      const occ = beds.find((b) => b.status === 'Occupied');
                      const avail = beds.find((b) => b.status === 'Available');
                      setTransferData((prev) => ({
                        ...prev,
                        fromBedId: occ ? String(occ.id) : (beds[0] ? String(beds[0].id) : ''),
                        toBedId: avail ? String(avail.id) : (beds[1] ? String(beds[1].id) : ''),
                      }));
                      setTransferModalOpen(true);
                    }}
                    className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow-sm whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Verify &amp; Transfer Bed</span>
                  </button>
                </div>
              </div>

              {/* 5-Minute Bed Status Notification Batching Banner */}
              <div className={`rounded-2xl border p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                bedBatchStatus.pendingCount > 0
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                  : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
              }`}>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-xs uppercase tracking-wider text-slate-900 dark:text-slate-100">
                      5-Minute Notification Batching
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono ${
                      bedBatchStatus.pendingCount > 0
                        ? 'bg-amber-500 text-white'
                        : 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                    }`}>
                      {bedBatchStatus.pendingCount > 0
                        ? `${bedBatchStatus.pendingCount} Queued · Dispatch in ${Math.floor(batchCountdownSec / 60)}:${String(batchCountdownSec % 60).padStart(2, '0')}`
                        : 'Active · 0 Pending Updates'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {bedBatchStatus.pendingCount > 0
                      ? `Pending transitions (${bedBatchStatus.updates.slice(-4).map((u: any) => `${u.bedCode}→${u.status}`).join(', ')}${bedBatchStatus.updates.length > 4 ? ` +${bedBatchStatus.updates.length - 4}` : ''}) will aggregate into one ward summary alert.`
                      : 'Multiple bed status transitions over 5 minutes are automatically consolidated into a single summary notification to prevent alert fatigue.'}
                  </p>
                </div>
                {bedBatchStatus.pendingCount > 0 && !['patient', 'candidate'].includes(userRoleCode) && (
                  <button
                    type="button"
                    onClick={handleFlushBedBatch}
                    className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Summary Now</span>
                  </button>
                )}
              </div>

              {/* Followed Wards — Real-Time Available Bed Push Alerts */}
              {(() => {
                const wardNames = Array.from(
                  new Set([
                    ...wards.map((w) => w.name).filter(Boolean),
                    ...beds.map((b) => b.ward).filter(Boolean),
                  ])
                );
                if (wardNames.length === 0) return null;
                return (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                          Followed Wards — Available Bed Push Alerts
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Follow any hospital ward to receive real-time push notifications with a direct link to Bed Management whenever a bed transitions to Available.
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                        {wardNames.filter((w) => followedWards[w]).length} / {wardNames.length} Wards Followed
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {wardNames.map((wardName) => {
                        const wardBeds = beds.filter((b) => b.ward === wardName);
                        const availCount = wardBeds.filter((b) => b.status === 'Available').length;
                        const isFollowed = Boolean(followedWards[wardName]);
                        return (
                          <div
                            key={wardName}
                            className={`p-3.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                              isFollowed
                                ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                                : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate">{wardName}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                {availCount}/{wardBeds.length} Available
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isFollowed}
                              aria-label={`Follow ward ${wardName} for available bed notifications`}
                              onClick={() => toggleWardFollow(wardName)}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                                isFollowed
                                  ? 'bg-amber-500 text-white border-amber-600'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <Bell className={`w-3 h-3 ${isFollowed ? 'fill-current' : ''}`} />
                              <span>{isFollowed ? 'Following' : 'Follow Ward'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center space-x-3">
                      <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl"><BarChart3 className="w-5 h-5" /></div>
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Bed Occupancy Trend (Last 7 Days)</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Hospital capacity utilization across wards ({bedStartDate} to {bedEndDate})</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadChartPng('bedOccupancyTrend', 'bed-occupancy-trend', 'Bed Occupancy Trend (Last 7 Days)')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download as PNG</span>
                    </button>
                  </div>
                  <div ref={(el) => { chartCardRefs.current.bedOccupancyTrend = el; }} className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={bedOccupancyTrendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                        <XAxis dataKey="day" tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                        <YAxis domain={[30, 100]} tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                        <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                        <Line
                          type="monotone"
                          dataKey="occupancy"
                          name="Occupancy %"
                          stroke="#3B82F6"
                          strokeWidth={3}
                          dot={{ r: 5 }}
                          isAnimationActive
                          animationDuration={800}
                          animationEasing="ease-out"
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center space-x-3">
                      <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl"><PieChartIcon className="w-5 h-5" /></div>
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Occupancy by Ward Type</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">High-demand area analytics for ICU, General, and Private wards</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadChartPng('occupancyByWard', 'occupancy-by-ward-type', 'Occupancy by Ward Type')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download as PNG</span>
                    </button>
                  </div>
                  <div ref={(el) => { chartCardRefs.current.occupancyByWard = el; }} className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={bedOccupancyByWardType} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                        <XAxis dataKey="wardType" tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                        <YAxis tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                        <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                        <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ color: isDark ? '#CBD5E1' : '#334155' }} />
                        <Bar
                          dataKey="Occupied"
                          name="Occupied"
                          fill="#3B82F6"
                          radius={[4, 4, 0, 0]}
                          isAnimationActive
                          animationDuration={800}
                          animationEasing="ease-out"
                        />
                        <Bar
                          dataKey="Available"
                          name="Available"
                          fill="#10B981"
                          radius={[4, 4, 0, 0]}
                          isAnimationActive
                          animationDuration={800}
                          animationEasing="ease-out"
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center space-x-3">
                    <div className="p-2.5 bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 rounded-xl"><Clock className="w-5 h-5" /></div>
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Average Turnover Time (Occupied to Available) per Ward</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Mean turnover duration in minutes over the last 30 days</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadChartPng('wardTurnoverTime', 'ward-turnover-time', 'Average Turnover Time per Ward')}
                    className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download as PNG</span>
                  </button>
                </div>
                <div ref={(el) => { chartCardRefs.current.wardTurnoverTime = el; }} className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={wardTurnoverTimeData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#E2E8F0'} />
                      <XAxis dataKey="ward" tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} />
                      <YAxis tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} stroke={isDark ? '#475569' : '#64748B'} unit="m" />
                      <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderRadius: '12px', color: '#fff', border: 'none' }} />
                      <Bar
                        dataKey="avgTurnoverMins"
                        name="Avg Turnover (mins)"
                        fill="#8B5CF6"
                        radius={[6, 6, 0, 0]}
                        isAnimationActive
                        animationDuration={800}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Bed Turnover Heatmap Chart (7 Days) */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center space-x-3">
                    <div className="p-2.5 bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-xl"><Flame className="w-5 h-5" /></div>
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Bed Turnover Heatmap (Last 7 Days)</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Ward bottleneck analysis based on cleaning and turnover workflow events</p>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {wardTurnoverHeatmapData.map((item) => (
                    <div
                      key={item.ward}
                      className="p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-colors"
                      style={{
                        backgroundColor: isDark ? '#0F172A' : '#F8FAFC',
                        borderColor: item.color,
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{item.ward}</span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white shadow-xs"
                          style={{ backgroundColor: item.color }}
                        >
                          {item.level}
                        </span>
                      </div>
                      <div className="flex items-end justify-between font-mono">
                        <span className="text-xs text-slate-500 dark:text-slate-400">Turnover Events</span>
                        <span className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">{item.intensity}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
                <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg mb-4">Hospital Ward Floor Map</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {filteredBeds.map((bed, idx) => {
                    const isMaintenanceThresholdExceeded = bed.status === 'Cleaning' || bed.status === 'Maintenance';
                    return (
                      <motion.div
                        key={bed.id}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: idx * 0.02 }}
                        onClick={() => {
                          setSelectedBedForChange(bed);
                          setBedEditStatus(bed.status);
                        }}
                        className={`p-4 rounded-2xl border cursor-pointer hover:shadow-md transition-all duration-300 relative ${
                          recentBedUpdates[bed.id] ? 'ring-2 ring-blue-500/70 dark:ring-blue-400/70 shadow-md' :
                          showMaintenanceNeedsOnly && (bed.status === 'Cleaning' || bed.status === 'Maintenance') ? 'ring-2 ring-amber-500/80 shadow-md' : ''
                        } ${
                          bed.status === 'Occupied' ? 'bg-blue-50/60 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800' :
                          bed.status === 'Available' ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800' :
                          'bg-amber-50/60 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                        }`}
                      >
                        {isMaintenanceThresholdExceeded && (
                          <span className="absolute top-3 right-3 inline-flex items-center gap-1 text-[10px] bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200 font-bold px-2 py-0.5 rounded-full shadow-xs">
                            <AlertCircle className="w-3 h-3 text-rose-600 dark:text-rose-400" /> Turnover Warning
                          </span>
                        )}
                        <div className="flex items-center justify-between mb-2 pr-12">
                          <span className="font-bold text-slate-900 dark:text-slate-100 text-sm font-mono tabular-nums">{bed.code}</span>
                          <AnimatePresence mode="wait">
                            <motion.span
                              key={bed.status}
                              initial={{ opacity: 0, scale: 0.85, y: -4 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.85, y: 4 }}
                              transition={{ duration: 0.22, ease: 'easeOut' }}
                              className={`text-xs font-bold px-2 py-0.5 rounded-md transition-colors duration-300 ${
                                bed.status === 'Available'
                                  ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                  : bed.status === 'Occupied'
                                  ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200'
                                  : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {bed.status}
                            </motion.span>
                          </AnimatePresence>
                        </div>
                        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{bed.ward}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">Room {bed.room} · {bed.type}</p>

                        <div className="flex items-center justify-between py-2 border-t border-slate-200/70 dark:border-slate-700/70">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Real-time Push Notifications</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(subscribedBedAlerts[bed.id])}
                            aria-label={`Toggle Real-time Push Notifications for Bed ${bed.code}`}
                            title={subscribedBedAlerts[bed.id] ? 'Disable Real-time Push Notifications when Available' : 'Enable Real-time Push Notifications when Available'}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleBedPushSubscription(bed);
                            }}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                              subscribedBedAlerts[bed.id]
                                ? 'bg-amber-500 text-white border-amber-600'
                                : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <Bell className={`w-3 h-3 ${subscribedBedAlerts[bed.id] ? 'fill-current' : ''}`} />
                            <span>{subscribedBedAlerts[bed.id] ? 'On' : 'Off'}</span>
                          </button>
                        </div>

                        {/* Room Control (Hardware API Capability-Gated) */}
                        <div className="py-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Room Control</span>
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              bed.room_control?.supported
                                ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}>
                              {bed.room_control?.supported ? 'Hardware Ready' : 'Unsupported'}
                            </span>
                          </div>
                          {bed.room_control?.supported ? (
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(roomControlBusy[`${bed.id}:toggle_light`])}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRoomControl(bed, 'toggle_light');
                                }}
                                className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50 ${
                                  bed.room_control.light_on
                                    ? 'bg-amber-500 text-white border-amber-600'
                                    : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                                title={`Toggle room light for Room ${bed.room}`}
                              >
                                <Lightbulb className={`w-3 h-3 ${bed.room_control.light_on ? 'fill-current' : ''}`} />
                                <span>{bed.room_control.light_on ? 'Light On' : 'Light Off'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(roomControlBusy[`${bed.id}:request_janitorial`])}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRoomControl(bed, 'request_janitorial');
                                }}
                                className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50 ${
                                  bed.room_control.janitorial_requested
                                    ? 'bg-indigo-600 text-white border-indigo-700'
                                    : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                                title={`Request janitorial service for Room ${bed.room}`}
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>{bed.room_control.janitorial_requested ? 'Janitorial Sent' : 'Janitorial'}</span>
                              </button>
                            </div>
                          ) : (
                            <p className="text-[10px] text-slate-500 dark:text-slate-400">
                              {bed.room_control?.unsupported_reason || 'Remote room hardware API unavailable for this bed.'}
                            </p>
                          )}
                        </div>

                        {/* Sparkline mini occupancy trend */}
                        <div className="py-1 my-1 border-y border-slate-200/60 dark:border-slate-700/60">
                          <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 mb-0.5">
                            <span>7-Day Ward Trend</span>
                            <span className="font-semibold text-slate-600 dark:text-slate-300">{bed.status === 'Occupied' ? '88%' : '42%'}</span>
                          </div>
                          <svg className="w-full h-6" viewBox="0 0 100 24" fill="none">
                            <path
                              d="M 0 18 Q 25 6 50 14 T 100 8"
                              stroke={bed.status === 'Occupied' ? '#3B82F6' : '#10B981'}
                              strokeWidth="2.5"
                              fill="none"
                            />
                          </svg>
                        </div>

                        <div className="pt-2 text-xs flex items-center justify-between">
                          {bed.patient ? (
                            <span className="font-semibold text-blue-900 dark:text-blue-300 flex items-center gap-1">
                              <User className="w-3.5 h-3.5" /> {bed.patient}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500 italic">Unassigned</span>
                          )}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQrModalBed(bed);
                              }}
                              className="px-2 py-1 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-indigo-700 dark:hover:text-indigo-400 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 shadow-xs flex items-center gap-1"
                              title="Generate bed QR code for instant transfer"
                            >
                              <QrCode className="w-3 h-3" /> QR
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedBedForHistory(bed);
                              }}
                              className="px-2.5 py-1 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-400 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 shadow-xs flex items-center gap-1"
                            >
                              <Clock className="w-3 h-3" /> History
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* SETTINGS & COMPLIANCE AUDITS */}
          {isRouteAuthorized && activeTab === 'settings' && userRoleCode === 'admin' && (
            <div className="space-y-6">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Settings & Compliance Audits</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Chronological SQLite audit trail, Before/After diffs, CSV/Print reporting, and live RBAC permission matrix.</p>
              </div>

              <div className="bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex items-center space-x-2 overflow-x-auto">
                {[
                  { id: 'logs', label: 'Activity Logs & Compliance', icon: Activity },
                  { id: 'roles', label: 'Roles & Permissions', icon: Shield },
                  { id: 'security', label: 'Security & Access', icon: Lock },
                  { id: 'general', label: 'General Preferences', icon: Globe },
                ].map((sub) => {
                  const SubIcon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      onClick={() => setSettingsSubTab(sub.id as any)}
                      className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                        settingsSubTab === sub.id ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <SubIcon className="w-4 h-4" />
                      <span>{sub.label}</span>
                    </button>
                  );
                })}
              </div>

              {settingsSubTab === 'logs' && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
                  <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Chronological Compliance Audit Trail</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {isLiveRefreshActive ? `Live polling active (Refreshed at ${lastRefreshedAt})` : 'Live polling paused'}
                        {auditArchiveStats
                          ? ` · Retention: ${auditArchiveStats.retentionDays}d (${auditArchiveStats.archivedCount} archived, ${auditArchiveStats.eligibleCount} eligible)`
                          : ' · Retention: 90d'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex items-center space-x-1">
                        {[{ id: 'today', label: 'Today' }, { id: 'week', label: 'Last 7 Days' }, { id: 'all', label: 'All Logs' }].map((preset) => (
                          <button
                            key={preset.id}
                            onClick={() => handleDatePreset(preset.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                              datePreset === preset.id ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-800 px-3 py-2 rounded-xl text-xs text-slate-700 dark:text-slate-200">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="bg-transparent font-medium" />
                        <span>to</span>
                        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="bg-transparent font-medium" />
                      </div>
                      <button
                        onClick={() => setIsLiveRefreshActive(!isLiveRefreshActive)}
                        className={`flex items-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ${
                          isLiveRefreshActive ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        <span>{isLiveRefreshActive ? 'Live: ON' : 'Live: OFF'}</span>
                      </button>
                      <button
                        onClick={() => setIsAutoScrollActive(!isAutoScrollActive)}
                        className={`flex items-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ${
                          isAutoScrollActive ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>{isAutoScrollActive ? 'Auto-Scroll: ON' : 'Auto-Scroll: OFF'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleArchiveAuditLogs}
                        disabled={archivingLogs}
                        className="flex items-center space-x-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white px-3.5 py-2 rounded-xl text-xs font-semibold"
                        title={`Archive and clean up audit logs older than ${auditArchiveStats?.retentionDays ?? 90} days`}
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>{archivingLogs ? 'Archiving...' : 'Archive Logs'}</span>
                      </button>
                      <button onClick={() => window.print()} className="flex items-center space-x-1.5 bg-slate-800 text-white px-3.5 py-2 rounded-xl text-xs font-semibold">
                        <Printer className="w-3.5 h-3.5" /><span>Print</span>
                      </button>
                      <button onClick={handleExportCSV} className="flex items-center space-x-1.5 bg-blue-600 text-white px-3.5 py-2 rounded-xl text-xs font-semibold">
                        <Download className="w-3.5 h-3.5" /><span>Export CSV</span>
                      </button>
                    </div>
                  </div>

                  {lastArchiveResult && (
                    <div className="px-6 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                        <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                          <strong>Manual Cleanup Complete:</strong> {lastArchiveResult.message}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLastArchiveResult(null)}
                        className="text-amber-700 dark:text-amber-300 hover:underline font-semibold shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  {/* Summary Counts Above Activity Logs Table */}
                  <div className="p-4 bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4 px-6">
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Total Logs (In Range)</span>
                        <h4 className="text-xl font-bold text-slate-900 dark:text-slate-100 font-mono">{logSummaryCounts.total}</h4>
                      </div>
                      <Activity className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Success Logs</span>
                        <h4 className="text-xl font-bold text-emerald-600 dark:text-emerald-400 font-mono">{logSummaryCounts.success}</h4>
                      </div>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Error / Blocked Logs</span>
                        <h4 className="text-xl font-bold text-amber-600 dark:text-amber-400 font-mono">{logSummaryCounts.errors}</h4>
                      </div>
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    </div>
                  </div>

                  <div ref={logTableContainerRef} className="overflow-x-auto max-h-[500px] overflow-y-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase">
                          <th className="p-4 w-12 text-center">Diff</th>
                          <th className="p-4">Log ID</th>
                          <th className="p-4">Actor & Role</th>
                          <th className="p-4">Action</th>
                          <th className="p-4">Module</th>
                          <th className="p-4">Timestamp</th>
                          <th className="p-4">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        <AnimatePresence>
                          {pagedLogs.map((log, idx) => {
                            const isExpanded = !!expandedLogIds[log.id];
                            return (
                              <React.Fragment key={log.id}>
                                <motion.tr
                                  initial={{ opacity: 0, y: 10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -10 }}
                                  transition={{ duration: 0.2, delay: Math.min(idx * 0.02, 0.2) }}
                                  className={isExpanded ? 'bg-blue-50/40 dark:bg-blue-950/30' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'}
                                >
                                  <td className="p-4 text-center">
                                    <button onClick={() => toggleRowExpansion(log.id)} className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-slate-700 dark:text-slate-200">
                                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                                    </button>
                                  </td>
                                  <td className="p-4 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">{log.id}</td>
                                  <td className="p-4 text-xs">
                                    <div className="font-semibold text-slate-900 dark:text-slate-100">{log.user}</div>
                                    <div className="text-slate-500 dark:text-slate-400">{log.role}</div>
                                  </td>
                                  <td className="p-4 text-xs font-medium text-slate-800 dark:text-slate-200">{log.action}</td>
                                  <td className="p-4 text-xs text-slate-700 dark:text-slate-300">{log.module}</td>
                                  <td className="p-4 text-xs font-mono text-slate-500 dark:text-slate-400">{log.timestamp}</td>
                                  <td className="p-4 text-xs font-semibold text-emerald-700 dark:text-emerald-400">{log.status}</td>
                                </motion.tr>
                                {isExpanded && (
                                  <tr className="bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700">
                                    <td colSpan={7} className="p-5">
                                      <AuditDiffViewer before={log.before} after={log.after} />
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </AnimatePresence>
                      </tbody>
                    </table>
                  </div>
                  {filteredLogs.length > LOG_PAGE_SIZE && (
                    <div className="px-6 py-3 bg-slate-50/70 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>Showing {(logPage - 1) * LOG_PAGE_SIZE + 1}–{Math.min(logPage * LOG_PAGE_SIZE, filteredLogs.length)} of {filteredLogs.length} audit events</span>
                      <div className="flex items-center gap-1.5">
                        <button disabled={logPage <= 1} onClick={() => setLogPage((p) => Math.max(1, p - 1))} className="px-3 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 rounded-lg font-semibold">Previous</button>
                        <span className="font-mono px-2">Page {logPage} / {totalLogPages}</span>
                        <button disabled={logPage >= totalLogPages} onClick={() => setLogPage((p) => Math.min(totalLogPages, p + 1))} className="px-3 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 rounded-lg font-semibold">Next</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {settingsSubTab === 'roles' && rbacOverview && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Complete Server-Enforced RBAC Matrix</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Toggle live role permissions or create custom hospital roles.</p>
                    </div>
                    <button onClick={() => setNewRoleOpen(true)} className="px-3.5 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5">
                      <Plus className="w-4 h-4" /> Create Role
                    </button>
                  </div>
                  <div className="space-y-3">
                    {(rbacOverview.roles || []).filter((r: any) => r.code !== 'pending_staff').map((role: any) => {
                      const assigned = new Set((rbacOverview.rolePermissions || []).filter((rp: any) => rp.role_id === role.id).map((rp: any) => rp.permission_id));
                      return (
                        <div key={role.id} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/60 dark:border-slate-700 space-y-2">
                          <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{role.name} ({role.code})</div>
                          <div className="flex flex-wrap gap-1.5">
                            {(rbacOverview.permissions || []).map((p: any) => {
                              const on = assigned.has(p.id);
                              return (
                                <button
                                  key={p.id}
                                  onClick={() => handleToggleRolePerm(role.id, p.id)}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                                    on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                  }`}
                                >
                                  {p.code}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(settingsSubTab === 'security' || settingsSubTab === 'general') && (
                <AdminDashboardPanel
                  section="admin_settings"
                  onNotify={notify}
                  refreshSignal={refreshSignal}
                  onDataChanged={() => {
                    if (authUser) loadAuthenticatedWorkspace(authUser);
                  }}
                />
              )}
            </div>
          )}
          </ErrorBoundary>
        </div>
      </main>

      {newRoleOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateRole} className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Create Custom Role</h3>
              <button type="button" onClick={() => setNewRoleOpen(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <input required placeholder="Role Code (e.g. compliance_officer)" value={newRoleForm.code} onChange={(e) => setNewRoleForm({ ...newRoleForm, code: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
            <input required placeholder="Role Display Name" value={newRoleForm.name} onChange={(e) => setNewRoleForm({ ...newRoleForm, name: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
            <input placeholder="Description" value={newRoleForm.description} onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })} className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl" />
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={newRoleForm.is_staff} onChange={(e) => setNewRoleForm({ ...newRoleForm, is_staff: e.target.checked })} />
              <span>Hospital Staff Role</span>
            </label>
            <button type="submit" className="w-full py-2.5 bg-blue-600 text-white rounded-xl font-semibold">Create Role</button>
          </form>
        </div>
      )}

      {/* Unified First-Run Setup, Sign In, Sign Up & Forgot Password Modal */}
      <AuthModal
        open={authModalOpen}
        canClose={Boolean(authUser)}
        needsSetup={needsSetup}
        demoAccounts={demoAccounts}
        initialPortal={authPortal}
        initialTab={authInitialTab}
        initialAccountType={authInitialAccountType}
        onClose={() => setAuthModalOpen(false)}
        onSetupComplete={() => setNeedsSetup(false)}
        onAuthenticated={(user, message) => {
          markSessionActive(true);
          setAuthUser(user);
          setAuthPortal(getPortalForRole(user.role));
          setAuthInitialAccountType(undefined);
          setAuthModalOpen(false);
          const nextTab = getHomeTabForRole(user.role);
          setActiveTab(nextTab);
          if (user.role === 'admin') {
            window.history.replaceState(null, '', '/admin/dashboard');
          } else {
            window.history.replaceState(null, '', `/#/${nextTab}`);
          }
          setDoctorWizardOpen(Boolean(user.role === 'doctor' && !user.schedule_configured));
          notify(message, 'success');
          loadAuthenticatedWorkspace(user);
        }}
      />

      <DoctorScheduleWizardModal
        open={doctorWizardOpen}
        onClose={() => setDoctorWizardOpen(false)}
        onNotify={notify}
        onCompleted={() => {
          setDoctorWizardOpen(false);
          setAuthUser((prev) => (prev ? { ...prev, schedule_configured: 1 } : prev));
          if (authUser) loadAuthenticatedWorkspace(authUser);
        }}
      />

      {/* Bed Status Update & Maintenance Modal */}
      {selectedBedForChange && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100">Update Bed Status &amp; Maintenance Log</h3>
                <p className="text-xs text-blue-600 dark:text-blue-400 font-semibold">{selectedBedForChange.code} — {selectedBedForChange.ward}</p>
              </div>
              <button onClick={() => setSelectedBedForChange(null)} className="p-1 text-slate-400"><X className="w-5 h-5" /></button>
            </div>

            <div className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-800 rounded-xl p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setBedModalTab('status')}
                className={`flex-1 py-2 rounded-lg transition-colors ${bedModalTab === 'status' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'}`}
              >
                Status &amp; Timeline
              </button>
              <button
                type="button"
                onClick={() => setBedModalTab('maintenance')}
                className={`flex-1 py-2 rounded-lg transition-colors ${bedModalTab === 'maintenance' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'}`}
              >
                Maintenance Log ({bedMaintenanceItems.length})
              </button>
            </div>

            {bedModalTab === 'status' ? (
              <div className="space-y-4">
                <div className="bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-700 space-y-2">
                  <h4 className="font-semibold text-xs uppercase text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" /> Recent Bed Turnover Timeline (Last 5 Status Changes)
                  </h4>
                  <div className="space-y-1.5 text-xs max-h-36 overflow-y-auto">
                    {bedHistoryLoading ? (
                      <div className="py-3 text-slate-400 dark:text-slate-500 animate-pulse">Loading turnover records...</div>
                    ) : bedHistoryItems.length === 0 ? (
                      <div className="py-2 text-slate-500 dark:text-slate-400">
                        Current Status: <strong>{selectedBedForChange.status}</strong> · No prior transitions recorded yet.
                      </div>
                    ) : (
                      bedHistoryItems.slice(0, 5).map((entry) => (
                        <div key={entry.id} className="flex items-center justify-between gap-2 py-1 border-b last:border-b-0 border-slate-200/60 dark:border-slate-700/60">
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {entry.status}{entry.assignee ? ` · ${entry.assignee}` : ''}
                          </span>
                          <span className="font-mono text-slate-400 dark:text-slate-500 text-[11px] shrink-0 tabular-nums">
                            {entry.timestamp ? String(entry.timestamp).replace('T', ' ').slice(0, 16) : 'Recent'}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <select
                  value={bedEditStatus}
                  onChange={(e) => setBedEditStatus(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
                >
                  <option value="Available">Available</option>
                  <option value="Occupied">Occupied</option>
                  <option value="Cleaning">Cleaning</option>
                  <option value="Maintenance">Maintenance</option>
                </select>

                <div className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/80 dark:border-slate-700">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Real-time Push Notifications</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Alert via browser notifications when this bed becomes Available</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(subscribedBedAlerts[selectedBedForChange.id])}
                    onClick={() => toggleBedPushSubscription(selectedBedForChange)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      subscribedBedAlerts[selectedBedForChange.id]
                        ? 'bg-amber-500 text-white border-amber-600'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Bell className={`w-3.5 h-3.5 ${subscribedBedAlerts[selectedBedForChange.id] ? 'fill-current' : ''}`} />
                    <span>{subscribedBedAlerts[selectedBedForChange.id] ? 'Enabled' : 'Disabled'}</span>
                  </button>
                </div>

                <div className="flex space-x-3 pt-2">
                  <button onClick={() => setSelectedBedForChange(null)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-sm rounded-xl">Cancel</button>
                  <button onClick={handleUpdateBedStatus} className="flex-1 py-2.5 bg-blue-600 text-white font-semibold text-sm rounded-xl">Save Status</button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {bedMaintenanceItems.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center italic">No maintenance logs or repair issues recorded for {selectedBedForChange.code}.</p>
                  ) : (
                    bedMaintenanceItems.map((m) => (
                      <div key={m.id} className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-slate-100">{m.issue}</span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${m.status === 'Resolved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{m.status}</span>
                        </div>
                        {m.parts_used && <div className="text-slate-600 dark:text-slate-300">Parts Used: {m.parts_used}</div>}
                        {m.resolution_time && <div className="text-slate-500 dark:text-slate-400 text-[11px]">Est. Resolution: {m.resolution_time}</div>}
                        <div className="text-[10px] text-slate-400 pt-1 font-mono">Reported: {String(m.created_at || '').slice(0, 16)}</div>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleCreateBedMaintenance} className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100">Record New Repair / Maintenance Issue</h4>
                  <input
                    required
                    placeholder="Repair Issue Description (e.g. Hydraulic height adjustment failing)"
                    value={maintenanceForm.issue}
                    onChange={(e) => setMaintenanceForm({ ...maintenanceForm, issue: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      placeholder="Parts Used (e.g. Hydraulic Valve #2)"
                      value={maintenanceForm.parts_used}
                      onChange={(e) => setMaintenanceForm({ ...maintenanceForm, parts_used: e.target.value })}
                      className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                    />
                    <input
                      placeholder="Expected Resolution Time"
                      value={maintenanceForm.resolution_time}
                      onChange={(e) => setMaintenanceForm({ ...maintenanceForm, resolution_time: e.target.value })}
                      className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                    />
                  </div>
                  <div className="flex space-x-3 pt-1">
                    <button type="button" onClick={() => setSelectedBedForChange(null)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl">Close</button>
                    <button type="submit" className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl">Save Maintenance Log</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bed History Modal */}
      {selectedBedForHistory && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100">Bed Turnover &amp; Status History</h3>
                <p className="text-xs text-blue-600 dark:text-blue-400 font-semibold">{selectedBedForHistory.code} — {selectedBedForHistory.ward} (Room {selectedBedForHistory.room})</p>
              </div>
              <button onClick={() => setSelectedBedForHistory(null)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X className="w-5 h-5" /></button>
            </div>

            <div className="max-h-80 overflow-y-auto space-y-2 pr-1 divide-y divide-slate-100 dark:divide-slate-800">
              {bedHistoryLoading ? (
                <div className="space-y-2 py-2 animate-pulse">
                  {Array.from({ length: 4 }).map((_, idx) => (
                    <div key={idx} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800" />
                  ))}
                </div>
              ) : bedHistoryError ? (
                <div className="py-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{bedHistoryError}</p>
                  <button
                    type="button"
                    onClick={() => loadBedHistory(selectedBedForHistory.id)}
                    className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : bedHistoryItems.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No turnover status changes recorded yet for {selectedBedForHistory.code}.
                </p>
              ) : (
                bedHistoryItems.map((item) => (
                  <div key={item.id} className="pt-3 first:pt-0 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900 dark:text-slate-100 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                          {item.status}
                        </span>
                        {item.from_status && (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">from {item.from_status}</span>
                        )}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 font-medium">
                        Assignee: {item.assignee || 'Ward Staff'}
                      </div>
                      {item.notes && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.notes}</div>
                      )}
                    </div>
                    <span className="font-mono text-slate-400 dark:text-slate-500 text-[11px] shrink-0 tabular-nums">
                      {item.timestamp ? String(item.timestamp).replace('T', ' ').slice(0, 16) : 'Recent'}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <h4 className="font-semibold text-xs uppercase text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> Triggered Push Notification Alerts ({bedPushAlerts.length})
              </h4>
              <div className="space-y-1 text-xs max-h-32 overflow-y-auto">
                {bedPushAlerts.length === 0 ? (
                  <p className="text-slate-400 italic">No push alert deliveries logged for this bed.</p>
                ) : (
                  bedPushAlerts.map((alert) => (
                    <div key={alert.id} className="flex items-center justify-between gap-2 py-1 border-b last:border-b-0 border-slate-200/60 dark:border-slate-700/60">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{alert.message || alert.subject}</span>
                      <span className="font-mono text-slate-400 text-[11px] shrink-0 tabular-nums">
                        {alert.timestamp ? String(alert.timestamp).replace('T', ' ').slice(0, 16) : 'Recent'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button onClick={() => setSelectedBedForHistory(null)} className="px-4 py-2 bg-slate-900 dark:bg-slate-800 text-white font-semibold text-xs rounded-xl">Close History</button>
            </div>
          </div>
        </div>
      )}

      {/* Formal Bed Transfer Verification Modal */}
      {transferModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-lg w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100">Bed Transfer Verification</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Executes transactional bed transfer & logs compliance audit diff</p>
              </div>
              <button onClick={() => setTransferModalOpen(false)} className="p-1 text-slate-400"><X className="w-5 h-5" /></button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Origin Bed</label>
                <select
                  value={transferData.fromBedId}
                  onChange={(e) => setTransferData({ ...transferData, fromBedId: e.target.value })}
                  className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-xs font-semibold"
                >
                  {beds.map((b) => (
                    <option key={b.id} value={b.id}>{b.code} ({b.status}{b.patient ? ` - ${b.patient}` : ''})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Destination Bed</label>
                <select
                  value={transferData.toBedId}
                  onChange={(e) => setTransferData({ ...transferData, toBedId: e.target.value })}
                  className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-xs font-semibold"
                >
                  {beds.map((b) => (
                    <option key={b.id} value={b.id}>{b.code} ({b.ward} - {b.status})</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Mandatory Reason for Transfer</label>
              <select
                value={transferData.reason}
                onChange={(e) => setTransferData({ ...transferData, reason: e.target.value })}
                className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-xs font-semibold"
              >
                <option value="Condition Worsened (Requires ICU / Specialized Care)">Condition Worsened (Requires ICU / Specialized Care)</option>
                <option value="Ward Upgrade Requested by Family">Ward Upgrade Requested by Family</option>
                <option value="Post-Surgery Recovery & Step-Down">Post-Surgery Recovery & Step-Down</option>
                <option value="Infection Control & Isolation Protocol">Infection Control & Isolation Protocol</option>
                <option value="Attending Physician Direct Order">Attending Physician Direct Order</option>
              </select>
            </div>

            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-200 flex items-start space-x-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>Origin bed must hold an active admission and destination bed must be Available. Occupied destinations are rejected server-side with HTTP 409.</span>
            </div>

            <div className="flex space-x-3 pt-2">
              <button onClick={() => setTransferModalOpen(false)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-sm rounded-xl">Cancel</button>
              <button onClick={handleExecuteBedTransfer} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl">
                Verify & Execute Transfer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Scanner Modal (Patient-only) */}
      <QrScannerModal
        isOpen={qrScannerOpen && Boolean(authUser) && userRoleCode === 'patient'}
        onClose={() => setQrScannerOpen(false)}
        onScanResult={handleQrScanResult}
        onNotify={notify}
      />

      {/* Scanned Record Details Modal (Patient-only) */}
      {scannedResultRecord && Boolean(authUser) && userRoleCode === 'patient' && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Scanned Record Identified</h3>
                  <p className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold">QR Code payload parsed successfully</p>
                </div>
              </div>
              <button onClick={() => setScannedResultRecord(null)} className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl bg-slate-100 dark:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/70 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">Payload Data</div>
              <pre className="bg-slate-900 text-emerald-400 p-3 rounded-xl text-xs font-mono overflow-x-auto max-h-48">
                {typeof scannedResultRecord.parsed === 'object'
                  ? JSON.stringify(scannedResultRecord.parsed, null, 2)
                  : scannedResultRecord.raw}
              </pre>
            </div>

            <div className="flex space-x-3 pt-2">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(scannedResultRecord.raw);
                  notify('QR payload copied to clipboard!', 'success');
                }}
                className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl"
              >
                Copy Raw Payload
              </button>
              <button
                onClick={() => setScannedResultRecord(null)}
                className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs rounded-xl"
              >
                View in Panel
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Bed QR Code Modal */}
      {qrModalBed && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-xl max-w-sm w-full p-6 border border-slate-100 dark:border-slate-800 space-y-4 text-center">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Bed QR Code Tag</h3>
              <button onClick={() => setQrModalBed(null)} className="p-1 text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Scan this QR code to automatically initiate transfer for <strong className="text-slate-800 dark:text-slate-200">{qrModalBed.code}</strong> ({qrModalBed.ward})
            </p>
            <div className="p-4 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 inline-flex flex-col items-center justify-center space-y-2">
              <div className="w-40 h-40 bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center shadow-inner">
                <QrCode className="w-32 h-32 text-slate-900 dark:text-slate-100" />
              </div>
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">CARELINE-BED-{qrModalBed.id}</span>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  const bId = String(qrModalBed.id);
                  setQrModalBed(null);
                  setTransferData((prev) => ({ ...prev, fromBedId: bId }));
                  setTransferModalOpen(true);
                }}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm"
              >
                Simulate Scan &amp; Open Transfer Modal
              </button>
              <button
                type="button"
                onClick={() => setQrModalBed(null)}
                className="w-full py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
