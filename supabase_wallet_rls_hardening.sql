-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: Wallet / Bans RLS HARDENING
--
-- Run once in Supabase Dashboard -> SQL Editor, AFTER supabase_wallet_penalties_bans.sql.
--
-- Why: supabase_wallet_penalties_bans.sql created these tables with policies
--      "FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)".
--      That means anyone holding the public anon key could read/modify ANY wallet balance,
--      insert ledger rows, approve withdrawals, or lift bans directly against the DB.
--
-- All legitimate access to these tables happens server-side through /api/* routes using the
-- service-role key, so we revoke anon/authenticated access entirely (deny by default).
-- The service-role key bypasses RLS, so the API routes keep working unchanged.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Remove the permissive policies
DROP POLICY IF EXISTS "allow_public_wallets" ON public.user_wallets;
DROP POLICY IF EXISTS "allow_public_wallet_tx" ON public.wallet_transactions;
DROP POLICY IF EXISTS "allow_public_withdrawals" ON public.withdrawal_requests;
DROP POLICY IF EXISTS "allow_public_bans" ON public.banned_users;
DROP POLICY IF EXISTS "allow_public_wallet_recharges" ON public.wallet_recharge_requests;

-- 2. Revoke table privileges from the public (anon) and logged-in (authenticated) roles
REVOKE ALL ON TABLE public.user_wallets FROM anon, authenticated;
REVOKE ALL ON TABLE public.wallet_transactions FROM anon, authenticated;
REVOKE ALL ON TABLE public.withdrawal_requests FROM anon, authenticated;
REVOKE ALL ON TABLE public.banned_users FROM anon, authenticated;
REVOKE ALL ON TABLE public.wallet_recharge_requests FROM anon, authenticated;

-- 3. Ensure the server-side (service-role) key retains full access
GRANT ALL ON TABLE public.user_wallets TO service_role;
GRANT ALL ON TABLE public.wallet_transactions TO service_role;
GRANT ALL ON TABLE public.withdrawal_requests TO service_role;
GRANT ALL ON TABLE public.banned_users TO service_role;
GRANT ALL ON TABLE public.wallet_recharge_requests TO service_role;

-- 4. Keep RLS enabled with no anon/authenticated policies -> deny by default
ALTER TABLE public.user_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_recharge_requests ENABLE ROW LEVEL SECURITY;

-- NOTE: if any table ALSO needs read access from the app client later, add a narrowly scoped
-- policy (e.g. USING (wallet_key = auth.uid()::text)) instead of re-granting FOR ALL.
