-- Add "Tech Day" to the shared timesheet work-task picklist (web + mobile).
-- timesheet_tasks.name is unconstrained text; worker_timesheets.worker_trade stores the name as text.

INSERT INTO public.timesheet_tasks (name, is_active, sort_order)
SELECT 'Tech Day', true, 100
WHERE NOT EXISTS (
  SELECT 1
  FROM public.timesheet_tasks
  WHERE lower(trim(name)) = lower('Tech Day')
);

-- Re-activate if a soft-disabled row already exists under this name.
UPDATE public.timesheet_tasks
SET is_active = true
WHERE lower(trim(name)) = lower('Tech Day')
  AND is_active IS DISTINCT FROM true;
