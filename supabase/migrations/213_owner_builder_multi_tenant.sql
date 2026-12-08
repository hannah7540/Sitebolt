-- Multi-tenant Owner-Builder isolation: each owner user is locked to one site_slug.

ALTER TABLE public.ob_users
  ADD COLUMN IF NOT EXISTS site_slug text;

-- Nik (owner) keeps existing main-site data/QR intact. Master stays unscoped (NULL).
UPDATE public.ob_users
SET site_slug = 'main-site', updated_at = now()
WHERE lower(username) = 'nik'
  AND role = 'owner'
  AND (site_slug IS NULL OR btrim(site_slug) = '');

UPDATE public.ob_users
SET site_slug = NULL, updated_at = now()
WHERE role = 'master';

-- Owners must have a site; masters must not.
ALTER TABLE public.ob_users
  DROP CONSTRAINT IF EXISTS ob_users_site_slug_role_check;

ALTER TABLE public.ob_users
  ADD CONSTRAINT ob_users_site_slug_role_check
  CHECK (
    (role = 'owner' AND site_slug IS NOT NULL AND btrim(site_slug) <> '')
    OR (role = 'master' AND site_slug IS NULL)
  );

CREATE INDEX IF NOT EXISTS idx_ob_users_site_slug
  ON public.ob_users (site_slug)
  WHERE site_slug IS NOT NULL;

-- Already unique in 210; re-assert for safety.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ob_site_settings_slug_unique'
      AND conrelid = 'public.ob_site_settings'::regclass
  ) THEN
    ALTER TABLE public.ob_site_settings
      ADD CONSTRAINT ob_site_settings_slug_unique UNIQUE (site_slug);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ob_sign_ins_site_signed_in
  ON public.ob_sign_ins (site_slug, signed_in_at DESC);

NOTIFY pgrst, 'reload schema';
