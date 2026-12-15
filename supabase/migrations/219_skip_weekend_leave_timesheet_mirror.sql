-- Do not mirror Saturday/Sunday leave rows into public.timesheets.
-- Worked Saturday/Sunday shifts are still copied.
-- Weekday is taken from the date value itself (DOW 0 = Sunday, 6 = Saturday),
-- not from a timestamptz that could shift across midnight.

CREATE OR REPLACE FUNCTION public.sitebolt_copy_row_to_timesheets(src jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  col text;
  cols text[] := ARRAY[]::text[];
  literals text[] := ARRAY[]::text[];
  value text;
  finish_value text;
  work_date_value text;
  description_value text;
  standard_value text;
  activities_value text;
  leave_request_value text;
BEGIN
  IF src IS NULL OR to_regclass('public.timesheets') IS NULL THEN
    RETURN;
  END IF;

  finish_value := NULLIF(src->>'finish_time', '');
  IF finish_value IS NULL THEN
    finish_value := NULLIF(src->>'end_time', '');
  END IF;

  work_date_value := NULLIF(src->>'work_date', '');
  IF work_date_value IS NULL THEN
    work_date_value := NULLIF(src->>'timesheet_date', '');
  END IF;
  IF work_date_value IS NULL THEN
    work_date_value := NULLIF(src->>'date', '');
  END IF;

  description_value := NULLIF(src->>'work_description', '');
  IF description_value IS NULL THEN
    description_value := NULLIF(src->>'notes', '');
  END IF;

  standard_value := NULLIF(src->>'standard_hours', '');
  IF standard_value IS NULL THEN
    standard_value := NULLIF(src->>'work_hours', '');
  END IF;
  IF standard_value IS NULL THEN
    standard_value := NULLIF(src->>'total_hours', '');
  END IF;
  IF standard_value IS NULL THEN
    standard_value := NULLIF(src->>'daily_total_hours', '');
  END IF;

  activities_value := COALESCE(src->>'activities', '');
  leave_request_value := NULLIF(src->>'leave_request_id', '');

  IF work_date_value IS NOT NULL
     AND EXTRACT(DOW FROM work_date_value::date) IN (0, 6)
     AND (
       leave_request_value IS NOT NULL
       OR COALESCE(description_value, '') ~* '(auto-generated from approved leave|auto-generated from admin calendar|auto-generated from company public holiday)'
       OR (
         activities_value ~* '(sick_leave|personal_leave|carers_leave|annual_leave|leave_without_pay|public_holiday|"rdo")'
         AND activities_value !~* '"category"[[:space:]]*:[[:space:]]*"work"'
       )
     )
  THEN
    RETURN;
  END IF;

  FOR col IN
    SELECT c.column_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'timesheets'
      AND c.column_name <> 'id'
      AND c.is_generated = 'NEVER'
      AND COALESCE(c.is_identity, 'NO') = 'NO'
    ORDER BY c.ordinal_position
  LOOP
    value := CASE col
      WHEN 'finish_time' THEN finish_value
      WHEN 'work_date' THEN work_date_value
      WHEN 'work_description' THEN description_value
      WHEN 'standard_hours' THEN standard_value
      ELSE NULLIF(src->>col, '')
    END;

    IF value IS NULL THEN
      CONTINUE;
    END IF;

    cols := cols || format('%I', col);
    literals := literals || format('%L', value);
  END LOOP;

  IF COALESCE(array_length(cols, 1), 0) = 0 THEN
    RETURN;
  END IF;

  EXECUTE format(
    'INSERT INTO public.timesheets (%s) VALUES (%s)',
    array_to_string(cols, ', '),
    array_to_string(literals, ', ')
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN;
  WHEN OTHERS THEN
    RAISE WARNING 'timesheets mirror skipped: %', SQLERRM;
END;
$fn$;
