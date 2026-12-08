-- Dockets-Only company mode: product_mode on organisations + day_dockets table.
-- Existing companies default to site-bolt and keep current behaviour.
-- Uses organisation_id (Site-Bolt tenant key); "company" in the UI maps to organisations.

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS product_mode text;

UPDATE public.organisations
SET product_mode = 'site-bolt'
WHERE product_mode IS NULL OR btrim(product_mode) = '';

ALTER TABLE public.organisations
  ALTER COLUMN product_mode SET DEFAULT 'site-bolt';

ALTER TABLE public.organisations
  ALTER COLUMN product_mode SET NOT NULL;

ALTER TABLE public.organisations
  DROP CONSTRAINT IF EXISTS organisations_product_mode_check;

ALTER TABLE public.organisations
  ADD CONSTRAINT organisations_product_mode_check
  CHECK (product_mode IN ('site-bolt', 'dockets-only'));

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS abn text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS address text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS logo_url text;

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS letterhead_url text;

-- A Plus stays full Site-Bolt forever.
UPDATE public.organisations
SET product_mode = 'site-bolt'
WHERE id = '00000000-0000-0000-0000-000000000001'::uuid;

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
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT day_dockets_unsigned_reason_check CHECK (
    (is_signed = true AND unsigned_reason IS NULL)
    OR (is_signed = false AND unsigned_reason IS NOT NULL AND btrim(unsigned_reason) <> '')
  ),
  CONSTRAINT day_dockets_signed_fields_check CHECK (
    (is_signed = false)
    OR (
      is_signed = true
      AND client_name IS NOT NULL
      AND btrim(client_name) <> ''
      AND client_signature IS NOT NULL
      AND btrim(client_signature) <> ''
      AND signed_at IS NOT NULL
    )
  ),
  CONSTRAINT day_dockets_org_number_unique UNIQUE (organisation_id, docket_number)
);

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
GRANT EXECUTE ON FUNCTION public.next_day_docket_number(uuid) TO authenticated, service_role;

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
