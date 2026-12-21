-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: ADMIN AUDIT LOG (run once in Supabase -> SQL Editor)
--
-- Wallet movements are already recorded in wallet_transactions. This table
-- captures the remaining privileged admin actions that currently leave no trace:
--   * grant_lobby_access  (creates a CONFIRMED registration, bypassing payment)
--   * ban_user / unban_user
--   * process_withdrawal / process_recharge decisions
--   * credit_wallet / debit_wallet (mirror for a single tamper-evident timeline)
--
-- Safe & idempotent. If it has not been run yet, lib/auditLog.ts silently
-- no-ops, so admin flows are never blocked or broken.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  admin_email text,
  action      text NOT NULL,
  target      text,
  detail      jsonb,
  ip          text
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created
  ON public.admin_audit_log (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_action
  ON public.admin_audit_log (action, created_at DESC);

-- Server-only: written/read exclusively through the service role. No public key access.
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_audit_log FROM anon, authenticated;
GRANT ALL ON TABLE public.admin_audit_log TO service_role;

-- Done.
