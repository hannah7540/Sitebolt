-- Preview, then delete Saturday/Sunday leave timesheets.
-- Run the SELECT first. Run the DELETE only after the preview looks right.
--
-- public.timesheets columns (audited in migration 218, not guessed):
--   break_minutes, checked_at, checked_by, created_at, finish_time,
--   gps_latitude, gps_longitude, id, is_checked, overtime_1_5x_hours,
--   overtime_2_0x_hours, project_id, standard_hours, start_time, status,
--   work_date, work_description, worker_id
-- There is no date, notes, end_time, total_hours, or leave_request_id column.
-- Leave text is stored in work_description. DOW 0 = Sunday, 6 = Saturday
-- on the date itself, so the weekday cannot shift with timezone.
-- Worked Saturday/Sunday rows are not matched.

-- 1. Preview weekend leave rows on public.timesheets
SELECT
  id,
  worker_id,
  work_date,
  to_char(work_date, 'Dy') AS weekday,
  start_time,
  finish_time,
  standard_hours,
  status,
  work_description
FROM public.timesheets
WHERE work_date IS NOT NULL
  AND EXTRACT(DOW FROM work_date::date) IN (0, 6)
  AND (
    COALESCE(work_description, '') ~* '(auto-generated from approved leave|auto-generated from admin calendar|auto-generated from company public holiday)'
    OR COALESCE(work_description, '') ~* '^(annual leave|sick leave|personal leave|carers leave|public holiday|picnic day|leave without pay|lwop|rdo)\M'
  );

-- 2. Delete those weekend leave rows only
DELETE FROM public.timesheets
WHERE work_date IS NOT NULL
  AND EXTRACT(DOW FROM work_date::date) IN (0, 6)
  AND (
    COALESCE(work_description, '') ~* '(auto-generated from approved leave|auto-generated from admin calendar|auto-generated from company public holiday)'
    OR COALESCE(work_description, '') ~* '^(annual leave|sick leave|personal leave|carers leave|public holiday|picnic day|leave without pay|lwop|rdo)\M'
  );

-- The app reads public.worker_timesheets. The same weekend leave rows
-- live there (leave_request_id / notes / leave-only activities). Worked
-- weekend shifts have a work activity and are kept.

-- 3. Preview weekend leave rows on public.worker_timesheets
SELECT
  id,
  worker_id,
  work_date,
  to_char(work_date::date, 'Dy') AS weekday,
  leave_request_id,
  status,
  total_hours,
  notes
FROM public.worker_timesheets
WHERE work_date IS NOT NULL
  AND EXTRACT(DOW FROM work_date::date) IN (0, 6)
  AND (
    leave_request_id IS NOT NULL
    OR COALESCE(notes, '') ~* '(auto-generated from approved leave|auto-generated from admin calendar|auto-generated from company public holiday)'
    OR (
      COALESCE(activities::text, '') ~* '(sick_leave|personal_leave|carers_leave|annual_leave|leave_without_pay|public_holiday|"rdo")'
      AND COALESCE(activities::text, '') !~* '"category"[[:space:]]*:[[:space:]]*"work"'
    )
  );

-- 4. Delete those weekend leave rows only
DELETE FROM public.worker_timesheets
WHERE work_date IS NOT NULL
  AND EXTRACT(DOW FROM work_date::date) IN (0, 6)
  AND (
    leave_request_id IS NOT NULL
    OR COALESCE(notes, '') ~* '(auto-generated from approved leave|auto-generated from admin calendar|auto-generated from company public holiday)'
    OR (
      COALESCE(activities::text, '') ~* '(sick_leave|personal_leave|carers_leave|annual_leave|leave_without_pay|public_holiday|"rdo")'
      AND COALESCE(activities::text, '') !~* '"category"[[:space:]]*:[[:space:]]*"work"'
    )
  );
