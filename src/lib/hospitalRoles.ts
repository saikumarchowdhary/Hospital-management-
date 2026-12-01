export interface HospitalRoleDefinition {
  id: string;
  roleCode: string;
  portalType:
    | 'patient'
    | 'doctor'
    | 'staff'
    | 'admin'
    | 'department_admin'
    | 'hr'
    | 'publisher'
    | 'approver'
    | 'management';
  staffSubRole?: string;
  title: string;
  shortTitle: string;
  badge: string;
  category:
    | 'Patient & Public'
    | 'Clinical & Medical'
    | 'Diagnostics & Pharmacy'
    | 'Nursing & Inpatient Care'
    | 'Front Desk & Financials'
    | 'Emergency & Surgical'
    | 'Logistics & Medical Records'
    | 'Executive & Governance';
  description: string;
  keyWorkflows: string[];
  loginPath: string;
  registerPath: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  defaultDemo: {
    email: string;
    pass: string;
    name: string;
    designation: string;
  };
  accent: {
    bgLight: string;
    bgDark: string;
    borderLight: string;
    borderDark: string;
    textLight: string;
    textDark: string;
    badgeBg: string;
    badgeText: string;
  };
}

export const ALL_16_HOSPITAL_ROLES: HospitalRoleDefinition[] = [
  // 1. Patient Portal
  {
    id: 'patient',
    roleCode: 'patient',
    portalType: 'patient',
    title: 'Patient Login Portal',
    shortTitle: 'Patient',
    badge: 'Patient Care & EHR',
    category: 'Patient & Public',
    description: 'Personal health records, appointments, digital prescriptions, lab results, billing and vitals tracking.',
    keyWorkflows: ['Book Doctor Consultations', 'View Digital Prescriptions (Rx)', 'Check Diagnostic Lab Reports', 'Pay Invoices & Hospital Bills'],
    loginPath: '/login/patient',
    registerPath: '/register/patient',
    identifierLabel: 'Patient Email, Phone, or MRN',
    identifierPlaceholder: 'e.g. patient@demo.com or +1-555-0101',
    defaultDemo: {
      email: 'patient@demo.com',
      pass: 'Patient@123',
      name: 'Sarah Jenkins',
      designation: 'Patient (MRN-1001)',
    },
    accent: {
      bgLight: 'bg-cyan-50/70',
      bgDark: 'dark:bg-cyan-950/40',
      borderLight: 'border-cyan-200',
      borderDark: 'dark:border-cyan-800',
      textLight: 'text-cyan-800',
      textDark: 'dark:text-cyan-200',
      badgeBg: 'bg-cyan-100 dark:bg-cyan-900/60',
      badgeText: 'text-cyan-800 dark:text-cyan-200',
    },
  },

  // 2. Doctor Portal
  {
    id: 'doctor',
    roleCode: 'doctor',
    portalType: 'doctor',
    title: 'Doctor / Specialist Portal',
    shortTitle: 'Doctor',
    badge: 'Clinical Physician',
    category: 'Clinical & Medical',
    description: 'Outpatient consultations, clinical encounters, digital prescriptions, diagnostic orders and telemedicine video queue.',
    keyWorkflows: ['OPD Patient Encounter Queue', 'Digital Prescription Writing (Rx)', 'Lab & Imaging Order Entry', 'Teleconsultation Video Calls'],
    loginPath: '/login/doctor',
    registerPath: '/register/doctor',
    identifierLabel: 'Doctor Email, Phone, or Physician Code',
    identifierPlaceholder: 'e.g. doctor@demo.com or DR-2001',
    defaultDemo: {
      email: 'doctor@demo.com',
      pass: 'Doctor@123',
      name: 'Dr. Elena Rostova',
      designation: 'Senior Cardiologist (DR-2001)',
    },
    accent: {
      bgLight: 'bg-emerald-50/70',
      bgDark: 'dark:bg-emerald-950/40',
      borderLight: 'border-emerald-200',
      borderDark: 'dark:border-emerald-800',
      textLight: 'text-emerald-800',
      textDark: 'dark:text-emerald-200',
      badgeBg: 'bg-emerald-100 dark:bg-emerald-900/60',
      badgeText: 'text-emerald-800 dark:text-emerald-200',
    },
  },

  // 3. Nursing Staff Portal
  {
    id: 'nursing',
    roleCode: 'nurse',
    portalType: 'staff',
    staffSubRole: 'nurse',
    title: 'Nursing Staff Portal',
    shortTitle: 'Nursing Staff',
    badge: 'Ward & Patient Care',
    category: 'Nursing & Inpatient Care',
    description: 'Inpatient vital monitoring, Medication Administration Record (MAR), shift handovers, and doctor order execution.',
    keyWorkflows: ['Vitals & Triage Recording', 'Medication Administration (MAR)', 'Nurse Station Bed Oversight', 'Doctor Order Execution'],
    loginPath: '/login/nursing',
    registerPath: '/register/nursing',
    identifierLabel: 'Nurse Email, Badge ID, or Phone',
    identifierPlaceholder: 'e.g. nurse@demo.com or NUR-3001',
    defaultDemo: {
      email: 'nurse@demo.com',
      pass: 'Nurse@123',
      name: 'Clara Bennett',
      designation: 'Registered Nurse (NUR-3001)',
    },
    accent: {
      bgLight: 'bg-rose-50/70',
      bgDark: 'dark:bg-rose-950/40',
      borderLight: 'border-rose-200',
      borderDark: 'dark:border-rose-800',
      textLight: 'text-rose-800',
      textDark: 'dark:text-rose-200',
      badgeBg: 'bg-rose-100 dark:bg-rose-900/60',
      badgeText: 'text-rose-800 dark:text-rose-200',
    },
  },

  // 4. Receptionist Portal
  {
    id: 'receptionist',
    roleCode: 'receptionist',
    portalType: 'staff',
    staffSubRole: 'receptionist',
    title: 'Receptionist & Front Desk Portal',
    shortTitle: 'Receptionist',
    badge: 'Front Desk & Tokens',
    category: 'Front Desk & Financials',
    description: 'Patient on-site registration, OPD queue token generation, appointment scheduling, and front-desk visitor check-in.',
    keyWorkflows: ['Patient Check-in & Registration', 'OPD Token Generation', 'Doctor Appointment Booking', 'Admission Desk Routing'],
    loginPath: '/login/receptionist',
    registerPath: '/register/receptionist',
    identifierLabel: 'Receptionist Email or Staff ID',
    identifierPlaceholder: 'e.g. reception@demo.com or REC-4001',
    defaultDemo: {
      email: 'reception@demo.com',
      pass: 'Reception@123',
      name: 'Marcus Reed',
      designation: 'Head Receptionist (REC-4001)',
    },
    accent: {
      bgLight: 'bg-amber-50/70',
      bgDark: 'dark:bg-amber-950/40',
      borderLight: 'border-amber-200',
      borderDark: 'dark:border-amber-800',
      textLight: 'text-amber-800',
      textDark: 'dark:text-amber-200',
      badgeBg: 'bg-amber-100 dark:bg-amber-900/60',
      badgeText: 'text-amber-800 dark:text-amber-200',
    },
  },

  // 5. Laboratory Technician Portal
  {
    id: 'laboratory',
    roleCode: 'lab_staff',
    portalType: 'staff',
    staffSubRole: 'lab_staff',
    title: 'Laboratory Technician Portal',
    shortTitle: 'Lab Technician',
    badge: 'Pathology & Diagnostic',
    category: 'Diagnostics & Pharmacy',
    description: 'Specimen barcode tracking, automated analyzer integration, hematology/biochemistry test results and report publishing.',
    keyWorkflows: ['Specimen Collection & Barcode Scan', 'Analyzer Test Entry', 'Result Verification & Flagging', 'Doctor Report Release'],
    loginPath: '/login/laboratory',
    registerPath: '/register/laboratory',
    identifierLabel: 'Lab Tech Email or Staff ID',
    identifierPlaceholder: 'e.g. lab@demo.com or LAB-6001',
    defaultDemo: {
      email: 'lab@demo.com',
      pass: 'Lab@123',
      name: 'David Kim',
      designation: 'Senior Lab Technician (LAB-6001)',
    },
    accent: {
      bgLight: 'bg-teal-50/70',
      bgDark: 'dark:bg-teal-950/40',
      borderLight: 'border-teal-200',
      borderDark: 'dark:border-teal-800',
      textLight: 'text-teal-800',
      textDark: 'dark:text-teal-200',
      badgeBg: 'bg-teal-100 dark:bg-teal-900/60',
      badgeText: 'text-teal-800 dark:text-teal-200',
    },
  },

  // 6. Radiology Technician Portal
  {
    id: 'radiology',
    roleCode: 'radiologist',
    portalType: 'staff',
    staffSubRole: 'radiologist',
    title: 'Radiology Technician Portal',
    shortTitle: 'Radiology Tech',
    badge: 'Medical Imaging',
    category: 'Diagnostics & Pharmacy',
    description: 'X-Ray, CT Scan, MRI and Ultrasound imaging schedule, DICOM studies, PACS integration and radiologist impressions.',
    keyWorkflows: ['Imaging Modality Scheduling', 'DICOM / PACS Worklist', 'Radiologist Study Reporting', 'Emergency Trauma Scans'],
    loginPath: '/login/radiology',
    registerPath: '/register/radiology',
    identifierLabel: 'Radiology Staff Email or ID',
    identifierPlaceholder: 'e.g. radiology@demo.com or RAD-1601',
    defaultDemo: {
      email: 'radiology@demo.com',
      pass: 'Radiology@123',
      name: 'Dr. Nina Volkov',
      designation: 'Consultant Radiologist (RAD-1601)',
    },
    accent: {
      bgLight: 'bg-violet-50/70',
      bgDark: 'dark:bg-violet-950/40',
      borderLight: 'border-violet-200',
      borderDark: 'dark:border-violet-800',
      textLight: 'text-violet-800',
      textDark: 'dark:text-violet-200',
      badgeBg: 'bg-violet-100 dark:bg-violet-900/60',
      badgeText: 'text-violet-800 dark:text-violet-200',
    },
  },

  // 7. Pharmacist Portal
  {
    id: 'pharmacy',
    roleCode: 'pharmacist',
    portalType: 'staff',
    staffSubRole: 'pharmacist',
    title: 'Pharmacist & Dispensary Portal',
    shortTitle: 'Pharmacist',
    badge: 'Dispensary & Stock',
    category: 'Diagnostics & Pharmacy',
    description: 'Digital prescription dispensing, batch & expiry control, medicine inventory reordering, and drug interaction safety.',
    keyWorkflows: ['Prescription Dispensing Queue', 'Batch Expiry & Low Stock Alerts', 'Medicine Reorder Level Tracking', 'Barcode Medicine Validation'],
    loginPath: '/login/pharmacy',
    registerPath: '/register/pharmacy',
    identifierLabel: 'Pharmacist Email or Staff Code',
    identifierPlaceholder: 'e.g. pharmacy@demo.com or PHM-7001',
    defaultDemo: {
      email: 'pharmacy@demo.com',
      pass: 'Pharmacy@123',
      name: 'Priya Nair',
      designation: 'Chief Pharmacist (PHM-7001)',
    },
    accent: {
      bgLight: 'bg-lime-50/70',
      bgDark: 'dark:bg-lime-950/40',
      borderLight: 'border-lime-200',
      borderDark: 'dark:border-lime-800',
      textLight: 'text-lime-800',
      textDark: 'dark:text-lime-200',
      badgeBg: 'bg-lime-100 dark:bg-lime-900/60',
      badgeText: 'text-lime-800 dark:text-lime-200',
    },
  },

  // 8. Accountant Portal
  {
    id: 'accountant',
    roleCode: 'accountant',
    portalType: 'staff',
    staffSubRole: 'accountant',
    title: 'Accountant & Billing Portal',
    shortTitle: 'Accountant',
    badge: 'Revenue & Accounts',
    category: 'Front Desk & Financials',
    description: 'Outpatient billing, inpatient final discharge invoicing, insurance pre-authorization claims, Razorpay/UPI reconciliations and daily cash books.',
    keyWorkflows: ['IPD & OPD Invoicing', 'Insurance Claim Pre-Auth', 'Digital Payment Reconciliations', 'Department Revenue Auditing'],
    loginPath: '/login/accountant',
    registerPath: '/register/accountant',
    identifierLabel: 'Accountant Email or Finance ID',
    identifierPlaceholder: 'e.g. accounts@demo.com or ACC-8001',
    defaultDemo: {
      email: 'accounts@demo.com',
      pass: 'Accounts@123',
      name: 'Victor Alvarez',
      designation: 'Finance Controller (ACC-8001)',
    },
    accent: {
      bgLight: 'bg-green-50/70',
      bgDark: 'dark:bg-green-950/40',
      borderLight: 'border-green-200',
      borderDark: 'dark:border-green-800',
      textLight: 'text-green-800',
      textDark: 'dark:text-green-200',
      badgeBg: 'bg-green-100 dark:bg-green-900/60',
      badgeText: 'text-green-800 dark:text-green-200',
    },
  },

  // 9. Ward Staff Portal
  {
    id: 'ward-staff',
    roleCode: 'case_manager',
    portalType: 'staff',
    staffSubRole: 'case_manager',
    title: 'Ward Staff & Admissions Portal',
    shortTitle: 'Ward Staff',
    badge: 'Inpatient Bed Operations',
    category: 'Nursing & Inpatient Care',
    description: 'Real-time bed occupancy board, ICU and general ward transfers, housekeeping cleaning releases, and discharge coordination.',
    keyWorkflows: ['Interactive Bed Allocation Board', 'Emergency ICU Transfers', 'Housekeeping Cleaning Dispatch', 'Patient Discharge Coordination'],
    loginPath: '/login/ward-staff',
    registerPath: '/register/ward-staff',
    identifierLabel: 'Ward Staff Email or Badge ID',
    identifierPlaceholder: 'e.g. case@demo.com or CAS-5001',
    defaultDemo: {
      email: 'case@demo.com',
      pass: 'Case@123',
      name: 'Nadia Patel',
      designation: 'Inpatient Care Coordinator (CAS-5001)',
    },
    accent: {
      bgLight: 'bg-sky-50/70',
      bgDark: 'dark:bg-sky-950/40',
      borderLight: 'border-sky-200',
      borderDark: 'dark:border-sky-800',
      textLight: 'text-sky-800',
      textDark: 'dark:text-sky-200',
      badgeBg: 'bg-sky-100 dark:bg-sky-900/60',
      badgeText: 'text-sky-800 dark:text-sky-200',
    },
  },

  // 10. OT Technician Portal
  {
    id: 'ot-technician',
    roleCode: 'nurse',
    portalType: 'staff',
    staffSubRole: 'ot_technician',
    title: 'Operation Theatre (OT) Technician',
    shortTitle: 'OT Technician',
    badge: 'Surgical & Sterile',
    category: 'Emergency & Surgical',
    description: 'Operation theatre scheduling, surgical equipment preparation, sterile supplies readiness, and post-op recovery tracking.',
    keyWorkflows: ['Surgical Room Scheduling', 'Sterilization & Tray Checklist', 'Anesthesia Readiness Validation', 'Post-Op Bed Transfer Handover'],
    loginPath: '/login/ot-technician',
    registerPath: '/register/ot-technician',
    identifierLabel: 'OT Staff Email or Badge ID',
    identifierPlaceholder: 'e.g. nurse@demo.com (OT Assigned)',
    defaultDemo: {
      email: 'nurse@demo.com',
      pass: 'Nurse@123',
      name: 'Clara Bennett (OT)',
      designation: 'Surgical OT Specialist (NUR-3001)',
    },
    accent: {
      bgLight: 'bg-orange-50/70',
      bgDark: 'dark:bg-orange-950/40',
      borderLight: 'border-orange-200',
      borderDark: 'dark:border-orange-800',
      textLight: 'text-orange-800',
      textDark: 'dark:text-orange-200',
      badgeBg: 'bg-orange-100 dark:bg-orange-900/60',
      badgeText: 'text-orange-800 dark:text-orange-200',
    },
  },

  // 11. Emergency Staff Portal
  {
    id: 'emergency',
    roleCode: 'doctor',
    portalType: 'staff',
    staffSubRole: 'emergency_staff',
    title: 'Emergency & Triage Staff Portal',
    shortTitle: 'Emergency Staff',
    badge: 'Trauma & Fast-Track',
    category: 'Emergency & Surgical',
    description: 'Trauma triage acuity classification (Red/Yellow/Green), fast-track admissions, ambulance dispatch, and critical resuscitation alerts.',
    keyWorkflows: ['Acuity Triage Classification', 'Emergency Bed Fast-Track', 'Resuscitation Crash Cart Alerts', 'Trauma Surgery Handover'],
    loginPath: '/login/emergency',
    registerPath: '/register/emergency',
    identifierLabel: 'Emergency Staff Email or ID',
    identifierPlaceholder: 'e.g. doctor@demo.com (Emergency Team)',
    defaultDemo: {
      email: 'doctor@demo.com',
      pass: 'Doctor@123',
      name: 'Dr. Elena Rostova',
      designation: 'Emergency Physician (DR-2001)',
    },
    accent: {
      bgLight: 'bg-red-50/70',
      bgDark: 'dark:bg-red-950/40',
      borderLight: 'border-red-200',
      borderDark: 'dark:border-red-800',
      textLight: 'text-red-800',
      textDark: 'dark:text-red-200',
      badgeBg: 'bg-red-100 dark:bg-red-900/60',
      badgeText: 'text-red-800 dark:text-red-200',
    },
  },

  // 12. Inventory Staff Portal
  {
    id: 'inventory',
    roleCode: 'pharmacist',
    portalType: 'staff',
    staffSubRole: 'inventory_staff',
    title: 'Biomedical & Inventory Staff Portal',
    shortTitle: 'Inventory Staff',
    badge: 'Equipment & Supplies',
    category: 'Logistics & Medical Records',
    description: 'Medical asset maintenance tracking, preventive calibration dates, vendor purchase orders, and stock reorder triggers.',
    keyWorkflows: ['Medical Device Calibration Tracking', 'Biomedical Asset Maintenance Log', 'Vendor Purchase Requisitions', 'Central Supply Stock Count'],
    loginPath: '/login/inventory',
    registerPath: '/register/inventory',
    identifierLabel: 'Inventory Staff Email or ID',
    identifierPlaceholder: 'e.g. pharmacy@demo.com or PHM-7001',
    defaultDemo: {
      email: 'pharmacy@demo.com',
      pass: 'Pharmacy@123',
      name: 'Priya Nair',
      designation: 'Central Supply Manager (PHM-7001)',
    },
    accent: {
      bgLight: 'bg-amber-50/70',
      bgDark: 'dark:bg-amber-950/40',
      borderLight: 'border-amber-200',
      borderDark: 'dark:border-amber-800',
      textLight: 'text-amber-800',
      textDark: 'dark:text-amber-200',
      badgeBg: 'bg-amber-100 dark:bg-amber-900/60',
      badgeText: 'text-amber-800 dark:text-amber-200',
    },
  },

  // 13. Medical Records Staff Portal
  {
    id: 'medical-records',
    roleCode: 'receptionist',
    portalType: 'staff',
    staffSubRole: 'medical_records',
    title: 'Medical Records (MRD) Staff Portal',
    shortTitle: 'Medical Records',
    badge: 'Archival & Compliance',
    category: 'Logistics & Medical Records',
    description: 'Electronic health record archival, medicolegal case documentation, birth/death registries, and regulatory compliance disclosures.',
    keyWorkflows: ['EHR Record Retrieval & Archival', 'Medicolegal Case Tracking', 'Consent Form Audits', 'Regulatory Data Export'],
    loginPath: '/login/medical-records',
    registerPath: '/register/medical-records',
    identifierLabel: 'MRD Staff Email or Badge',
    identifierPlaceholder: 'e.g. reception@demo.com or REC-4001',
    defaultDemo: {
      email: 'reception@demo.com',
      pass: 'Reception@123',
      name: 'Marcus Reed',
      designation: 'Medical Records Supervisor (REC-4001)',
    },
    accent: {
      bgLight: 'bg-slate-50/70',
      bgDark: 'dark:bg-slate-800/70',
      borderLight: 'border-slate-300',
      borderDark: 'dark:border-slate-700',
      textLight: 'text-slate-800',
      textDark: 'dark:text-slate-200',
      badgeBg: 'bg-slate-200 dark:bg-slate-700',
      badgeText: 'text-slate-800 dark:text-slate-200',
    },
  },

  // 14. HR Portal
  {
    id: 'hr',
    roleCode: 'hr',
    portalType: 'hr',
    title: 'Human Resources (HR) Portal',
    shortTitle: 'HR & Workforce',
    badge: 'Workforce & Payroll',
    category: 'Executive & Governance',
    description: 'Doctor and nurse credentialing, shift rosters, employee directory, leave management, candidate recruitment pipeline, and monthly payroll.',
    keyWorkflows: ['Staff Directory & Credentialing', 'Doctor Shift Rostering & On-Call', 'Leave Approvals & Attendance', 'Candidate Recruitment & Payroll'],
    loginPath: '/login/hr',
    registerPath: '/register/hr',
    identifierLabel: 'HR Work Email or Employee ID',
    identifierPlaceholder: 'e.g. hr@demo.com or HR-9001',
    defaultDemo: {
      email: 'hr@demo.com',
      pass: 'Hr@123',
      name: 'Hannah Brooks',
      designation: 'Director of Human Resources (HR-9001)',
    },
    accent: {
      bgLight: 'bg-sky-50/70',
      bgDark: 'dark:bg-sky-950/40',
      borderLight: 'border-sky-200',
      borderDark: 'dark:border-sky-800',
      textLight: 'text-sky-800',
      textDark: 'dark:text-sky-200',
      badgeBg: 'bg-sky-100 dark:bg-sky-900/60',
      badgeText: 'text-sky-800 dark:text-sky-200',
    },
  },

  // 15. Admin Portal
  {
    id: 'admin',
    roleCode: 'admin',
    portalType: 'admin',
    title: 'Hospital Administrator Portal',
    shortTitle: 'Administrator',
    badge: 'System Governance & RBAC',
    category: 'Executive & Governance',
    description: 'Executive hospital governance, multi-department oversight, staff approvals, RBAC permissions, immutable security audit logs, and system settings.',
    keyWorkflows: ['Full Hospital Executive KPI Metrics', 'Role-Based Access Control (RBAC)', 'Pending Staff Signup Verification', 'System-Wide Audit & Activity Logs'],
    loginPath: '/login/admin',
    registerPath: '/register/admin',
    identifierLabel: 'Admin Email, Username, or ID',
    identifierPlaceholder: 'e.g. admin@demo.com or ADM-0001',
    defaultDemo: {
      email: 'admin@demo.com',
      pass: 'Admin@123',
      name: 'Dr. Arthur Vance',
      designation: 'Chief Hospital Administrator (ADM-0001)',
    },
    accent: {
      bgLight: 'bg-slate-100 dark:bg-slate-800',
      bgDark: 'dark:bg-slate-800',
      borderLight: 'border-slate-300 dark:border-slate-700',
      borderDark: 'dark:border-slate-700',
      textLight: 'text-slate-900 dark:text-slate-100',
      textDark: 'dark:text-slate-100',
      badgeBg: 'bg-slate-200 dark:bg-slate-700',
      badgeText: 'text-slate-900 dark:text-slate-100',
    },
  },

  // 16. Hospital Management / Executive Director Portal
  {
    id: 'management',
    roleCode: 'department_admin',
    portalType: 'department_admin',
    title: 'Hospital Management & Director Portal',
    shortTitle: 'Director / Management',
    badge: 'Clinical Executive',
    category: 'Executive & Governance',
    description: 'Departmental leadership, operational metrics, clinical performance analytics, staff leave approvals, and executive strategic review.',
    keyWorkflows: ['Departmental Operations Oversight', 'Staff Schedule & Leave Authorizations', 'Equipment & Resource Allocation', 'Clinical Service Quality Metrics'],
    loginPath: '/login/management',
    registerPath: '/register/management',
    identifierLabel: 'Management Email or Staff Code',
    identifierPlaceholder: 'e.g. deptadmin@demo.com or DADM-0101',
    defaultDemo: {
      email: 'deptadmin@demo.com',
      pass: 'DeptAdmin@123',
      name: 'Dr. Maya Sterling',
      designation: 'Head of Department / Director (DADM-0101)',
    },
    accent: {
      bgLight: 'bg-indigo-50/70',
      bgDark: 'dark:bg-indigo-950/40',
      borderLight: 'border-indigo-200',
      borderDark: 'dark:border-indigo-800',
      textLight: 'text-indigo-800',
      textDark: 'dark:text-indigo-200',
      badgeBg: 'bg-indigo-100 dark:bg-indigo-900/60',
      badgeText: 'text-indigo-800 dark:text-indigo-200',
    },
  },
];

export function findRoleByPath(pathname: string): HospitalRoleDefinition | undefined {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return ALL_16_HOSPITAL_ROLES.find(
    (r) => r.loginPath === clean || r.registerPath === clean || `/login/${r.id}` === clean || `/register/${r.id}` === clean
  );
}

export function findRoleById(id: string): HospitalRoleDefinition | undefined {
  return ALL_16_HOSPITAL_ROLES.find((r) => r.id === id);
}
