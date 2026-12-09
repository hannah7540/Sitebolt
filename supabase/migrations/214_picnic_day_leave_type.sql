-- Add Picnic Day to leave_requests.leave_type CHECK (live allow-list).
-- App pay/MYOB treats Picnic Day as Public Holiday; calendar badges use
-- display_code / event_type and do not require worker_calendar_events.leave_kind.
-- Live DBs may never have applied migration 052, so leave_kind may be absent —
-- never reference leave_kind unless information_schema confirms the column.
-- Safe / idempotent to re-run.

DO $$
BEGIN
  IF to_regclass('public.leave_requests') IS NULL THEN
    RAISE NOTICE '214_picnic_day: leave_requests missing — skipped leave_type check';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'leave_requests'
      AND column_name = 'leave_type'
  ) THEN
    ALTER TABLE public.leave_requests
      DROP CONSTRAINT IF EXISTS leave_request_leave_type_check;

    ALTER TABLE public.leave_requests
      DROP CONSTRAINT IF EXISTS leave_requests_leave_type_check;

    ALTER TABLE public.leave_requests
      ADD CONSTRAINT leave_requests_leave_type_check
      CHECK (
        leave_type IS NULL OR leave_type IN (
          'Sick',
          'Sick Leave',
          'Personal Leave',
          'Carers Leave',
          'Annual Leave',
          'Leave',
          'Leave without pay',
          'RDO',
          'Flexi RDO',
          'Public Holiday',
          'Picnic Day'
        )
      );

    COMMENT ON CONSTRAINT leave_requests_leave_type_check ON public.leave_requests IS
      'Allowed leave_requests.leave_type values including Picnic Day (Public Holiday equivalent for pay/MYOB).';
  ELSE
    RAISE NOTICE '214_picnic_day: leave_requests.leave_type missing — skipped leave_type check';
  END IF;
END $$;

-- Optional: only when worker_calendar_events.leave_kind already exists (migration 052+).
-- Never CREATE / COMMENT / CHECK leave_kind on DBs that only have event_type.
DO $$
BEGIN
  IF to_regclass('public.worker_calendar_events') IS NULL THEN
    RAISE NOTICE '214_picnic_day: worker_calendar_events missing — skipped leave_kind check';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'worker_calendar_events'
      AND column_name = 'leave_kind'
  ) THEN
    ALTER TABLE public.worker_calendar_events
      DROP CONSTRAINT IF EXISTS worker_calendar_events_leave_kind_check;

    ALTER TABLE public.worker_calendar_events
      ADD CONSTRAINT worker_calendar_events_leave_kind_check
      CHECK (
        leave_kind IS NULL OR leave_kind IN (
          'sick',
          'personal',
          'carers',
          'holiday_pending',
          'holiday_approved',
          'public_holiday',
          'picnic_day',
          'rdo',
          'flexi_rdo',
          'leave_without_pay',
          'other'
        )
      );

    COMMENT ON COLUMN public.worker_calendar_events.leave_kind IS
      'sick | personal | carers | holiday_pending | holiday_approved | public_holiday | picnic_day | rdo | flexi_rdo | leave_without_pay | other';
  ELSE
    RAISE NOTICE
      '214_picnic_day: worker_calendar_events.leave_kind absent — skipped (use event_type / display_code)';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
