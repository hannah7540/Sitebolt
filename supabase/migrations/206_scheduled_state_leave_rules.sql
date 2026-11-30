-- Reusable state / all-state leave rules for auto-assigning upcoming leave
-- (e.g. public holidays) to workers added before the leave date.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.scheduled_state_leave_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid,
  leave_kind text NOT NULL,
  leave_type text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  state text NOT NULL DEFAULT 'ALL',
  notes text,
  apply_to_future_workers boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scheduled_state_leave_rules_date_range_chk
    CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS scheduled_state_leave_rules_upcoming_idx
  ON public.scheduled_state_leave_rules (end_date, state)
  WHERE apply_to_future_workers = true;

CREATE INDEX IF NOT EXISTS scheduled_state_leave_rules_org_idx
  ON public.scheduled_state_leave_rules (organisation_id);

CREATE UNIQUE INDEX IF NOT EXISTS scheduled_state_leave_rules_dedupe_uidx
  ON public.scheduled_state_leave_rules (
    organisation_id,
    leave_type,
    start_date,
    end_date,
    state
  )
  WHERE apply_to_future_workers = true
    AND organisation_id IS NOT NULL;

ALTER TABLE public.scheduled_state_leave_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read scheduled state leave rules"
  ON public.scheduled_state_leave_rules;
CREATE POLICY "Authenticated read scheduled state leave rules"
  ON public.scheduled_state_leave_rules
  FOR SELECT
  USING (public.is_authenticated_user());

DROP POLICY IF EXISTS "Managers write scheduled state leave rules"
  ON public.scheduled_state_leave_rules;
CREATE POLICY "Managers write scheduled state leave rules"
  ON public.scheduled_state_leave_rules
  FOR ALL
  USING (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
    )
  )
  WITH CHECK (true);

COMMENT ON TABLE public.scheduled_state_leave_rules IS
  'Upcoming state/all-state leave rules applied to selected workers and to new starters added on or before the leave date.';

-- Normalize NZW / New Zealand when matching company public holidays to new workers.
CREATE OR REPLACE FUNCTION public.handle_new_worker_public_holidays()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  worker_state text;
BEGIN
  IF to_regclass('public.company_calendar_days') IS NULL
     OR to_regclass('public.worker_calendar_events') IS NULL THEN
    RETURN NEW;
  END IF;

  worker_state := upper(trim(COALESCE(NEW.state, '')));
  IF worker_state IN ('NZW', 'NEW ZEALAND') THEN
    worker_state := 'NZ';
  END IF;

  INSERT INTO public.worker_calendar_events (
    worker_id,
    worker_name,
    project_id,
    project_name,
    event_type,
    start_date,
    end_date,
    is_full_day,
    notes,
    trade,
    display_code,
    bg_color,
    text_color,
    leave_status
  )
  SELECT
    NEW.id,
    NULLIF(
      trim(
        COALESCE(
          NEW.full_name,
          NEW.worker_name,
          concat_ws(' ', NEW.first_name, NEW.last_name)
        )
      ),
      ''
    ),
    NULLIF(NEW.assigned_project_id::text, ''),
    NULL,
    'Leave',
    d.date,
    d.date,
    true,
    d.title,
    NEW.trade,
    'PH',
    '#6366f1',
    '#ffffff',
    'Approved'
  FROM public.company_calendar_days d
  WHERE d.day_type = 'public_holiday'
    AND d.date >= CURRENT_DATE
    AND (
      upper(trim(COALESCE(d.state, 'ALL'))) IN ('ALL', 'NATIONAL', '')
      OR (
        NULLIF(worker_state, '') IS NOT NULL
        AND upper(trim(
          CASE
            WHEN upper(trim(COALESCE(d.state, ''))) IN ('NZW', 'NEW ZEALAND') THEN 'NZ'
            ELSE COALESCE(d.state, '')
          END
        )) = worker_state
      )
    )
    AND (
      d.applicable_roles IS NULL
      OR cardinality(d.applicable_roles) = 0
      OR (
        NULLIF(trim(COALESCE(NEW.trade, '')), '') IS NULL
        AND NULLIF(trim(COALESCE(NEW.worker_type, '')), '') IS NULL
        AND NULLIF(trim(COALESCE(NEW.employment_type, '')), '') IS NULL
      )
      OR EXISTS (
        SELECT 1
        FROM unnest(d.applicable_roles) AS role
        WHERE lower(trim(role)) IN (
          lower(trim(COALESCE(NEW.trade, ''))),
          lower(trim(COALESCE(NEW.worker_type, ''))),
          lower(trim(COALESCE(NEW.employment_type, '')))
        )
      )
    )
  ON CONFLICT (worker_id, start_date) WHERE (event_type = 'Leave' AND display_code = 'PH')
  DO NOTHING;

  RETURN NEW;
EXCEPTION
  WHEN undefined_column THEN
    RAISE WARNING 'handle_new_worker_public_holidays skipped missing column: %', SQLERRM;
    RETURN NEW;
  WHEN OTHERS THEN
    RAISE WARNING 'handle_new_worker_public_holidays failed: %', SQLERRM;
    RETURN NEW;
END;
$$;
