-- Dockets-Only company mode: product_mode on organisations + day_dockets table.
-- Self-contained / idempotent: safe to re-run in the Supabase SQL Editor.
-- Uses organisation_id (Site-Bolt tenant key); "company" in the UI maps to organisations.

-- ---------------------------------------------------------------------------
-- Tenant helper (defined here so this migration does not depend on 179 being applied)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sitebolt_can_access_organisation(row_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN auth.uid() IS NULL THEN false
      WHEN EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND lower(coalesce(w.security_role, '')) IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'master_admin'
          )
      ) THEN true
      WHEN row_org IS NULL
        OR row_org = '00000000-0000-0000-0000-000000000001'::uuid THEN EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND (
            w.organisation_id IS NULL
            OR w.organisation_id = '00000000-0000-0000-0000-000000000001'::uuid
          )
      )
      ELSE EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND w.organisation_id = row_org
      )
    END;
$$;

REVOKE ALL ON FUNCTION public.sitebolt_can_access_organisation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sitebolt_can_access_organisation(uuid)
  TO authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- organisations: product mode + branding columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS product_mode text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS abn text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS address text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS logo_url text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS letterhead_url text;

UPDATE public.organisations
SET product_mode = 'site-bolt'
WHERE product_mode IS NULL OR btrim(product_mode) = '';

-- A Plus stays full Site-Bolt forever.
UPDATE public.organisations
SET product_mode = 'site-bolt'
WHERE id = '00000000-0000-0000-0000-000000000001'::uuid;

ALTER TABLE public.organisations
  ALTER COLUMN product_mode SET DEFAULT 'site-bolt';

DO $$
BEGIN
  -- Only enforce NOT NULL after backfill.
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'organisations'
      AND column_name = 'product_mode'
      AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE public.organisations
      ALTER COLUMN product_mode SET NOT NULL;
  END IF;
END $$;

ALTER TABLE public.organisations
  DROP CONSTRAINT IF EXISTS organisations_product_mode_check;

ALTER TABLE public.organisations
  ADD CONSTRAINT organisations_product_mode_check
  CHECK (product_mode IN ('site-bolt', 'dockets-only'));

-- ---------------------------------------------------------------------------
-- day_dockets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.day_dockets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE RESTRICT,
  docket_number text NOT NULL,
  docket_date date NOT NULL,
  work_description text NOT NULL,
  hours_worked numeric,
  plant_materials text,
  photo_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_signed boolean NOT NULL DEFAULT false,
  client_name text,
  client_signature text,
  signed_at timestamptz,
  unsigned_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Ensure columns exist if an older partial table was created.
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS organisation_id uuid;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS worker_id uuid;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS docket_number text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS docket_date date;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS work_description text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS hours_worked numeric;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS plant_materials text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS photo_urls jsonb;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS is_signed boolean;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS client_name text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS client_signature text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS signed_at timestamptz;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS unsigned_reason text;
ALTER TABLE public.day_dockets ADD COLUMN IF NOT EXISTS created_at timestamptz;

UPDATE public.day_dockets
SET photo_urls = '[]'::jsonb
WHERE photo_urls IS NULL;

UPDATE public.day_dockets
SET is_signed = false
WHERE is_signed IS NULL;

UPDATE public.day_dockets
SET created_at = now()
WHERE created_at IS NULL;

ALTER TABLE public.day_dockets
  ALTER COLUMN photo_urls SET DEFAULT '[]'::jsonb;

ALTER TABLE public.day_dockets
  ALTER COLUMN is_signed SET DEFAULT false;

ALTER TABLE public.day_dockets
  ALTER COLUMN created_at SET DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'day_dockets_unsigned_reason_check'
      AND conrelid = 'public.day_dockets'::regclass
  ) THEN
    ALTER TABLE public.day_dockets
      ADD CONSTRAINT day_dockets_unsigned_reason_check CHECK (
        (is_signed = true AND unsigned_reason IS NULL)
        OR (
          is_signed = false
          AND unsigned_reason IS NOT NULL
          AND btrim(unsigned_reason) <> ''
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'day_dockets_signed_fields_check'
      AND conrelid = 'public.day_dockets'::regclass
  ) THEN
    ALTER TABLE public.day_dockets
      ADD CONSTRAINT day_dockets_signed_fields_check CHECK (
        (is_signed = false)
        OR (
          is_signed = true
          AND client_name IS NOT NULL
          AND btrim(client_name) <> ''
          AND client_signature IS NOT NULL
          AND btrim(client_signature) <> ''
          AND signed_at IS NOT NULL
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'day_dockets_org_number_unique'
      AND conrelid = 'public.day_dockets'::regclass
  ) THEN
    ALTER TABLE public.day_dockets
      ADD CONSTRAINT day_dockets_org_number_unique UNIQUE (organisation_id, docket_number);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_day_dockets_org_date
  ON public.day_dockets (organisation_id, docket_date DESC);

CREATE INDEX IF NOT EXISTS idx_day_dockets_org_signed
  ON public.day_dockets (organisation_id, is_signed, docket_date DESC);

CREATE INDEX IF NOT EXISTS idx_day_dockets_worker
  ON public.day_dockets (organisation_id, worker_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_day_dockets_project
  ON public.day_dockets (organisation_id, project_id);

CREATE OR REPLACE FUNCTION public.next_day_docket_number(p_organisation_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  next_n integer;
BEGIN
  SELECT COALESCE(
    MAX(
      NULLIF(regexp_replace(docket_number, '\D', '', 'g'), '')::integer
    ),
    0
  ) + 1
  INTO next_n
  FROM public.day_dockets
  WHERE organisation_id = p_organisation_id;

  RETURN 'DKT-' || lpad(next_n::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_day_docket_number(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_day_docket_number(uuid)
  TO authenticated, service_role;

ALTER TABLE public.day_dockets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS day_dockets_tenant_select ON public.day_dockets;
CREATE POLICY day_dockets_tenant_select ON public.day_dockets
  FOR SELECT TO authenticated
  USING (public.sitebolt_can_access_organisation(organisation_id));

DROP POLICY IF EXISTS day_dockets_tenant_insert ON public.day_dockets;
CREATE POLICY day_dockets_tenant_insert ON public.day_dockets
  FOR INSERT TO authenticated
  WITH CHECK (
    public.sitebolt_can_access_organisation(organisation_id)
    AND (
      worker_id IN (
        SELECT w.id FROM public.workers w WHERE w.auth_user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND lower(coalesce(w.security_role, '')) IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'master_admin'
          )
      )
    )
  );

DROP POLICY IF EXISTS day_dockets_tenant_update ON public.day_dockets;
CREATE POLICY day_dockets_tenant_update ON public.day_dockets
  FOR UPDATE TO authenticated
  USING (public.sitebolt_can_access_organisation(organisation_id))
  WITH CHECK (public.sitebolt_can_access_organisation(organisation_id));

DROP POLICY IF EXISTS day_dockets_tenant_delete ON public.day_dockets;
CREATE POLICY day_dockets_tenant_delete ON public.day_dockets
  FOR DELETE TO authenticated
  USING (
    public.sitebolt_can_access_organisation(organisation_id)
    AND EXISTS (
      SELECT 1
      FROM public.workers w
      WHERE w.auth_user_id = auth.uid()
        AND lower(coalesce(w.security_role, '')) IN (
          'owner',
          'full_access',
          'super_admin',
          'admin_access',
          'master_admin'
        )
    )
  );

-- ---------------------------------------------------------------------------
-- Storage bucket for docket photos / PDFs
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'day-dockets',
  'day-dockets',
  false,
  15728640,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
