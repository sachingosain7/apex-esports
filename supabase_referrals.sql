-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: REFERRAL + BONUS (run once in Supabase → SQL Editor)
--
-- "Refer a friend → earn ₹5 bonus → spend it as a 2.5% discount on entry fees."
--
-- Design rules (money-safety first):
--   • Bonus is a SEPARATE, NON-WITHDRAWABLE ledger. It never touches
--     user_wallets.balance_paise, so it can never be cashed out.
--   • All bonus mutations go through the atomic bonus_apply() RPC (advisory lock
--     per wallet_key, idempotent on (wallet_key, kind, reference)) — the exact
--     same safety model as the wallet_apply() RPC.
--   • The referrer is credited only when the referred player completes their
--     FIRST confirmed booking (award_referral_bonus() is idempotent).
--   • The booking discount is applied once per order (idempotent) and can never
--     push an order below zero.
--
-- Safe & idempotent: re-running is a no-op. Nothing here alters the existing
-- wallet / booking flow — it only ADDS a bonus column and new objects.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- 1. TABLES
-- ════════════════════════════════════════════════════════════════════════════

-- One shareable code per user.
CREATE TABLE IF NOT EXISTS public.referral_codes (
  user_id    uuid PRIMARY KEY,
  code       text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Who signed up using whose code (one row per referred account).
CREATE TABLE IF NOT EXISTS public.referral_signups (
  referred_user_id  uuid PRIMARY KEY,
  referrer_user_id  uuid NOT NULL,
  code              text NOT NULL,
  qualified_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_referral_signups_referrer
  ON public.referral_signups(referrer_user_id);

-- Bonus balance per wallet_key (mirrors user_wallets, but for bonus only).
CREATE TABLE IF NOT EXISTS public.user_bonus (
  wallet_key          text PRIMARY KEY,
  user_id             uuid,
  balance_paise       int NOT NULL DEFAULT 0,
  total_earned_paise  int NOT NULL DEFAULT 0,
  total_spent_paise   int NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Append-only bonus ledger.
CREATE TABLE IF NOT EXISTS public.bonus_transactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_key   text NOT NULL,
  kind         text NOT NULL,
  amount_paise int NOT NULL,
  reference    text,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bonus_tx_wallet
  ON public.bonus_transactions(wallet_key, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_bonus_tx_ref
  ON public.bonus_transactions(wallet_key, kind, reference)
  WHERE reference IS NOT NULL;

-- Track how much bonus a booking order consumed (idempotency + display).
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS bonus_applied_paise int NOT NULL DEFAULT 0;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. ROW LEVEL SECURITY
--    No policies are created on purpose: anon/authenticated can read nothing;
--    every read/write goes through the service role or the SECURITY DEFINER
--    functions below. This keeps bonus balances tamper-proof.
-- ════════════════════════════════════════════════════════════════════════════
ALTER TABLE public.referral_codes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_signups   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_bonus         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bonus_transactions ENABLE ROW LEVEL SECURITY;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. ATOMIC BONUS MUTATION  (bonus_apply)
--    Serializes per wallet via an advisory lock, applies balance + ledger in a
--    single transaction, idempotent on (wallet_key, kind, reference).
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.bonus_apply(
  p_wallet_key text,
  p_user_id    uuid DEFAULT NULL,
  p_delta_paise int DEFAULT 0,
  p_kind       text DEFAULT 'bonus',
  p_reference  text DEFAULT NULL,
  p_note       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row   user_bonus%ROWTYPE;
  v_next  int;
  v_earn  int := 0;
  v_spend int := 0;
BEGIN
  IF p_wallet_key IS NULL OR length(btrim(p_wallet_key)) = 0 THEN
    RAISE EXCEPTION 'invalid_wallet_key';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bonus:' || p_wallet_key));

  IF p_reference IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM bonus_transactions
      WHERE wallet_key = p_wallet_key AND kind = p_kind AND reference = p_reference
    ) THEN
      SELECT COALESCE(balance_paise, 0) INTO v_next FROM user_bonus WHERE wallet_key = p_wallet_key;
      RETURN jsonb_build_object('duplicate', true, 'balance_paise', COALESCE(v_next, 0));
    END IF;
  END IF;

  SELECT * INTO v_row FROM user_bonus WHERE wallet_key = p_wallet_key FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO user_bonus (wallet_key, user_id, balance_paise)
    VALUES (p_wallet_key, p_user_id, 0)
    RETURNING * INTO v_row;
  END IF;

  v_next := COALESCE(v_row.balance_paise, 0) + COALESCE(p_delta_paise, 0);
  IF v_next < 0 THEN
    RAISE EXCEPTION 'insufficient_bonus';
  END IF;

  IF COALESCE(p_delta_paise, 0) > 0 THEN v_earn  := p_delta_paise; END IF;
  IF COALESCE(p_delta_paise, 0) < 0 THEN v_spend := abs(p_delta_paise); END IF;

  UPDATE user_bonus
  SET balance_paise      = v_next,
      total_earned_paise = COALESCE(v_row.total_earned_paise, 0) + v_earn,
      total_spent_paise  = COALESCE(v_row.total_spent_paise, 0) + v_spend,
      user_id            = COALESCE(p_user_id, v_row.user_id),
      updated_at         = now()
  WHERE wallet_key = p_wallet_key;

  INSERT INTO bonus_transactions (wallet_key, kind, amount_paise, reference, note)
  VALUES (p_wallet_key, p_kind, COALESCE(p_delta_paise, 0), p_reference, p_note);

  RETURN jsonb_build_object('duplicate', false, 'balance_paise', v_next);
END;
$$;

GRANT EXECUTE ON FUNCTION public.bonus_apply(text, uuid, int, text, text, text) TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. CODE GENERATION  (get_or_create_referral_code)
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.get_or_create_referral_code(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF p_user_id IS NULL THEN RETURN NULL; END IF;

  SELECT code INTO v_code FROM referral_codes WHERE user_id = p_user_id;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  LOOP
    v_code := 'UPR' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
    BEGIN
      INSERT INTO referral_codes (user_id, code) VALUES (p_user_id, v_code);
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      -- Either a code collision (retry) or a concurrent create for this user.
      SELECT code INTO v_code FROM referral_codes WHERE user_id = p_user_id;
      IF v_code IS NOT NULL THEN RETURN v_code; END IF;
    END;
  END LOOP;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_or_create_referral_code(uuid) TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. CLAIM A REFERRAL  (claim_referral)
--    p_referred_user_id MUST be the server-verified auth user id.
--    Blocks self-referral + double-claims.
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.claim_referral(p_referred_user_id uuid, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_referrer uuid;
  v_code     text := upper(btrim(COALESCE(p_code, '')));
BEGIN
  IF p_referred_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  END IF;
  IF v_code = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_code');
  END IF;
  IF EXISTS (SELECT 1 FROM referral_signups WHERE referred_user_id = p_referred_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_claimed');
  END IF;

  SELECT user_id INTO v_referrer FROM referral_codes WHERE upper(code) = v_code;
  IF v_referrer IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_code');
  END IF;
  IF v_referrer = p_referred_user_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'self_referral');
  END IF;

  INSERT INTO referral_signups (referred_user_id, referrer_user_id, code)
  VALUES (p_referred_user_id, v_referrer, v_code)
  ON CONFLICT (referred_user_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'referrer_user_id', v_referrer);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_referral(uuid, text) TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 6. AWARD THE REFERRER  (award_referral_bonus)
--    Credits ₹5 (500 paise) the first time the referred player's booking is
--    confirmed. Idempotent via referral_signups.qualified_at + the ledger ref.
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.award_referral_bonus(p_referred_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_referrer uuid;
  v_ref      text;
  v_res      jsonb;
BEGIN
  IF p_referred_user_id IS NULL THEN
    RETURN jsonb_build_object('awarded', false);
  END IF;

  SELECT referrer_user_id INTO v_referrer
  FROM referral_signups
  WHERE referred_user_id = p_referred_user_id AND qualified_at IS NULL;

  IF v_referrer IS NULL THEN
    RETURN jsonb_build_object('awarded', false);
  END IF;

  v_ref := 'refbonus:' || p_referred_user_id::text;
  SELECT public.bonus_apply(
    'u:' || v_referrer::text,
    v_referrer,
    500,
    'referral_bonus',
    v_ref,
    'Referral bonus — your invite booked their first slot'
  ) INTO v_res;

  UPDATE referral_signups
  SET qualified_at = now()
  WHERE referred_user_id = p_referred_user_id;

  RETURN jsonb_build_object('awarded', true, 'referrer_user_id', v_referrer, 'bonus', v_res);
END;
$$;

GRANT EXECUTE ON FUNCTION public.award_referral_bonus(uuid) TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. APPLY THE BONUS DISCOUNT TO AN ORDER  (apply_referral_bonus_to_order)
--    Discount = min( floor(order_total × 2.5%), bonus_balance ), drawn from the
--    caller's own bonus. Runs once per order (idempotent). The order total can
--    never fall below zero. Called by the reserve page right after the order is
--    created, so the discounted amount is what the player pays (UPI / wallet /
--    Cashfree all read orders.total_paise).
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.apply_referral_bonus_to_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_order     orders%ROWTYPE;
  v_wallet    text;
  v_bal       int;
  v_discount  int;
  v_total     int;
  v_res       jsonb;
  v_rate_pct  numeric := 2.5;   -- change here to re-tune the discount rate
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'reason', 'not_authenticated', 'applied_paise', 0);
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'reason', 'order_not_found', 'applied_paise', 0);
  END IF;

  IF v_order.user_id IS NULL THEN
    UPDATE orders SET user_id = v_uid WHERE id = p_order_id;
    v_order.user_id := v_uid;
  END IF;
  IF v_order.user_id <> v_uid THEN
    RETURN jsonb_build_object('success', false, 'reason', 'not_owner', 'applied_paise', 0);
  END IF;

  IF COALESCE(v_order.bonus_applied_paise, 0) > 0 THEN
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true,
      'applied_paise', v_order.bonus_applied_paise,
      'total_paise', v_order.total_paise
    );
  END IF;

  v_total  := COALESCE(v_order.total_paise, 0);
  v_wallet := 'u:' || v_uid::text;

  SELECT COALESCE(balance_paise, 0) INTO v_bal FROM user_bonus WHERE wallet_key = v_wallet;
  v_bal := COALESCE(v_bal, 0);

  v_discount := LEAST(floor(v_total * v_rate_pct / 100.0)::int, v_bal);
  IF v_discount <= 0 THEN
    RETURN jsonb_build_object('success', true, 'applied_paise', 0, 'total_paise', v_total);
  END IF;

  SELECT public.bonus_apply(
    v_wallet, v_uid, -v_discount, 'booking_discount',
    'order:' || p_order_id::text, 'Referral bonus discount on slot booking'
  ) INTO v_res;

  UPDATE orders
  SET total_paise = v_total - v_discount,
      bonus_applied_paise = v_discount
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true, 'applied_paise', v_discount, 'total_paise', v_total - v_discount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_referral_bonus_to_order(uuid) TO authenticated;

-- Done.
