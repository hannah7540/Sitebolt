-- Leave approval writes worker_timesheets.work_date.
-- A legacy public.timesheets table (and any trigger that copies into it)
-- does not have a column named date. Point those writes at work_date.

DO $$
DECLARE
  rec record;
  src text;
  fixed text;
BEGIN
  IF to_regclass('public.timesheets') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'timesheets'
         AND column_name = 'work_date'
     )
     AND NOT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'timesheets'
         AND column_name = 'date'
     )
  THEN
    FOR rec IN
      SELECT p.oid, pg_get_functiondef(p.oid) AS def
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.prokind = 'f'
        AND pg_get_functiondef(p.oid) ~* 'insert\s+into\s+(public\.)?timesheets\M'
        AND pg_get_functiondef(p.oid) !~* 'insert\s+into\s+(public\.)?worker_timesheets'
    LOOP
      src := rec.def;
      fixed := regexp_replace(src, '\mdate\M', 'work_date', 'g');
      IF fixed IS DISTINCT FROM src THEN
        EXECUTE fixed;
      END IF;
    END LOOP;
  END IF;
END $$;
