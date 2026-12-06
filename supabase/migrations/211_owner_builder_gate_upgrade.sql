-- Owner-Builder gate upgrade: white card photo + sign-in/out signatures + private storage.

ALTER TABLE public.ob_sign_ins
  ADD COLUMN IF NOT EXISTS white_card_photo_url text,
  ADD COLUMN IF NOT EXISTS sign_in_signature text,
  ADD COLUMN IF NOT EXISTS sign_out_signature text;

-- Private bucket: only service-role (server API routes) can read/write.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ob-white-cards',
  'ob-white-cards',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Deny direct client access; Next.js API routes use the service role.
DROP POLICY IF EXISTS "ob_white_cards_no_anon" ON storage.objects;
CREATE POLICY "ob_white_cards_no_anon"
  ON storage.objects
  FOR ALL
  TO anon, authenticated
  USING (bucket_id = 'ob-white-cards' AND false)
  WITH CHECK (bucket_id = 'ob-white-cards' AND false);

NOTIFY pgrst, 'reload schema';
