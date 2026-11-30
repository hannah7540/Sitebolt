-- Apprentice year (1–4) on workers. Nullable when not an apprentice.
ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS is_apprentice boolean NOT NULL DEFAULT false;

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS apprentice_year integer;

COMMENT ON COLUMN public.workers.is_apprentice IS
  'When true, worker is an apprentice (pay rules, directory badge, onboarding).';

COMMENT ON COLUMN public.workers.apprentice_year IS
  'Apprentice year 1–4 when is_apprentice is true; NULL when not an apprentice.';

-- Clear invalid years before (re)applying the check constraint.
UPDATE public.workers
SET apprentice_year = NULL
WHERE apprentice_year IS NOT NULL
  AND apprentice_year NOT IN (1, 2, 3, 4);

UPDATE public.workers
SET apprentice_year = NULL
WHERE is_apprentice = false
  AND apprentice_year IS NOT NULL;

ALTER TABLE public.workers
  DROP CONSTRAINT IF EXISTS workers_apprentice_year_check;

ALTER TABLE public.workers
  ADD CONSTRAINT workers_apprentice_year_check
  CHECK (
    apprentice_year IS NULL
    OR apprentice_year IN (1, 2, 3, 4)
  );
