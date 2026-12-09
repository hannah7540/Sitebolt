-- Add Picnic Day as a first-class leave_requests.leave_type and
-- worker_calendar_events.leave_kind. App pay/MYOB logic treats Picnic Day
-- identically to Public Holiday; calendar UI keeps a distinct Picnic Day badge.
-- Safe / idempotent to re-run.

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

NOTIFY pgrst, 'reload schema';
