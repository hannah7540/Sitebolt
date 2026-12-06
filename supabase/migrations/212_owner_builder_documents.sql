-- Owner-Builder: High Risk Licence + SWMS document columns; allow PDFs in private bucket.

ALTER TABLE public.ob_sign_ins
  ADD COLUMN IF NOT EXISTS high_risk_licence_photo_url text,
  ADD COLUMN IF NOT EXISTS swms_document_url text;

-- Reuse ob-white-cards as the unified private documents bucket (keeps existing White Cards).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ob-white-cards',
  'ob-white-cards',
  false,
  15728640,
  ARRAY[
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "ob_white_cards_no_anon" ON storage.objects;
CREATE POLICY "ob_white_cards_no_anon"
  ON storage.objects
  FOR ALL
  TO anon, authenticated
  USING (bucket_id = 'ob-white-cards' AND false)
  WITH CHECK (bucket_id = 'ob-white-cards' AND false);

NOTIFY pgrst, 'reload schema';
