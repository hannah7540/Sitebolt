-- Fix PostgreSQL 42703: column "assigned_project" does not exist
-- (hint: workers.assigned_project_id). Live DB triggers/functions may still
-- reference the legacy bare column name. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1) Resolve a worker's leave/timesheet project from assigned_project_id
--    (+ assigned_project_ids), with Minor Works fallback.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_worker_project_for_leave(p_worker_id uuid)
RETURNS TABLE (out_project_id text, out_project_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id text;
  v_project_name text;
  v_ids text[];
  v_candidate text;
BEGIN
  IF p_worker_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    NULLIF(btrim(COALESCE(w.assigned_project_id::text, '')), ''),
    COALESCE(w.assigned_project_ids, '{}'::text[])
  INTO
    v_project_id,
    v_ids
  FROM public.workers w
  WHERE w.id = p_worker_id;

  IF v_project_id IS NULL AND v_ids IS NOT NULL THEN
    FOREACH v_candidate IN ARRAY v_ids
    LOOP
      IF NULLIF(btrim(COALESCE(v_candidate, '')), '') IS NOT NULL THEN
        v_project_id := NULLIF(btrim(v_candidate), '');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  IF v_project_id IS NOT NULL THEN
    SELECT NULLIF(btrim(COALESCE(p.project_name, '')), '')
    INTO v_project_name
    FROM public.projects p
    WHERE p.id::text = v_project_id
       OR p.slug = v_project_id
    LIMIT 1;

    out_project_id := v_project_id;
    out_project_name := v_project_name;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Minor Works fallback when the worker has no assigned_project_id
  SELECT
    p.id::text,
    COALESCE(NULLIF(btrim(COALESCE(p.project_name, '')), ''), 'Minor Works')
  INTO v_project_id, v_project_name
  FROM public.projects p
  WHERE lower(COALESCE(p.project_name, '')) = 'minor works'
     OR lower(COALESCE(p.slug, '')) = 'minor-works'
     OR (
       lower(COALESCE(p.project_name, '')) LIKE '%minor%'
       AND lower(COALESCE(p.project_name, '')) LIKE '%work%'
     )
  ORDER BY
    CASE WHEN lower(COALESCE(p.project_name, '')) = 'minor works' THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_project_id IS NOT NULL THEN
    out_project_id := v_project_id;
    out_project_name := v_project_name;
    RETURN NEXT;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.resolve_worker_project_for_leave(uuid) IS
  'Resolves leave/timesheet project from workers.assigned_project_id (never bare assigned_project), with Minor Works fallback.';

-- ---------------------------------------------------------------------------
-- 2) BEFORE INSERT/UPDATE: backfill leave_requests.project_id from worker
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fill_leave_request_project_from_worker()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  resolved record;
BEGIN
  IF NEW.worker_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NULLIF(btrim(COALESCE(NEW.project_id::text, '')), '') IS NOT NULL
     AND NULLIF(btrim(COALESCE(NEW.project_name, '')), '') IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO resolved
  FROM public.resolve_worker_project_for_leave(NEW.worker_id)
  LIMIT 1;

  IF FOUND THEN
    IF NULLIF(btrim(COALESCE(NEW.project_id::text, '')), '') IS NULL THEN
      NEW.project_id := resolved.out_project_id;
    END IF;
    IF NULLIF(btrim(COALESCE(NEW.project_name, '')), '') IS NULL THEN
      NEW.project_name := resolved.out_project_name;
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN undefined_column THEN
    RAISE WARNING 'fill_leave_request_project_from_worker skipped missing column: %', SQLERRM;
    RETURN NEW;
  WHEN OTHERS THEN
    RAISE WARNING 'fill_leave_request_project_from_worker failed: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fill_leave_request_project_from_worker ON public.leave_requests;
CREATE TRIGGER trg_fill_leave_request_project_from_worker
  BEFORE INSERT OR UPDATE OF worker_id, project_id, project_name
  ON public.leave_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.fill_leave_request_project_from_worker();

-- ---------------------------------------------------------------------------
-- 3) Patch ANY live public function still referencing bare assigned_project
--    (e.g. auto-timesheet triggers that SELECT workers.assigned_project).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  def text;
  patched text;
BEGIN
  FOR r IN
    SELECT p.oid, n.nspname, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname NOT LIKE 'pg_%'
  LOOP
    BEGIN
      def := pg_get_functiondef(r.oid);
    EXCEPTION
      WHEN OTHERS THEN
        CONTINUE;
    END;

    IF def IS NULL OR def !~* '(^|[^[:alnum:]_])assigned_project([^[:alnum:]_]|$)' THEN
      CONTINUE;
    END IF;

    patched := regexp_replace(
      def,
      '(^|[^[:alnum:]_])assigned_project([^[:alnum:]_]|$)',
      E'\\1assigned_project_id\\2',
      'gi'
    );

    IF patched IS DISTINCT FROM def THEN
      BEGIN
        EXECUTE patched;
        RAISE NOTICE 'Patched %.% to use assigned_project_id', r.nspname, r.proname;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE WARNING 'Could not patch %.%: %', r.nspname, r.proname, SQLERRM;
      END;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
