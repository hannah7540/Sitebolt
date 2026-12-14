-- A worked timesheet and a leave timesheet must both be allowed
-- on the same worker and work_date (half-day sick top-up).
-- Drop a unique index/constraint that is only worker_id + work_date.

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT n.nspname AS schema_name, i.relname AS index_name, pg_get_indexdef(ix.indexrelid) AS indexdef
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_class c ON c.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'worker_timesheets'
      AND ix.indisunique
      AND NOT ix.indisprimary
  LOOP
    IF rec.indexdef ~* 'worker_id'
       AND rec.indexdef ~* 'work_date'
       AND rec.indexdef !~* 'leave_request_id'
    THEN
      EXECUTE format('DROP INDEX IF EXISTS %I.%I', rec.schema_name, rec.index_name);
    END IF;
  END LOOP;
END $$;
