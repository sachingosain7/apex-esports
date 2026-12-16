-- ============================================================================
-- UPRISING ESPORTS — HIGH-CONCURRENCY (1,000+ USERS) DATABASE INDEXES
-- Run once in Supabase Dashboard -> SQL Editor -> Run
-- Safe & Idempotent (CREATE INDEX IF NOT EXISTS)
-- ============================================================================

-- 1. Events board hot path (Homepage & Admin live lobbies + 3AM scrim cleanup)
CREATE INDEX IF NOT EXISTS idx_events_active_board
  ON public.events (is_published, status, starts_at)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_scrim_3am_cleanup
  ON public.events (kind, starts_at)
  WHERE archived_at IS NULL;

-- 2. Registrations lookup hot paths (Public roster, My Tournaments, Admin slot count)
CREATE INDEX IF NOT EXISTS idx_registrations_event_status
  ON public.registrations (event_id, status);

CREATE INDEX IF NOT EXISTS idx_registrations_whatsapp
  ON public.registrations (whatsapp);

CREATE INDEX IF NOT EXISTS idx_registrations_order_id
  ON public.registrations (order_id);

-- 3. Payments & UTR verification hot paths
CREATE INDEX IF NOT EXISTS idx_payments_utr
  ON public.payments (utr);

CREATE INDEX IF NOT EXISTS idx_payments_order_id_status
  ON public.payments (order_id, status);

-- 4. Orders expiry & hold cleanup
CREATE INDEX IF NOT EXISTS idx_orders_status_expires
  ON public.orders (status, expires_at);

-- 5. Lobby Discord Chat & Voice Call Requests
CREATE INDEX IF NOT EXISTS idx_lobby_messages_event_created
  ON public.lobby_messages (event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_voice_call_requests_event_status
  ON public.voice_call_requests (event_id, status, created_at DESC);
