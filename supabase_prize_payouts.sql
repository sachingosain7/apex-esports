-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: AUTOMATED PRIZE PAYOUTS (approval-gated)
-- Run this in the Supabase SQL editor.
--
-- Backs app/api/admin/distribute-prizes/route.ts. Each winning placement that an
-- admin approves writes one row here so a prize can never be paid twice and the
-- full payout trail is auditable.
--
-- Idempotency is enforced two ways:
--   1. UNIQUE (event_id, team_name, placement) — the same prize can't be inserted
--      twice (a double-click / retried request pays ₹0 and reports "already paid").
--   2. The wallet_apply() RPC is itself idempotent on (wallet_key, kind, reference),
--      and the API routes every credit with reference 'PRIZE_<eventId>_<placement>'.
--
-- Safe & idempotent: re-running this file is a no-op. No destructive changes.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.prize_payouts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  event_id     uuid NOT NULL,
  placement    int NOT NULL,
  team_name    text NOT NULL,
  player_key   text,
  amount_paise bigint NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'paid'
                 CHECK (status IN ('paid', 'failed', 'reversed')),
  reference    text,
  paid_by      text,
  CONSTRAINT prize_payouts_unique
    UNIQUE (event_id, team_name, placement)
);

CREATE INDEX IF NOT EXISTS idx_prize_payouts_event
  ON public.prize_payouts (event_id, placement);

-- Server-only: written/read exclusively through the service role (no anon/authenticated access).
ALTER TABLE public.prize_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.prize_payouts FROM anon, authenticated;
GRANT ALL ON TABLE public.prize_payouts TO service_role;

-- Done.
