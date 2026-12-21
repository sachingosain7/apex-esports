-- ============================================================================
-- UPRISING ESPORTS — DAILY 3:00 AM IST AUTO-REMOVE DAILY SCRIM LOBBIES ONLY
-- (NEVER removes Tournaments or Leagues — ONLY kind = 'scrim' lobbies!)
-- Run once in Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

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
  -- e.g. at Dec 17 01:30 AM IST -> Dec 16 03:00 AM IST (11-1 AM scrim stays live)
  --      at Dec 17 03:00 AM IST -> Dec 17 03:00 AM IST (ALL Dec 16 scrims removed!)
  v_cutoff_3am_ist := (
    date_trunc('day', (now() AT TIME ZONE 'Asia/Kolkata') - interval '3 hours')
    + interval '3 hours'
  ) AT TIME ZONE 'Asia/Kolkata';

  -- Auto-remove ALL daily scrim lobbies (open, live, completed, cancelled) from before 3:00 AM IST.
  -- Multi-day tournaments & leagues (kind IN ('tournament', 'league')) are NEVER touched!
  -- Safety guard: created_at < v_cutoff_3am_ist prevents archiving a lobby created today.
  UPDATE events
  SET
    archived_at = COALESCE(archived_at, now()),
    is_published = false
  WHERE COALESCE(kind, 'scrim') = 'scrim'
    AND archived_at IS NULL
    AND starts_at < v_cutoff_3am_ist
    AND created_at < v_cutoff_3am_ist;
END;
$$;

GRANT EXECUTE ON FUNCTION public.auto_update_lobby_statuses() TO authenticated, anon;
