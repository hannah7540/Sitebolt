-- Isolated NSW Owner-Builder QR site sign-in module.
-- Tables are prefixed ob_ and must never be joined to main Site-Bolt operational tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.ob_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'master')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ob_users_username_unique UNIQUE (username)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ob_users_username_ci
  ON public.ob_users (lower(username));

CREATE TABLE IF NOT EXISTS public.ob_site_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_slug text NOT NULL DEFAULT 'main-site',
  site_name text NOT NULL DEFAULT 'Owner-Builder Site',
  site_address text NOT NULL DEFAULT '',
  principal_contractor_name text NOT NULL DEFAULT '',
  emergency_contact_phone text NOT NULL DEFAULT '',
  assembly_point text NOT NULL DEFAULT '',
  site_rules_text text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ob_site_settings_slug_unique UNIQUE (site_slug)
);

CREATE TABLE IF NOT EXISTS public.ob_sign_ins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_slug text NOT NULL DEFAULT 'main-site',
  visitor_type text NOT NULL CHECK (visitor_type IN ('contractor', 'visitor', 'delivery')),
  full_name text NOT NULL,
  company_name text NOT NULL DEFAULT '',
  mobile_number text NOT NULL,
  purpose text NOT NULL DEFAULT '',
  trade_role text,
  white_card_number text,
  high_risk_licence text,
  emergency_contact_name text,
  emergency_contact_phone text,
  swms_acknowledged boolean NOT NULL DEFAULT false,
  induction_acknowledged boolean NOT NULL DEFAULT false,
  signature_data text,
  signed_in_at timestamptz NOT NULL DEFAULT now(),
  signed_out_at timestamptz,
  auto_signed_out boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_ob_sign_ins_site_slug
  ON public.ob_sign_ins (site_slug);

CREATE INDEX IF NOT EXISTS idx_ob_sign_ins_signed_in_at
  ON public.ob_sign_ins (signed_in_at DESC);

CREATE INDEX IF NOT EXISTS idx_ob_sign_ins_on_site
  ON public.ob_sign_ins (site_slug)
  WHERE signed_out_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ob_sign_ins_mobile
  ON public.ob_sign_ins (mobile_number);

ALTER TABLE public.ob_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ob_site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ob_sign_ins ENABLE ROW LEVEL SECURITY;

-- Service-role / admin client bypasses RLS. Keep policies deny-by-default for anon.
DROP POLICY IF EXISTS "ob_users_no_anon" ON public.ob_users;
CREATE POLICY "ob_users_no_anon" ON public.ob_users
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "ob_site_settings_no_anon" ON public.ob_site_settings;
CREATE POLICY "ob_site_settings_no_anon" ON public.ob_site_settings
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "ob_sign_ins_no_anon" ON public.ob_sign_ins;
CREATE POLICY "ob_sign_ins_no_anon" ON public.ob_sign_ins
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

INSERT INTO public.ob_site_settings (
  site_slug,
  site_name,
  site_address,
  principal_contractor_name,
  emergency_contact_phone,
  assembly_point,
  site_rules_text
)
VALUES (
  'main-site',
  'Owner-Builder Site',
  'Site address to be confirmed',
  'Principal Contractor',
  '0000 000 000',
  'Front gate assembly point',
  E'Site Induction Rules (NSW WHS):\n\n1. Hard hat, hi-vis, and safety boots must be worn in all work areas.\n2. Report to the site supervisor before starting any work.\n3. High-risk work requires a current SWMS and competent persons only.\n4. In an emergency, stop work and assemble at the nominated assembly point.\n5. Sign out at the gate QR when leaving site.'
)
ON CONFLICT (site_slug) DO NOTHING;

-- Seed accounts (scrypt hashes for password1). Usernames stored as provided.
INSERT INTO public.ob_users (username, password_hash, role)
VALUES
  (
    'Nik',
    'scrypt$0513d7b2a44e3b11c02b2838c3bdadcf$8d7e4920574271132c17a0efa6d50a5bddd2c101c9f2a40cda1ad9b7cf561a9177d0175bea1b6fa7cff2276d394884f71e9f8c5ea6edaaa3107fb33fb7c79149',
    'owner'
  ),
  (
    'Master',
    'scrypt$03cb9c107d3136344701202849b1c979$7d226745532ee513562ca0904f3f39736d60f445ebc9221e7bc9ec1f4b07cf168db254f2da39ac03b81ac335137751dd6c9ee95586ba3672a4378c0f216408b4',
    'master'
  )
ON CONFLICT (username) DO NOTHING;
