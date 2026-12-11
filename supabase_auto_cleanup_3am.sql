-- ============================================================================
-- APEX ESPORTS — DAILY 3:00 AM IST AUTO-REMOVE COMPLETED LOBBIES ONLY
-- Run once in Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

-- 1. Add soft-archive timestamp so completed lobbies are removed from active
--    public & admin lobby lists after 3:00 AM IST WITHOUT destroying historical
--    revenue & registration records inside Payments & UTR!
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- 2. Upgrade auto_update_lobby_statuses() with 3:00 AM IST auto-cleanup
--    Strict rule: ONLY lobbies with status = 'completed' before the latest
--    3:00 AM IST boundary are automatically archived/unpublished.
--    Open, live, draft, and cancelled lobbies are NEVER touched by cleanup.
DROP FUNCTION IF EXISTS public.auto_update_lobby_statuses();
CREATE OR REPLACE FUNCTION public.auto_update_lobby_statuses()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cutoff_3am_ist timestamptz;
BEGIN
  -- Clean expired checkout holds if helper exists
  BEGIN
    PERFORM cleanup_expired_registrations();
  EXCEPTION WHEN undefined_function THEN NULL;
  END;

  -- Mark published open lobbies as live once start time arrives
  UPDATE events
  SET status = 'live'
  WHERE status = 'open'
    AND starts_at <= now()
    AND is_published = true
    AND archived_at IS NULL;

  -- Mark finished live lobbies (80+ mins after start) as completed
  UPDATE events
  SET status = 'completed'
  WHERE status = 'live'
    AND starts_at <= (now() - interval '80 minutes')
    AND archived_at IS NULL;

  -- Latest 3:00 AM IST cutoff:
  -- e.g. at 01:24 AM IST on Dec 12 -> Dec 11 03:00 AM IST
  --      at 03:01 AM IST on Dec 12 -> Dec 12 03:00 AM IST
  v_cutoff_3am_ist := (
    date_trunc('day', (now() AT TIME ZONE 'Asia/Kolkata') - interval '3 hours')
    + interval '3 hours'
  ) AT TIME ZONE 'Asia/Kolkata';

  -- Auto-remove ONLY completed lobbies from before the 3:00 AM IST cutoff
  UPDATE events
  SET
    archived_at = COALESCE(archived_at, now()),
    is_published = false
  WHERE status = 'completed'
    AND archived_at IS NULL
    AND starts_at < v_cutoff_3am_ist;
END;
$$;

GRANT EXECUTE ON FUNCTION public.auto_update_lobby_statuses() TO authenticated, anon;
