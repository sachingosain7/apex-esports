-- ============================================================================
-- APEX ESPORTS — EVENT & TOURNAMENT POSTER COLUMN MIGRATION
-- Run once in Supabase Dashboard -> SQL Editor -> Run
-- Note: Dual Postgres fallback also persists posters immediately even before
-- running this migration.
-- ============================================================================

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS poster_url text;
