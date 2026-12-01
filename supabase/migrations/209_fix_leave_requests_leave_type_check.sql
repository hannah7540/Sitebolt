-- Ensure leave_requests_leave_type_check accepts every Add Other Leave /
-- direct-calendar leave_type literal used by the app (including Public Holiday).
-- Production has been observed still running the older 053 allow-list that
-- omits 'Public Holiday', which causes 23514 on bulk Add Other Leave.
-- Safe to re-run.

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
      'Public Holiday'
    )
  );

COMMENT ON CONSTRAINT leave_requests_leave_type_check ON public.leave_requests IS
  'Allowed leave_requests.leave_type values for Add Other Leave / direct calendar / worker submit.';

NOTIFY pgrst, 'reload schema';
