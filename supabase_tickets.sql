-- ═════════════════════════════════════════════════════════════════════════════
-- Uprising Esports — Dispute / Support Ticket System (Phase 3.2)
--
-- Run this in the Supabase SQL editor.
--
-- Safe & idempotent: re-running this file never destroys data.
--
-- WHY THIS TABLE
--   Disputes today happen over WhatsApp — untracked and unscalable. This table
--   gives every dispute an accountable, evidence-backed trail:
--     player opens a ticket (category from ISSUE_TAG_META in lib/lobbyComms.ts,
--     optional screenshot) → admin reviews → status flows
--     open → reviewing → resolved/rejected, and the outcome is logged.
--
-- RLS POLICY CHOICE
--   RLS is enabled and kept TIGHT. A logged-in player may INSERT their own
--   ticket (user_id = auth.uid()) and SELECT only their own tickets. All admin
--   reads/writes and every guest (WhatsApp-only) flow go through the
--   service-role API route (app/api/tickets/route.ts), which bypasses RLS.
--   There is intentionally NO anon policy: anon clients can never read or write
--   tickets directly, and there are no UPDATE/DELETE policies for players —
--   status changes are admin-only via the service role.
-- ═════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  player_key      text,                 -- wallet key: u:<uid> | w:<10-digit> | e:<email>
  user_id         uuid,                 -- auth.users id when the player is logged in
  event_id        uuid,                 -- optional: the lobby the dispute is about
  registration_id uuid,                 -- optional: the specific registration
  category        text,                 -- one of the ISSUE_TAG_META keys
  subject         text,
  body            text,
  screenshot_url  text,                 -- proof image (data URL or hosted URL)
  status          text NOT NULL DEFAULT 'open',      -- open | reviewing | resolved | rejected
  priority        text NOT NULL DEFAULT 'normal',    -- low | normal | high
  admin_note      text,                 -- the admin's reply / outcome shown to the player
  resolved_by     text,                 -- admin email that closed the ticket
  resolved_at     timestamptz
);

-- Keep the status flow legal at the DB level (added idempotently below).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'support_tickets_status_check'
  ) THEN
    ALTER TABLE public.support_tickets
      ADD CONSTRAINT support_tickets_status_check
      CHECK (status IN ('open', 'reviewing', 'resolved', 'rejected'));
  END IF;
END $$;

-- Admin queue reads filter by status and sort by newest first.
CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
  ON public.support_tickets (status, created_at DESC);

-- Player "my tickets" reads match on player_key.
CREATE INDEX IF NOT EXISTS idx_support_tickets_player_key
  ON public.support_tickets (player_key);

-- Auto-maintain updated_at on every write so the UI can show a real "last
-- updated" time without trusting the client.
CREATE OR REPLACE FUNCTION public.set_support_tickets_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_support_tickets_updated_at ON public.support_tickets;
CREATE TRIGGER trg_support_tickets_updated_at
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_support_tickets_updated_at();

-- ── Row Level Security ───────────────────────────────────────────────────────
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;

-- Players may raise their own ticket only (user_id must be their own uid).
DROP POLICY IF EXISTS "support_tickets_insert_own" ON public.support_tickets;
CREATE POLICY "support_tickets_insert_own"
  ON public.support_tickets
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Players may read only their own tickets.
DROP POLICY IF EXISTS "support_tickets_select_own" ON public.support_tickets;
CREATE POLICY "support_tickets_select_own"
  ON public.support_tickets
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- No UPDATE/DELETE policies: status changes are admin-only through the
-- service-role API route. Guests (WhatsApp-only) are served by that same route.

-- ── Privileges ───────────────────────────────────────────────────────────────
-- Logged-in players only need to insert + read their own rows (matching the
-- policies above). Everything else — admin queues and guest flows — runs on the
-- service role, so anon gets nothing and players get no write beyond INSERT.
REVOKE ALL ON TABLE public.support_tickets FROM anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.support_tickets TO authenticated;
GRANT ALL ON TABLE public.support_tickets TO service_role;

-- Done.
