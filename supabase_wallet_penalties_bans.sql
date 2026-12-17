-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: App Wallet, Withdrawals, Direct Grants & Ban Controls
-- Run once in Supabase Dashboard -> SQL Editor if tables do not exist yet.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. User Wallets (indexed by canonical wallet_key: u:<uuid> | w:<10digit> | e:<email>)
CREATE TABLE IF NOT EXISTS public.user_wallets (
  wallet_key text PRIMARY KEY,
  user_id uuid,
  email text,
  whatsapp text,
  balance_paise int NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  total_recharged_paise int NOT NULL DEFAULT 0,
  total_withdrawn_paise int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_wallets_user_id ON public.user_wallets(user_id);
CREATE INDEX IF NOT EXISTS idx_user_wallets_whatsapp ON public.user_wallets(whatsapp);
CREATE INDEX IF NOT EXISTS idx_user_wallets_email ON public.user_wallets(email);

-- 2. Wallet Ledger Transactions (recharge, lobby_booking, refund_credit, withdrawal_debit, prize_credit, admin_credit)
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_key text NOT NULL,
  kind text NOT NULL,
  amount_paise int NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  reference text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet_created ON public.wallet_transactions(wallet_key, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_unique_ref ON public.wallet_transactions(wallet_key, kind, reference) WHERE reference IS NOT NULL;

-- 3. Withdrawal / Refund Requests (includes Paytm/UPI + optional QR photo)
CREATE TABLE IF NOT EXISTS public.withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_key text NOT NULL,
  user_id uuid,
  email text,
  whatsapp text,
  team_name text,
  amount_paise int NOT NULL CHECK (amount_paise > 0),
  upi_or_paytm text NOT NULL,
  qr_image_url text,
  status text NOT NULL DEFAULT 'pending',
  admin_note text,
  payout_utr text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_withdrawals_status_created ON public.withdrawal_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_withdrawals_wallet ON public.withdrawal_requests(wallet_key, created_at DESC);

-- 4. Banned Users / Teams Registry
CREATE TABLE IF NOT EXISTS public.banned_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  identifier_type text NOT NULL DEFAULT 'phone',
  reason text,
  banned_by text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_banned_users_identifier_unique ON public.banned_users(lower(identifier));

-- 5. Manual / Hybrid Wallet Top-Up Requests (UPI QR / Screenshot / UTR fallback alongside automatic PG)
CREATE TABLE IF NOT EXISTS public.wallet_recharge_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_key text NOT NULL,
  player_id text,
  user_id uuid,
  email text,
  whatsapp text,
  team_name text,
  amount_paise int NOT NULL CHECK (amount_paise > 0),
  utr text NOT NULL,
  screenshot_url text,
  status text NOT NULL DEFAULT 'pending',
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_wallet_recharges_status_created ON public.wallet_recharge_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_recharges_wallet ON public.wallet_recharge_requests(wallet_key, created_at DESC);

-- Permissions & RLS
GRANT ALL ON TABLE public.user_wallets TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.wallet_transactions TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.withdrawal_requests TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.banned_users TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.wallet_recharge_requests TO anon, authenticated, service_role;

ALTER TABLE public.user_wallets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_wallets" ON public.user_wallets;
CREATE POLICY "allow_public_wallets" ON public.user_wallets FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_wallet_tx" ON public.wallet_transactions;
CREATE POLICY "allow_public_wallet_tx" ON public.wallet_transactions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.withdrawal_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_withdrawals" ON public.withdrawal_requests;
CREATE POLICY "allow_public_withdrawals" ON public.withdrawal_requests FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.banned_users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_bans" ON public.banned_users;
CREATE POLICY "allow_public_bans" ON public.banned_users FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.wallet_recharge_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_wallet_recharges" ON public.wallet_recharge_requests;
CREATE POLICY "allow_public_wallet_recharges" ON public.wallet_recharge_requests FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
