-- WA Leave Without Pay: preview then backfill stored 0-hour weekday rows to 7.6.
-- Run in the Supabase SQL Editor. Run the SELECT blocks first and review them.
-- Run the UPDATE blocks only after the preview looks right.
--
-- Hours columns Accounts > Timesheets and the payroll report read:
--   public.worker_timesheets.total_hours
--   public.worker_timesheets.work_hours
--   public.worker_timesheets.daily_total_hours
--   public.worker_timesheets.activities (jsonb hours, used when the clock span is 0)
-- The legacy mirror public.timesheets has no total_hours column.
-- Its hour column is standard_hours (migration 218).
-- Saturday and Sunday are excluded (DOW 0 = Sunday, 6 = Saturday).
-- NSW and ACT rows are not selected.

-- ---------------------------------------------------------------------------
-- 1. SELECT preview — worker_timesheets (the table Accounts reads)
-- ---------------------------------------------------------------------------
SELECT
  wt.id,
  wt.worker_id,
  w.first_name,
  w.last_name,
  w.state,
  wt.work_date,
  wt.total_hours,
  wt.work_hours,
  wt.daily_total_hours,
  wt.notes,
  lr.leave_type,
  (
    SELECT COALESCE(SUM(other.total_hours), 0)
    FROM public.worker_timesheets other
    WHERE other.worker_id = wt.worker_id
      AND other.work_date = wt.work_date
      AND other.id <> wt.id
  ) AS other_hours_same_day
FROM public.worker_timesheets wt
JOIN public.workers w ON w.id = wt.worker_id
LEFT JOIN public.leave_requests lr ON lr.id = wt.leave_request_id
WHERE UPPER(BTRIM(w.state)) IN ('WA', 'WESTERN AUSTRALIA', 'W.A.', 'W.A')
  AND EXTRACT(DOW FROM wt.work_date) NOT IN (0, 6)
  AND COALESCE(wt.total_hours, 0) = 0
  AND COALESCE(wt.work_hours, 0) = 0
  AND COALESCE(wt.daily_total_hours, 0) = 0
  AND (
    COALESCE(wt.notes, '') ILIKE '%leave without pay%'
    OR COALESCE(wt.notes, '') ILIKE '%lwop%'
    OR COALESCE(wt.activities::text, '') ILIKE '%leave_without_pay%'
    OR COALESCE(wt.activities::text, '') ILIKE '%leave without pay%'
    OR COALESCE(lr.leave_type, '') ILIKE '%without pay%'
    OR COALESCE(lr.leave_type, '') ILIKE '%lwop%'
    OR COALESCE(lr.leave_type, '') ILIKE '%unpaid%'
  )
ORDER BY wt.work_date, w.last_name, w.first_name;

-- ---------------------------------------------------------------------------
-- 2. SELECT preview — public.timesheets mirror (standard_hours)
-- ---------------------------------------------------------------------------
SELECT
  t.id,
  t.worker_id,
  w.first_name,
  w.last_name,
  w.state,
  t.work_date,
  t.standard_hours,
  t.work_description,
  t.start_time,
  t.finish_time
FROM public.timesheets t
JOIN public.workers w ON w.id = t.worker_id
WHERE UPPER(BTRIM(w.state)) IN ('WA', 'WESTERN AUSTRALIA', 'W.A.', 'W.A')
  AND EXTRACT(DOW FROM t.work_date) NOT IN (0, 6)
  AND COALESCE(t.standard_hours, 0) = 0
  AND (
    COALESCE(t.work_description, '') ILIKE '%leave without pay%'
    OR COALESCE(t.work_description, '') ILIKE '%lwop%'
    OR COALESCE(t.work_description, '') ILIKE '%unpaid%'
  )
ORDER BY t.work_date, w.last_name, w.first_name;

-- ---------------------------------------------------------------------------
-- 3. UPDATE worker_timesheets 0 -> 7.6 (past, current, and future weekdays)
-- ---------------------------------------------------------------------------
UPDATE public.worker_timesheets wt
SET
  total_hours = 7.6,
  work_hours = 7.6,
  daily_total_hours = 7.6,
  start_time = CASE
    WHEN wt.start_time IS NULL OR wt.start_time = TIME '00:00' THEN TIME '06:30'
    ELSE wt.start_time
  END,
  finish_time = CASE
    WHEN wt.finish_time IS NULL OR wt.finish_time = TIME '00:00' THEN TIME '14:06'
    ELSE wt.finish_time
  END,
  activities = CASE
    WHEN jsonb_typeof(wt.activities) = 'array' AND jsonb_array_length(wt.activities) > 0 THEN (
      SELECT jsonb_agg(
        CASE
          WHEN jsonb_typeof(elem) = 'object' THEN
            elem || jsonb_build_object(
              'hours', 7.6,
              'start_time', CASE
                WHEN COALESCE(elem->>'start_time', elem->>'startTime', '00:00') IN ('00:00', '00:00:00', '')
                  THEN '06:30'
                ELSE COALESCE(elem->>'start_time', elem->>'startTime')
              END,
              'end_time', CASE
                WHEN COALESCE(elem->>'end_time', elem->>'endTime', '00:00') IN ('00:00', '00:00:00', '')
                  THEN '14:06'
                ELSE COALESCE(elem->>'end_time', elem->>'endTime')
              END,
              'startTime', CASE
                WHEN COALESCE(elem->>'startTime', elem->>'start_time', '00:00') IN ('00:00', '00:00:00', '')
                  THEN '06:30'
                ELSE COALESCE(elem->>'startTime', elem->>'start_time')
              END,
              'endTime', CASE
                WHEN COALESCE(elem->>'endTime', elem->>'end_time', '00:00') IN ('00:00', '00:00:00', '')
                  THEN '14:06'
                ELSE COALESCE(elem->>'endTime', elem->>'end_time')
              END
            )
          ELSE elem
        END
      )
      FROM jsonb_array_elements(wt.activities) elem
    )
    ELSE wt.activities
  END
FROM public.workers w
LEFT JOIN public.leave_requests lr ON lr.id = wt.leave_request_id
WHERE wt.worker_id = w.id
  AND UPPER(BTRIM(w.state)) IN ('WA', 'WESTERN AUSTRALIA', 'W.A.', 'W.A')
  AND EXTRACT(DOW FROM wt.work_date) NOT IN (0, 6)
  AND COALESCE(wt.total_hours, 0) = 0
  AND COALESCE(wt.work_hours, 0) = 0
  AND COALESCE(wt.daily_total_hours, 0) = 0
  AND (
    COALESCE(wt.notes, '') ILIKE '%leave without pay%'
    OR COALESCE(wt.notes, '') ILIKE '%lwop%'
    OR COALESCE(wt.activities::text, '') ILIKE '%leave_without_pay%'
    OR COALESCE(wt.activities::text, '') ILIKE '%leave without pay%'
    OR COALESCE(lr.leave_type, '') ILIKE '%without pay%'
    OR COALESCE(lr.leave_type, '') ILIKE '%lwop%'
    OR COALESCE(lr.leave_type, '') ILIKE '%unpaid%'
  );

-- ---------------------------------------------------------------------------
-- 4. UPDATE public.timesheets.standard_hours 0 -> 7.6
-- ---------------------------------------------------------------------------
UPDATE public.timesheets t
SET
  standard_hours = 7.6,
  start_time = CASE
    WHEN t.start_time IS NULL OR t.start_time = TIME '00:00' THEN TIME '06:30'
    ELSE t.start_time
  END,
  finish_time = CASE
    WHEN t.finish_time IS NULL OR t.finish_time = TIME '00:00' THEN TIME '14:06'
    ELSE t.finish_time
  END
FROM public.workers w
WHERE t.worker_id = w.id
  AND UPPER(BTRIM(w.state)) IN ('WA', 'WESTERN AUSTRALIA', 'W.A.', 'W.A')
  AND EXTRACT(DOW FROM t.work_date) NOT IN (0, 6)
  AND COALESCE(t.standard_hours, 0) = 0
  AND (
    COALESCE(t.work_description, '') ILIKE '%leave without pay%'
    OR COALESCE(t.work_description, '') ILIKE '%lwop%'
    OR COALESCE(t.work_description, '') ILIKE '%unpaid%'
  );
