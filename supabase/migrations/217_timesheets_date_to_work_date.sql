-- Full Worker Calendar "Approve Leave" still raises:
--   column "date" of relation "timesheets" does not exist
--
-- The timesheet day column in this schema is work_date
-- (public.worker_timesheets.work_date). Application code inserts that column
-- only. public.timesheets is a legacy relation and has no column named date.
--
-- Migration 215 did not fix this when:
--   * public.timesheets had no work_date yet (the rewrite was skipped), or
--   * the function used UPDATE / a quoted "date" identifier, or
--   * a global replacement of every date token (including the date type)
--     made CREATE OR REPLACE fail and roll the migration back.
--
-- This migration adds work_date when the legacy table exists, then
-- CREATE OR REPLACE each function (and rule) that still writes timesheets.date.

CREATE OR REPLACE FUNCTION public.sitebolt_rewrite_timesheets_date_column(src text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  patched text := src;
  previous text;
  guard int := 0;
BEGIN
  IF src IS NULL OR btrim(src) = '' THEN
    RETURN src;
  END IF;

  -- timesheets.date / public.timesheets."date" — not worker_timesheets.date
  patched := regexp_replace(
    patched,
    '([^[:alnum:]_])((?:public\.)?"?timesheets"?)\."?date"?([^[:alnum:]_]|$)',
    E'\\1\\2.work_date\\3',
    'gi'
  );

  -- INSERT INTO [public.]timesheets (date, ...) and later columns named date.
  LOOP
    previous := patched;
    patched := regexp_replace(
      patched,
      '(insert\s+into\s+(?:only\s+)?(?:public\.)?"?timesheets"?\s*\(\s*)"?date"?([^[:alnum:]_])',
      E'\\1work_date\\2',
      'i'
    );
    patched := regexp_replace(
      patched,
      '(insert\s+into\s+(?:only\s+)?(?:public\.)?"?timesheets"?\s*\([^)]*?)([^[:alnum:]_:])"?date"?([^[:alnum:]_])',
      E'\\1\\2work_date\\3',
      'i'
    );
    guard := guard + 1;
    EXIT WHEN patched IS NOT DISTINCT FROM previous OR guard > 30;
  END LOOP;

  -- UPDATE [public.]timesheets SET date = ... (first assignment and later ones).
  guard := 0;
  LOOP
    previous := patched;
    patched := regexp_replace(
      patched,
      '(update\s+(?:only\s+)?(?:public\.)?"?timesheets"?\s+set\s+)"?date"?(\s*=)',
      E'\\1work_date\\2',
      'i'
    );
    patched := regexp_replace(
      patched,
      '(update\s+(?:only\s+)?(?:public\.)?"?timesheets"?\s+set\s+[^;]*?)([^[:alnum:]_:])"?date"?(\s*=)',
      E'\\1\\2work_date\\3',
      'i'
    );
    guard := guard + 1;
    EXIT WHEN patched IS NOT DISTINCT FROM previous OR guard > 30;
  END LOOP;

  RETURN patched;
END;
$$;

DO $$
DECLARE
  relkind text;
  rec record;
  def text;
  patched text;
  trigger_tables text[];
BEGIN
  SELECT c.relkind::text
  INTO relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'timesheets';

  IF relkind IN ('r', 'p')
     AND NOT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'timesheets'
         AND column_name = 'work_date'
     )
  THEN
    EXECUTE 'ALTER TABLE public.timesheets ADD COLUMN work_date date';
    EXECUTE $comment$
      COMMENT ON COLUMN public.timesheets.work_date IS
        'Timesheet day. Replaces writes that targeted a non-existent column named date.'
    $comment$;
  END IF;

  FOR rec IN
    SELECT p.oid, n.nspname AS schema_name, p.proname AS func_name
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND p.prokind IN ('f', 'p')
      AND p.proname <> 'sitebolt_rewrite_timesheets_date_column'
  LOOP
    BEGIN
      def := pg_get_functiondef(rec.oid);
    EXCEPTION
      WHEN OTHERS THEN
        CONTINUE;
    END;

    IF def IS NULL
       OR def !~* '(insert\s+into|update)\s+(only\s+)?(public\.)?"?timesheets"?'
    THEN
      CONTINUE;
    END IF;

    patched := public.sitebolt_rewrite_timesheets_date_column(def);

    SELECT COALESCE(array_agg(DISTINCT c.relname), ARRAY[]::text[])
    INTO trigger_tables
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE t.tgfoid = rec.oid
      AND NOT t.tgisinternal;

    IF trigger_tables && ARRAY['leave_requests']::text[]
       AND NOT (trigger_tables && ARRAY['worker_timesheets']::text[])
    THEN
      patched := regexp_replace(
        patched,
        '(\m(?:NEW|OLD))\."?date"?\M',
        E'COALESCE(\\1.start_date, \\1.first_date)',
        'gi'
      );
    ELSIF trigger_tables && ARRAY['worker_calendar_events']::text[]
          AND NOT (trigger_tables && ARRAY['worker_timesheets']::text[])
    THEN
      patched := regexp_replace(
        patched,
        '(\m(?:NEW|OLD))\."?date"?\M',
        E'\\1.start_date',
        'gi'
      );
    ELSE
      patched := regexp_replace(
        patched,
        '(\m(?:NEW|OLD))\."?date"?\M',
        E'\\1.work_date',
        'gi'
      );
    END IF;

    IF patched IS NOT DISTINCT FROM def THEN
      CONTINUE;
    END IF;

    BEGIN
      EXECUTE patched;
      RAISE NOTICE 'Replaced timesheets.date with work_date in %.%', rec.schema_name, rec.func_name;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE WARNING 'Could not replace timesheets.date in %.%: %', rec.schema_name, rec.func_name, SQLERRM;
    END;
  END LOOP;

  FOR rec IN
    SELECT r.oid, r.rulename, c.relname AS table_name, n.nspname AS schema_name
    FROM pg_rewrite r
    JOIN pg_class c ON c.oid = r.ev_class
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND r.rulename <> '_RETURN'
  LOOP
    BEGIN
      def := pg_get_ruledef(rec.oid, true);
    EXCEPTION
      WHEN OTHERS THEN
        CONTINUE;
    END;

    IF def IS NULL
       OR def !~* '(insert\s+into|update)\s+(only\s+)?(public\.)?"?timesheets"?'
    THEN
      CONTINUE;
    END IF;

    patched := public.sitebolt_rewrite_timesheets_date_column(def);
    patched := regexp_replace(
      patched,
      '(\m(?:NEW|OLD))\."?date"?\M',
      E'\\1.work_date',
      'gi'
    );

    IF patched IS NOT DISTINCT FROM def THEN
      CONTINUE;
    END IF;

    BEGIN
      EXECUTE format('DROP RULE IF EXISTS %I ON %I.%I', rec.rulename, rec.schema_name, rec.table_name);
      EXECUTE patched;
      RAISE NOTICE 'Replaced timesheets.date with work_date in rule % on %.%', rec.rulename, rec.schema_name, rec.table_name;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE WARNING 'Could not replace timesheets.date in rule % on %.%: %', rec.rulename, rec.schema_name, rec.table_name, SQLERRM;
    END;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.sitebolt_rewrite_timesheets_date_column(text);

NOTIFY pgrst, 'reload schema';
