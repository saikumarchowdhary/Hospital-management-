-- CareLine HMS Teleconsultation Migration (Postgres + RLS + Realtime + pg_cron)
-- Apply with: supabase db push (or run in Supabase SQL Editor)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. APPOINTMENTS TABLE (Create if missing, otherwise extend safely)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_ref text UNIQUE,
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  department_id text,
  slot_start timestamptz NOT NULL,
  slot_end timestamptz NOT NULL,
  consultation_type text NOT NULL DEFAULT 'in_person',
  room_id uuid NOT NULL DEFAULT gen_random_uuid(),
  health_issue text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  consent_given boolean NOT NULL DEFAULT false,
  reschedule_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Extend existing appointments table if it already exists in the project
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS slot_start timestamptz,
  ADD COLUMN IF NOT EXISTS slot_end timestamptz,
  ADD COLUMN IF NOT EXISTS consultation_type text NOT NULL DEFAULT 'in_person',
  ADD COLUMN IF NOT EXISTS room_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS health_issue text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS duration_seconds integer,
  ADD COLUMN IF NOT EXISTS consent_given boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reschedule_reason text,
  ADD COLUMN IF NOT EXISTS attachments_json jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS record_session boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_reminder_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Ensure strict enum-style CHECK constraints
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS chk_appointments_consultation_type;
ALTER TABLE public.appointments
  ADD CONSTRAINT chk_appointments_consultation_type
  CHECK (consultation_type IN ('in_person', 'audio', 'video'));

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS chk_appointments_status;
ALTER TABLE public.appointments
  ADD CONSTRAINT chk_appointments_status
  CHECK (status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'));

-- Prevent double-booking of the same doctor at the same slot_start
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS uq_appointments_doctor_slot;
ALTER TABLE public.appointments
  ADD CONSTRAINT uq_appointments_doctor_slot UNIQUE (doctor_id, slot_start);

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_id ON public.appointments (doctor_id);
CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON public.appointments (patient_id);
CREATE INDEX IF NOT EXISTS idx_appointments_slot_start ON public.appointments (slot_start);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON public.appointments (status);

-- ============================================================================
-- 2. DOCTOR CONSULTATION SETTINGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.doctor_consultation_settings (
  doctor_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  offers_audio boolean NOT NULL DEFAULT true,
  offers_video boolean NOT NULL DEFAULT true,
  fee_audio numeric(10, 2) NOT NULL DEFAULT 40.00 CHECK (fee_audio >= 0),
  fee_video numeric(10, 2) NOT NULL DEFAULT 60.00 CHECK (fee_video >= 0),
  fee_in_person numeric(10, 2) NOT NULL DEFAULT 50.00 CHECK (fee_in_person >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. CONSULTATION NOTES (Clinical summary, diagnosis, Rx, follow-up)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.consultation_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL UNIQUE REFERENCES public.appointments(id) ON DELETE CASCADE,
  diagnosis text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  prescription text NOT NULL DEFAULT '',
  follow_up_date date,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_consultation_notes_appointment_id ON public.consultation_notes (appointment_id);

-- ============================================================================
-- 4. NOTIFICATIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, is_read, created_at DESC);

-- ============================================================================
-- 4b. REMINDERS SENT TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.reminders_sent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reminder_type text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_reminders_sent_appt_user_type UNIQUE (appointment_id, user_id, reminder_type)
);

CREATE INDEX IF NOT EXISTS idx_reminders_sent_appt ON public.reminders_sent (appointment_id, sent_at);

-- ============================================================================
-- 5. HELPER FUNCTIONS (Role Lookup + Server Clock + Status Change Notifications)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (auth.jwt() -> 'app_metadata' ->> 'role'),
    (auth.jwt() -> 'user_metadata' ->> 'role'),
    'patient'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_server_time()
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  SELECT now();
$$;

GRANT EXECUTE ON FUNCTION public.get_server_time() TO authenticated;

-- Trigger to keep updated_at fresh
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_updated_at ON public.appointments;
CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_doctor_settings_updated_at ON public.doctor_consultation_settings;
CREATE TRIGGER trg_doctor_settings_updated_at
  BEFORE UPDATE ON public.doctor_consultation_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_consultation_notes_updated_at ON public.consultation_notes;
CREATE TRIGGER trg_consultation_notes_updated_at
  BEFORE UPDATE ON public.consultation_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Trigger to notify patient whenever appointment status or slot changes
CREATE OR REPLACE FUNCTION public.notify_on_appointment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_title text;
  v_body text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.slot_start IS DISTINCT FROM OLD.slot_start AND NEW.status <> 'cancelled' THEN
      v_title := 'Appointment Rescheduled';
      v_body := format('Your %s consultation has been rescheduled to %s.', NEW.consultation_type, to_char(NEW.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC'));
      INSERT INTO public.notifications (user_id, title, body, appointment_id)
      VALUES (NEW.patient_id, v_title, v_body, NEW.id);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status = 'confirmed' THEN
        v_title := 'Appointment Confirmed';
        v_body := format('Your %s consultation scheduled for %s is confirmed.', NEW.consultation_type, to_char(NEW.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC'));
      ELSIF NEW.status = 'cancelled' THEN
        v_title := 'Appointment Cancelled';
        v_body := 'Your consultation appointment was cancelled.';
      ELSIF NEW.status = 'completed' THEN
        v_title := 'Consultation Completed';
        v_body := 'Your teleconsultation is complete. Notes and prescription are now available.';
      ELSIF NEW.status = 'no_show' THEN
        v_title := 'Appointment Marked No-Show';
        v_body := 'Your consultation was marked as no-show because nobody joined within 15 minutes of start time.';
      END IF;

      IF v_title IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, title, body, appointment_id)
        VALUES (NEW.patient_id, v_title, v_body, NEW.id);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_appointment_change ON public.appointments;
CREATE TRIGGER trg_notify_appointment_change
  AFTER UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_appointment_change();

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_consultation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminders_sent ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select_own_reminders_sent ON public.reminders_sent;
CREATE POLICY users_select_own_reminders_sent
  ON public.reminders_sent FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.current_app_role() = 'admin');

-- Appointments Policies
DROP POLICY IF EXISTS patients_select_own_appointments ON public.appointments;
CREATE POLICY patients_select_own_appointments
  ON public.appointments FOR SELECT
  TO authenticated
  USING (auth.uid() = patient_id);

DROP POLICY IF EXISTS patients_insert_own_appointments ON public.appointments;
CREATE POLICY patients_insert_own_appointments
  ON public.appointments FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = patient_id
    AND status IN ('pending', 'confirmed')
  );

DROP POLICY IF EXISTS patients_cancel_own_appointments ON public.appointments;
DROP POLICY IF EXISTS patients_update_own_appointments ON public.appointments;
CREATE POLICY patients_update_own_appointments
  ON public.appointments FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = patient_id
    AND status IN ('pending', 'confirmed')
  )
  WITH CHECK (
    auth.uid() = patient_id
    AND status IN ('pending', 'confirmed', 'cancelled')
  );

DROP POLICY IF EXISTS doctors_select_assigned_appointments ON public.appointments;
CREATE POLICY doctors_select_assigned_appointments
  ON public.appointments FOR SELECT
  TO authenticated
  USING (auth.uid() = doctor_id);

DROP POLICY IF EXISTS doctors_update_assigned_appointments ON public.appointments;
CREATE POLICY doctors_update_assigned_appointments
  ON public.appointments FOR UPDATE
  TO authenticated
  USING (auth.uid() = doctor_id)
  WITH CHECK (
    auth.uid() = doctor_id
    AND status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled')
  );

DROP POLICY IF EXISTS admin_frontdesk_manage_appointments ON public.appointments;
CREATE POLICY admin_frontdesk_manage_appointments
  ON public.appointments FOR ALL
  TO authenticated
  USING (public.current_app_role() IN ('admin', 'receptionist', 'front_desk', 'department_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'receptionist', 'front_desk', 'department_admin'));

-- Doctor Consultation Settings Policies
DROP POLICY IF EXISTS authenticated_read_doctor_consultation_settings ON public.doctor_consultation_settings;
CREATE POLICY authenticated_read_doctor_consultation_settings
  ON public.doctor_consultation_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS doctors_manage_own_consultation_settings ON public.doctor_consultation_settings;
CREATE POLICY doctors_manage_own_consultation_settings
  ON public.doctor_consultation_settings FOR ALL
  TO authenticated
  USING (auth.uid() = doctor_id OR public.current_app_role() IN ('admin', 'department_admin'))
  WITH CHECK (auth.uid() = doctor_id OR public.current_app_role() IN ('admin', 'department_admin'));

-- Consultation Notes Policies
DROP POLICY IF EXISTS assigned_doctor_select_consultation_notes ON public.consultation_notes;
CREATE POLICY assigned_doctor_select_consultation_notes
  ON public.consultation_notes FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = consultation_notes.appointment_id
        AND a.doctor_id = auth.uid()
    )
    OR public.current_app_role() = 'admin'
  );

DROP POLICY IF EXISTS assigned_doctor_insert_consultation_notes ON public.consultation_notes;
CREATE POLICY assigned_doctor_insert_consultation_notes
  ON public.consultation_notes FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = consultation_notes.appointment_id
        AND a.doctor_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS assigned_doctor_update_consultation_notes ON public.consultation_notes;
CREATE POLICY assigned_doctor_update_consultation_notes
  ON public.consultation_notes FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = consultation_notes.appointment_id
        AND a.doctor_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = consultation_notes.appointment_id
        AND a.doctor_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS patients_select_own_consultation_notes ON public.consultation_notes;
CREATE POLICY patients_select_own_consultation_notes
  ON public.consultation_notes FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = consultation_notes.appointment_id
        AND a.patient_id = auth.uid()
    )
  );

-- Notifications Policies
DROP POLICY IF EXISTS users_select_own_notifications ON public.notifications;
CREATE POLICY users_select_own_notifications
  ON public.notifications FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS users_update_own_notifications ON public.notifications;
CREATE POLICY users_update_own_notifications
  ON public.notifications FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- 7. REALTIME & NO-SHOW CLEANUP SCHEDULE
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- Database-level function for pg_cron no-show sweep (runs cleanly without HTTP overhead)
CREATE OR REPLACE FUNCTION public.mark_teleconsult_no_shows()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  WITH updated AS (
    UPDATE public.appointments
    SET status = 'no_show', updated_at = now()
    WHERE status IN ('confirmed', 'pending')
      AND started_at IS NULL
      AND slot_start <= now() - interval '15 minutes'
    RETURNING id, patient_id, doctor_id
  ),
  notify_patients AS (
    INSERT INTO public.notifications (user_id, title, body, appointment_id)
    SELECT patient_id, 'Appointment Marked No-Show', 'Nobody joined within 15 minutes of the scheduled start time.', id
    FROM updated
  )
  SELECT count(*) INTO v_count FROM updated;

  RETURN v_count;
END;
$$;

-- Optional pg_cron registration (enable pg_cron extension in Supabase Dashboard -> Database -> Extensions)
-- SELECT cron.schedule('careline-mark-no-shows', '*/5 * * * *', $$SELECT public.mark_teleconsult_no_shows();$$);
