-- =============================================================================
-- Migration: Add CHECK constraints to public.incidents
-- Run manually in Supabase SQL Editor AFTER inspecting existing rows.
-- Does NOT modify or delete existing incident records.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Step 1 (Read-Only Pre-Flight Check):
-- Run this SELECT first to verify no existing rows violate the constraints.
-- If any rows are returned, review them before validating the constraints.
-- ---------------------------------------------------------------------------
/*
SELECT id, type, status, char_length(description) AS desc_len, created_at
FROM public.incidents
WHERE type IS NULL
   OR type NOT IN ('flooded_road', 'damaged_bridge', 'person_needing_help')
   OR status IS NULL
   OR status NOT IN ('reported', 'confirmed', 'resolved', 'rejected')
   OR (description IS NOT NULL AND char_length(description) > 500);
*/

-- ---------------------------------------------------------------------------
-- Step 2: Add CHECK constraints as NOT VALID (enforced on all new writes
-- immediately without altering existing rows), then validate existing rows.
-- ---------------------------------------------------------------------------
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_incidents_type'
      AND conrelid = 'public.incidents'::regclass
  ) THEN
    ALTER TABLE public.incidents
      ADD CONSTRAINT chk_incidents_type
      CHECK (
        type IS NOT NULL
        AND type IN ('flooded_road', 'damaged_bridge', 'person_needing_help')
      )
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_incidents_status'
      AND conrelid = 'public.incidents'::regclass
  ) THEN
    ALTER TABLE public.incidents
      ADD CONSTRAINT chk_incidents_status
      CHECK (
        status IS NOT NULL
        AND status IN ('reported', 'confirmed', 'resolved', 'rejected')
      )
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_incidents_description_length'
      AND conrelid = 'public.incidents'::regclass
  ) THEN
    ALTER TABLE public.incidents
      ADD CONSTRAINT chk_incidents_description_length
      CHECK (description IS NULL OR char_length(description) <= 500)
      NOT VALID;
  END IF;
END $$;

ALTER TABLE public.incidents VALIDATE CONSTRAINT chk_incidents_type;
ALTER TABLE public.incidents VALIDATE CONSTRAINT chk_incidents_status;
ALTER TABLE public.incidents VALIDATE CONSTRAINT chk_incidents_description_length;

COMMIT;
