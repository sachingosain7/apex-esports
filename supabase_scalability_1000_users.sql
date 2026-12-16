-- ============================================================================
-- UPRISING ESPORTS — HIGH-CONCURRENCY (1,000+ USERS) DATABASE INDEXES
-- Safe, Order-Independent & Idempotent: skips gracefully if an optional table
-- has not been created yet, and never errors out.
-- Run in Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

DO $$
BEGIN
  -- 1. Events board hot paths (Homepage, Admin, 3:00 AM daily scrim cleanup)
  IF to_regclass('public.events') IS NOT NULL THEN
    ALTER TABLE public.events
      ADD COLUMN IF NOT EXISTS archived_at timestamptz;

    CREATE INDEX IF NOT EXISTS idx_events_active_board
      ON public.events (is_published, status, starts_at)
      WHERE archived_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_events_scrim_3am_cleanup
      ON public.events (kind, starts_at)
      WHERE archived_at IS NULL;
  END IF;

  -- 2. Registrations lookup hot paths (Public roster, My Tournaments, Admin slot count)
  IF to_regclass('public.registrations') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_registrations_event_status
      ON public.registrations (event_id, status);

    CREATE INDEX IF NOT EXISTS idx_registrations_whatsapp
      ON public.registrations (whatsapp);

    CREATE INDEX IF NOT EXISTS idx_registrations_order_id
      ON public.registrations (order_id);
  END IF;

  -- 3. Payments & UTR verification hot paths
  IF to_regclass('public.payments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_payments_utr
      ON public.payments (utr);

    CREATE INDEX IF NOT EXISTS idx_payments_order_id_status
      ON public.payments (order_id, status);
  END IF;

  -- 4. Orders expiry & hold cleanup
  IF to_regclass('public.orders') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_orders_status_expires
      ON public.orders (status, expires_at);
  END IF;

  -- 5. Lobby Discord Chat & Voice Call Requests (from supabase_lobby_comms.sql)
  IF to_regclass('public.lobby_messages') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_lobby_messages_event_created
      ON public.lobby_messages (event_id, created_at ASC);
  END IF;

  IF to_regclass('public.lobby_voice_requests') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_lobby_voice_requests_event
      ON public.lobby_voice_requests (event_id, status, created_at DESC);
  END IF;
END $$;
