-- Add "Tech Day" to the shared timesheet work-task picklist (web + mobile).
-- timesheet_tasks.task_name is unconstrained text; worker_timesheets.worker_trade stores the name as text.

INSERT INTO public.timesheet_tasks (task_name, is_active)
SELECT 'Tech Day', true
WHERE NOT EXISTS (
  SELECT 1
  FROM public.timesheet_tasks
  WHERE LOWER(task_name) = LOWER('Tech Day')
);

-- Re-activate if a soft-disabled row already exists under this name.
UPDATE public.timesheet_tasks
SET is_active = true
WHERE LOWER(task_name) = LOWER('Tech Day')
  AND is_active IS DISTINCT FROM true;
