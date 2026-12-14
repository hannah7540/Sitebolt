-- Approve Leave inserts into public.worker_timesheets. A live trigger then
-- copies that row into public.timesheets and names columns that table does
-- not have (first "date", then "end_time").
--
-- Live public.timesheets columns (audited from the database, not guessed):
--   break_minutes, checked_at, checked_by, created_at, finish_time,
--   gps_latitude, gps_longitude, id, is_checked, overtime_1_5x_hours,
--   overtime_2_0x_hours, project_id, standard_hours, start_time, status,
--   work_date, work_description, worker_id
--
-- There is no date, end_time, total_hours, notes, or leave_request_id column.
-- This replaces every INSERT INTO public.timesheets in a trigger function
-- with a copy that reads information_schema and writes only real columns.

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

DO $$
DECLARE
  rec record;
  def text;
  patched text;
BEGIN
  FOR rec IN
    SELECT p.oid, n.nspname AS schema_name, p.proname AS func_name
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname <> 'sitebolt_copy_row_to_timesheets'
  LOOP
    BEGIN
      def := pg_get_functiondef(rec.oid);
    EXCEPTION
      WHEN OTHERS THEN
        CONTINUE;
    END;

    IF def IS NULL
       OR def !~* 'language\s+plpgsql'
       OR def !~* 'insert\s+into\s+(only\s+)?(public\.)?"?timesheets"?'
    THEN
      CONTINUE;
    END IF;

    patched := regexp_replace(
      def,
      'insert\s+into\s+(?:only\s+)?(?:public\.)?"?timesheets"?\s*\([^;]*;',
      'PERFORM public.sitebolt_copy_row_to_timesheets(to_jsonb(NEW));',
      'gi'
    );

    IF patched IS NOT DISTINCT FROM def THEN
      RAISE WARNING 'Leave approval trigger %.% still inserts into timesheets with a column list this migration could not rewrite.', rec.schema_name, rec.func_name;
      CONTINUE;
    END IF;

    BEGIN
      EXECUTE patched;
      RAISE NOTICE 'Leave approval mirror %.% now inserts only real public.timesheets columns.', rec.schema_name, rec.func_name;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE WARNING 'Could not rewrite %.%: %', rec.schema_name, rec.func_name, SQLERRM;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
