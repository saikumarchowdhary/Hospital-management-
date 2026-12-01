-- CareLine HMS HR Module Migration (Postgres + RLS + Triggers + Storage)
-- Apply with: supabase db push (or run in Supabase SQL Editor)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. PROFILES TABLE (Ensure 'hr' role, pending/active status & role escalation guard)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  user_code text UNIQUE,
  full_name text NOT NULL DEFAULT '',
  email text UNIQUE,
  phone text,
  role text NOT NULL DEFAULT 'patient',
  status text NOT NULL DEFAULT 'active',
  employee_id text,
  department_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS user_code text,
  ADD COLUMN IF NOT EXISTS full_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'patient',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS employee_id text,
  ADD COLUMN IF NOT EXISTS department_id uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS chk_profiles_role;
ALTER TABLE public.profiles
  ADD CONSTRAINT chk_profiles_role
  CHECK (role IN (
    'patient', 'candidate', 'doctor', 'nurse', 'receptionist', 'case_manager',
    'lab_staff', 'pharmacist', 'radiologist', 'accountant', 'hr', 'publisher',
    'approver', 'department_admin', 'admin', 'external_coordinator',
    'housekeeping', 'housekeeping_supervisor', 'bloodbank_staff', 'pending_staff'
  ));

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS chk_profiles_status;
ALTER TABLE public.profiles
  ADD CONSTRAINT chk_profiles_status
  CHECK (status IN ('active', 'pending', 'rejected', 'suspended'));

CREATE INDEX IF NOT EXISTS idx_profiles_role_status ON public.profiles (role, status);
CREATE INDEX IF NOT EXISTS idx_profiles_department_id ON public.profiles (department_id);

-- Prevent users from setting or changing their own role or approval status from the browser
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(auth.role(), '');
  v_app_role text := COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '');
BEGIN
  IF v_jwt_role = 'service_role' OR v_app_role = 'admin' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role IS DISTINCT FROM 'patient' THEN
      RAISE EXCEPTION 'Insufficient privilege: role must be assigned by the server.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM 'active' THEN
      NEW.status := 'active';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Insufficient privilege: users cannot modify their own role.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Insufficient privilege: users cannot modify their own approval status.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_escalation
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_role_escalation();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Helper: verify caller is active HR or Admin
CREATE OR REPLACE FUNCTION public.is_hr_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.current_app_role() IN ('hr', 'admin')
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('hr', 'admin')
        AND p.status = 'active'
    );
$$;

-- ============================================================================
-- 2. DEPARTMENTS & HR PROFILES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  category text NOT NULL DEFAULT 'clinical',
  head_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.departments (code, name, category, description)
VALUES
  ('ADMIN', 'Administration', 'administrative', 'Hospital Administration & Governance'),
  ('HR', 'Human Resources', 'administrative', 'Workforce Management, Payroll & Recruitment'),
  ('CARD', 'Cardiology', 'clinical', 'Cardiac & Vascular Care'),
  ('NEUR', 'Neurology', 'clinical', 'Neurosciences & Stroke Center'),
  ('OPS', 'Operations', 'administrative', 'Hospital Operations & Logistics')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hr_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_id_ref text,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. EMPLOYEES, ATTENDANCE, LEAVES, SHIFTS, PAYROLL, DOCUMENTS, RECRUITMENT
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  employee_code text NOT NULL UNIQUE,
  full_name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text,
  role text NOT NULL DEFAULT 'nurse',
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  designation text NOT NULL DEFAULT 'Hospital Staff',
  employment_type text NOT NULL DEFAULT 'Full-Time',
  qualification text,
  license_number text,
  emergency_contact text,
  joining_date date NOT NULL DEFAULT CURRENT_DATE,
  employment_status text NOT NULL DEFAULT 'Active' CHECK (employment_status IN ('Active', 'On Leave', 'Suspended', 'Deactivated')),
  base_salary numeric(12, 2) NOT NULL DEFAULT 5000.00 CHECK (base_salary >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employees_role_dept ON public.employees (role, department_id, employment_status);

CREATE TABLE IF NOT EXISTS public.attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  attendance_date date NOT NULL,
  status text NOT NULL DEFAULT 'Present' CHECK (status IN ('Present', 'Absent', 'Half Day', 'On Leave', 'Late')),
  check_in text,
  check_out text,
  correction_reason text,
  corrected_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_attendance_emp_date UNIQUE (employee_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance (attendance_date DESC);

CREATE TABLE IF NOT EXISTS public.leave_types (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  annual_allowance integer NOT NULL DEFAULT 12 CHECK (annual_allowance >= 0),
  description text
);

INSERT INTO public.leave_types (name, annual_allowance, description)
VALUES
  ('Casual', 12, 'Short-notice personal or casual leave'),
  ('Sick', 10, 'Medical or recovery leave'),
  ('Annual', 18, 'Planned annual vacation leave')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  leave_type text NOT NULL REFERENCES public.leave_types(name) ON DELETE CASCADE,
  year integer NOT NULL,
  allocated_days numeric(6, 2) NOT NULL DEFAULT 12,
  used_days numeric(6, 2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_leave_balances_emp_type_year UNIQUE (employee_id, leave_type, year)
);

CREATE TABLE IF NOT EXISTS public.leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  leave_type text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_emp_dates ON public.leave_requests (employee_id, status, start_date, end_date);

CREATE TABLE IF NOT EXISTS public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  shift_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  shift_name text NOT NULL DEFAULT 'Day Shift',
  notes text,
  status text NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled', 'Completed', 'Swapped', 'Cancelled')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_shifts_emp_date ON public.shifts (employee_id, shift_date);

-- Prevent overlapping shifts for the same employee on the same date
CREATE OR REPLACE FUNCTION public.prevent_overlapping_shifts()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status <> 'Cancelled' AND EXISTS (
    SELECT 1 FROM public.shifts s
    WHERE s.employee_id = NEW.employee_id
      AND s.shift_date = NEW.shift_date
      AND s.status <> 'Cancelled'
      AND s.id IS DISTINCT FROM NEW.id
      AND s.start_time < NEW.end_time
      AND s.end_time > NEW.start_time
  ) THEN
    RAISE EXCEPTION 'Shift overlaps with an existing scheduled shift for this employee.'
      USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_overlapping_shifts ON public.shifts;
CREATE TRIGGER trg_prevent_overlapping_shifts
  BEFORE INSERT OR UPDATE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_overlapping_shifts();

CREATE TABLE IF NOT EXISTS public.payroll_structures (
  employee_id uuid PRIMARY KEY REFERENCES public.employees(id) ON DELETE CASCADE,
  basic_salary numeric(12, 2) NOT NULL DEFAULT 5000.00 CHECK (basic_salary >= 0),
  hra_allowance numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (hra_allowance >= 0),
  medical_allowance numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (medical_allowance >= 0),
  transport_allowance numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (transport_allowance >= 0),
  tax_rate numeric(5, 2) NOT NULL DEFAULT 10.00 CHECK (tax_rate >= 0 AND tax_rate <= 60),
  other_deductions numeric(12, 2) NOT NULL DEFAULT 0.00 CHECK (other_deductions >= 0),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  pay_period text NOT NULL,
  payslip_ref text NOT NULL UNIQUE,
  basic_salary numeric(12, 2) NOT NULL DEFAULT 0.00,
  allowances numeric(12, 2) NOT NULL DEFAULT 0.00,
  tax_amount numeric(12, 2) NOT NULL DEFAULT 0.00,
  other_deductions numeric(12, 2) NOT NULL DEFAULT 0.00,
  gross_salary numeric(12, 2) NOT NULL DEFAULT 0.00,
  net_salary numeric(12, 2) NOT NULL DEFAULT 0.00,
  status text NOT NULL DEFAULT 'Processed' CHECK (status IN ('Processed', 'Paid')),
  processed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_payslips_emp_period UNIQUE (employee_id, pay_period)
);

CREATE TABLE IF NOT EXISTS public.employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  title text NOT NULL,
  doc_type text NOT NULL DEFAULT 'Contract',
  storage_bucket text NOT NULL DEFAULT 'employee-documents',
  storage_path text NOT NULL,
  mime_type text,
  size_bytes bigint,
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_openings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_code text NOT NULL UNIQUE,
  title text NOT NULL,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  employment_type text NOT NULL DEFAULT 'Full-Time',
  positions integer NOT NULL DEFAULT 1,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Pending Approval', 'Approved', 'Published', 'Closed', 'Rejected')),
  closing_date date,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.applicants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_ref text NOT NULL UNIQUE,
  job_opening_id uuid NOT NULL REFERENCES public.job_openings(id) ON DELETE CASCADE,
  candidate_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone text,
  cover_note text,
  resume_path text,
  status text NOT NULL DEFAULT 'Submitted',
  rejection_reason text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL DEFAULT 'HR Notice',
  priority text NOT NULL DEFAULT 'Normal',
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  audience text NOT NULL DEFAULT 'staff',
  status text NOT NULL DEFAULT 'Published' CHECK (status IN ('Draft', 'Pending Approval', 'Approved', 'Published', 'Archived', 'Rejected')),
  published_at timestamptz DEFAULT now(),
  expiry_date date NOT NULL DEFAULT (CURRENT_DATE + interval '30 days')::date,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hr_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_audit_logs_created ON public.hr_audit_logs (created_at DESC);

-- ============================================================================
-- 4. DOCTOR LEAVE <-> APPOINTMENT AVAILABILITY GUARD & AUDIT TRIGGERS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reject_booking_on_doctor_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appt_date date;
BEGIN
  IF NEW.status IN ('cancelled', 'no_show') THEN
    RETURN NEW;
  END IF;
  v_appt_date := (NEW.slot_start AT TIME ZONE 'UTC')::date;
  IF EXISTS (
    SELECT 1
    FROM public.leave_requests lr
    JOIN public.employees e ON e.id = lr.employee_id
    WHERE e.user_id = NEW.doctor_id
      AND lr.status = 'Approved'
      AND v_appt_date BETWEEN lr.start_date AND lr.end_date
  ) THEN
    RAISE EXCEPTION 'Doctor is on approved HR leave on % and cannot accept bookings.', v_appt_date
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_booking_on_doctor_leave ON public.appointments;
CREATE TRIGGER trg_reject_booking_on_doctor_leave
  BEFORE INSERT OR UPDATE OF slot_start, doctor_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.reject_booking_on_doctor_leave();

CREATE OR REPLACE FUNCTION public.log_hr_audit_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_id text;
BEGIN
  v_entity_id := COALESCE(
    CASE WHEN TG_OP = 'DELETE' THEN OLD.id::text ELSE NEW.id::text END,
    ''
  );
  INSERT INTO public.hr_audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    public.current_app_role(),
    format('hr.%s_%s', TG_TABLE_NAME, lower(TG_OP)),
    TG_TABLE_NAME,
    v_entity_id,
    CASE
      WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD)
      WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('before', to_jsonb(OLD), 'after', to_jsonb(NEW))
      ELSE to_jsonb(NEW)
    END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_employees ON public.employees;
CREATE TRIGGER trg_audit_employees AFTER INSERT OR UPDATE OR DELETE ON public.employees FOR EACH ROW EXECUTE FUNCTION public.log_hr_audit_event();
DROP TRIGGER IF EXISTS trg_audit_attendance ON public.attendance;
CREATE TRIGGER trg_audit_attendance AFTER INSERT OR UPDATE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.log_hr_audit_event();
DROP TRIGGER IF EXISTS trg_audit_leave_requests ON public.leave_requests;
CREATE TRIGGER trg_audit_leave_requests AFTER INSERT OR UPDATE ON public.leave_requests FOR EACH ROW EXECUTE FUNCTION public.log_hr_audit_event();
DROP TRIGGER IF EXISTS trg_audit_shifts ON public.shifts;
CREATE TRIGGER trg_audit_shifts AFTER INSERT OR UPDATE OR DELETE ON public.shifts FOR EACH ROW EXECUTE FUNCTION public.log_hr_audit_event();
DROP TRIGGER IF EXISTS trg_audit_payslips ON public.payslips;
CREATE TRIGGER trg_audit_payslips AFTER INSERT OR UPDATE ON public.payslips FOR EACH ROW EXECUTE FUNCTION public.log_hr_audit_event();

-- ============================================================================
-- 5. STRICT ROW LEVEL SECURITY (HR ISOLATED FROM CLINICAL & BILLING DATA)
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles: users read/edit non-privileged own profile; HR/Admin read staff profiles; Admin updates status/role
DROP POLICY IF EXISTS profiles_select_self_or_hr_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_hr_admin
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    auth.uid() = id
    OR public.current_app_role() = 'admin'
    OR (public.is_hr_or_admin() AND role <> 'patient')
  );

DROP POLICY IF EXISTS profiles_update_self_or_admin ON public.profiles;
CREATE POLICY profiles_update_self_or_admin
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id OR public.current_app_role() = 'admin')
  WITH CHECK (auth.uid() = id OR public.current_app_role() = 'admin');

-- HR Profiles
DROP POLICY IF EXISTS hr_profiles_hr_admin_select ON public.hr_profiles;
CREATE POLICY hr_profiles_hr_admin_select
  ON public.hr_profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_hr_or_admin());

DROP POLICY IF EXISTS hr_profiles_admin_manage ON public.hr_profiles;
CREATE POLICY hr_profiles_admin_manage
  ON public.hr_profiles FOR ALL
  TO authenticated
  USING (public.current_app_role() = 'admin')
  WITH CHECK (public.current_app_role() = 'admin');

-- Departments: all authenticated users can view; HR/Admin manage
DROP POLICY IF EXISTS departments_read_all ON public.departments;
CREATE POLICY departments_read_all
  ON public.departments FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS departments_hr_admin_manage ON public.departments;
CREATE POLICY departments_hr_admin_manage
  ON public.departments FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

-- Employees: HR/Admin full access; staff see only own record
DROP POLICY IF EXISTS employees_select_hr_admin_or_self ON public.employees;
CREATE POLICY employees_select_hr_admin_or_self
  ON public.employees FOR SELECT
  TO authenticated
  USING (public.is_hr_or_admin() OR user_id = auth.uid());

DROP POLICY IF EXISTS employees_manage_hr_admin ON public.employees;
CREATE POLICY employees_manage_hr_admin
  ON public.employees FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

-- Attendance: HR/Admin full access; employee can view/mark own attendance
DROP POLICY IF EXISTS attendance_hr_admin_all ON public.attendance;
CREATE POLICY attendance_hr_admin_all
  ON public.attendance FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS attendance_self_select_insert ON public.attendance;
CREATE POLICY attendance_self_select_insert
  ON public.attendance FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = attendance.employee_id AND e.user_id = auth.uid()));

-- Leave types, balances & requests
DROP POLICY IF EXISTS leave_types_read_all ON public.leave_types;
CREATE POLICY leave_types_read_all
  ON public.leave_types FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS leave_balances_hr_or_self ON public.leave_balances;
CREATE POLICY leave_balances_hr_or_self
  ON public.leave_balances FOR SELECT
  TO authenticated
  USING (public.is_hr_or_admin() OR EXISTS (SELECT 1 FROM public.employees e WHERE e.id = leave_balances.employee_id AND e.user_id = auth.uid()));

DROP POLICY IF EXISTS leave_balances_hr_manage ON public.leave_balances;
CREATE POLICY leave_balances_hr_manage
  ON public.leave_balances FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS leave_requests_hr_admin_manage ON public.leave_requests;
CREATE POLICY leave_requests_hr_admin_manage
  ON public.leave_requests FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS leave_requests_self_read_create ON public.leave_requests;
CREATE POLICY leave_requests_self_read_create
  ON public.leave_requests FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = leave_requests.employee_id AND e.user_id = auth.uid()));

DROP POLICY IF EXISTS leave_requests_self_insert ON public.leave_requests;
CREATE POLICY leave_requests_self_insert
  ON public.leave_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    status = 'Pending'
    AND EXISTS (SELECT 1 FROM public.employees e WHERE e.id = leave_requests.employee_id AND e.user_id = auth.uid())
  );

-- Shifts
DROP POLICY IF EXISTS shifts_hr_admin_manage ON public.shifts;
CREATE POLICY shifts_hr_admin_manage
  ON public.shifts FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS shifts_self_select ON public.shifts;
CREATE POLICY shifts_self_select
  ON public.shifts FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = shifts.employee_id AND e.user_id = auth.uid()));

-- Payroll structures & payslips (strictly HR/Admin + employee's own payslips)
DROP POLICY IF EXISTS payroll_structures_hr_admin ON public.payroll_structures;
CREATE POLICY payroll_structures_hr_admin
  ON public.payroll_structures FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS payslips_hr_admin_manage ON public.payslips;
CREATE POLICY payslips_hr_admin_manage
  ON public.payslips FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS payslips_self_select ON public.payslips;
CREATE POLICY payslips_self_select
  ON public.payslips FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = payslips.employee_id AND e.user_id = auth.uid()));

-- Employee documents metadata
DROP POLICY IF EXISTS employee_documents_hr_admin ON public.employee_documents;
CREATE POLICY employee_documents_hr_admin
  ON public.employee_documents FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS employee_documents_self_select ON public.employee_documents;
CREATE POLICY employee_documents_self_select
  ON public.employee_documents FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_documents.employee_id AND e.user_id = auth.uid()));

-- Recruitment: Job openings & applicants
DROP POLICY IF EXISTS job_openings_read_published ON public.job_openings;
CREATE POLICY job_openings_read_published
  ON public.job_openings FOR SELECT
  TO authenticated
  USING (status = 'Published' OR public.is_hr_or_admin() OR public.current_app_role() = 'approver');

DROP POLICY IF EXISTS job_openings_hr_admin_manage ON public.job_openings;
CREATE POLICY job_openings_hr_admin_manage
  ON public.job_openings FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS applicants_hr_admin_manage ON public.applicants;
CREATE POLICY applicants_hr_admin_manage
  ON public.applicants FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS applicants_candidate_own ON public.applicants;
CREATE POLICY applicants_candidate_own
  ON public.applicants FOR SELECT
  TO authenticated
  USING (candidate_user_id = auth.uid());

-- Announcements
DROP POLICY IF EXISTS announcements_hr_admin_manage ON public.announcements;
CREATE POLICY announcements_hr_admin_manage
  ON public.announcements FOR ALL
  TO authenticated
  USING (public.is_hr_or_admin())
  WITH CHECK (public.is_hr_or_admin());

DROP POLICY IF EXISTS announcements_staff_read ON public.announcements;
CREATE POLICY announcements_staff_read
  ON public.announcements FOR SELECT
  TO authenticated
  USING (status = 'Published' AND expiry_date >= CURRENT_DATE);

-- HR Audit Logs: read-only for HR & Admin
DROP POLICY IF EXISTS hr_audit_logs_read_hr_admin ON public.hr_audit_logs;
CREATE POLICY hr_audit_logs_read_hr_admin
  ON public.hr_audit_logs FOR SELECT
  TO authenticated
  USING (public.is_hr_or_admin());

-- ============================================================================
-- 6. PRIVATE STORAGE BUCKET FOR EMPLOYEE DOCUMENTS
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'employee-documents',
  'employee-documents',
  false,
  5242880,
  ARRAY[
    'application/pdf',
    'image/png',
    'image/jpeg',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS hr_admin_storage_select_employee_docs ON storage.objects;
CREATE POLICY hr_admin_storage_select_employee_docs
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'employee-documents' AND public.is_hr_or_admin());

DROP POLICY IF EXISTS hr_admin_storage_insert_employee_docs ON storage.objects;
CREATE POLICY hr_admin_storage_insert_employee_docs
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'employee-documents' AND public.is_hr_or_admin());

DROP POLICY IF EXISTS hr_admin_storage_delete_employee_docs ON storage.objects;
CREATE POLICY hr_admin_storage_delete_employee_docs
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'employee-documents' AND public.is_hr_or_admin());
