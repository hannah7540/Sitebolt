-- Future leave for workers who are already revoked.
-- Run the SELECT block first. Run the DELETE/UPDATE block only after the preview looks right.
-- Timesheets, calendar days, and leave on or before the cutoff stay for payroll.
-- Cutoff is the worker's revoked_at date in Australia/Sydney, or today in that timezone when revoked_at is null.
-- A span that starts on or before the cutoff and ends after it is shortened to the cutoff. It is not deleted.

-- ---------------------------------------------------------------------------
-- SELECT preview
-- ---------------------------------------------------------------------------

SELECT
  workers.id AS worker_id,
  workers.first_name,
  workers.last_name,
  workers.is_revoked,
  workers.status,
  workers.revoked_at,
  COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  ) AS cutoff_date,
  worker_timesheets.id AS timesheet_id,
  worker_timesheets.work_date,
  worker_timesheets.leave_request_id,
  worker_timesheets.notes,
  worker_timesheets.status AS timesheet_status
FROM public.worker_timesheets AS worker_timesheets
INNER JOIN public.workers AS workers
  ON workers.id = worker_timesheets.worker_id
WHERE (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND worker_timesheets.work_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND (
    worker_timesheets.leave_request_id IS NOT NULL
    OR COALESCE(worker_timesheets.notes, '') ILIKE '%auto-generated%'
    OR (
      jsonb_typeof(worker_timesheets.activities) = 'array'
      AND jsonb_array_length(worker_timesheets.activities) > 0
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(worker_timesheets.activities) AS activity
        WHERE lower(COALESCE(activity->>'category', '')) IN ('work', 'wfh', '')
      )
    )
  )
ORDER BY workers.last_name, workers.first_name, worker_timesheets.work_date;

SELECT
  workers.id AS worker_id,
  workers.first_name,
  workers.last_name,
  COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  ) AS cutoff_date,
  timesheets.id AS timesheet_id,
  timesheets.work_date,
  timesheets.work_description,
  timesheets.status
FROM public.timesheets AS timesheets
INNER JOIN public.workers AS workers
  ON workers.id = timesheets.worker_id
WHERE (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND timesheets.work_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND COALESCE(timesheets.work_description, '') ILIKE '%auto-generated%'
ORDER BY workers.last_name, workers.first_name, timesheets.work_date;

SELECT
  workers.id AS worker_id,
  workers.first_name,
  workers.last_name,
  COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  ) AS cutoff_date,
  worker_calendar_events.id AS calendar_event_id,
  worker_calendar_events.start_date,
  worker_calendar_events.end_date,
  worker_calendar_events.event_type,
  worker_calendar_events.leave_request_id,
  CASE
    WHEN worker_calendar_events.start_date > COALESCE(
      (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
      (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
    ) THEN 'delete'
    ELSE 'shorten end_date to cutoff'
  END AS action
FROM public.worker_calendar_events AS worker_calendar_events
INNER JOIN public.workers AS workers
  ON workers.id = worker_calendar_events.worker_id
WHERE (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND worker_calendar_events.end_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
ORDER BY workers.last_name, workers.first_name, worker_calendar_events.start_date;

SELECT
  workers.id AS worker_id,
  workers.first_name,
  workers.last_name,
  COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  ) AS cutoff_date,
  leave_requests.id AS leave_request_id,
  COALESCE(leave_requests.start_date, leave_requests.first_date) AS start_date,
  COALESCE(leave_requests.end_date, leave_requests.last_date) AS end_date,
  leave_requests.leave_type,
  leave_requests.status,
  CASE
    WHEN COALESCE(leave_requests.start_date, leave_requests.first_date) > COALESCE(
      (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
      (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
    ) THEN 'delete'
    ELSE 'shorten end to cutoff'
  END AS action
FROM public.leave_requests AS leave_requests
INNER JOIN public.workers AS workers
  ON workers.id = leave_requests.worker_id
WHERE (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND COALESCE(leave_requests.end_date, leave_requests.last_date) > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
ORDER BY workers.last_name, workers.first_name, start_date;

-- ---------------------------------------------------------------------------
-- DELETE / UPDATE. Do not run until the SELECT preview is correct.
-- ---------------------------------------------------------------------------

DELETE FROM public.worker_timesheets AS worker_timesheets
USING public.workers AS workers
WHERE worker_timesheets.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND worker_timesheets.work_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND (
    worker_timesheets.leave_request_id IS NOT NULL
    OR COALESCE(worker_timesheets.notes, '') ILIKE '%auto-generated%'
    OR (
      jsonb_typeof(worker_timesheets.activities) = 'array'
      AND jsonb_array_length(worker_timesheets.activities) > 0
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(worker_timesheets.activities) AS activity
        WHERE lower(COALESCE(activity->>'category', '')) IN ('work', 'wfh', '')
      )
    )
  );

DELETE FROM public.timesheets AS timesheets
USING public.workers AS workers
WHERE timesheets.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND timesheets.work_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND COALESCE(timesheets.work_description, '') ILIKE '%auto-generated%';

DELETE FROM public.worker_calendar_events AS worker_calendar_events
USING public.workers AS workers
WHERE worker_calendar_events.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND worker_calendar_events.start_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  );

UPDATE public.worker_calendar_events AS worker_calendar_events
SET end_date = COALESCE(
  (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
  (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
)
FROM public.workers AS workers
WHERE worker_calendar_events.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND worker_calendar_events.start_date <= COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND worker_calendar_events.end_date > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  );

DELETE FROM public.leave_requests AS leave_requests
USING public.workers AS workers
WHERE leave_requests.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND COALESCE(leave_requests.start_date, leave_requests.first_date) > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  );

UPDATE public.leave_requests AS leave_requests
SET
  end_date = COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  ),
  last_date = COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
FROM public.workers AS workers
WHERE leave_requests.worker_id = workers.id
  AND (
    COALESCE(workers.is_revoked, false) = true
    OR lower(COALESCE(workers.status, '')) = 'revoked'
  )
  AND COALESCE(leave_requests.start_date, leave_requests.first_date) <= COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  )
  AND COALESCE(leave_requests.end_date, leave_requests.last_date) > COALESCE(
    (workers.revoked_at AT TIME ZONE 'Australia/Sydney')::date,
    (CURRENT_TIMESTAMP AT TIME ZONE 'Australia/Sydney')::date
  );
