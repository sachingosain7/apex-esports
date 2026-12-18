-- ─────────────────────────────────────────────────────────────────────────────
-- Uprising Esports: PRODUCTION HARDENING (run once in Supabase → SQL Editor)
--
-- Fixes three production risks found in the deep audit:
--   1. Wallet balance race condition  -> atomic wallet_apply() RPC
--   2. Lobby oversell under load      -> max_slots enforced inside booking RPCs
--   3. Privilege escalation via RLS   -> admin_roles can no longer be written by the public key
--
-- Safe & idempotent: nothing here breaks the existing app. The client keeps working
-- because the wallet API routes call wallet_apply() and fall back gracefully, and the
-- booking RPCs keep the exact same signature / return shape.
-- ─────────────────────────────────────────────────────────────────────────────


-- ════════════════════════════════════════════════════════════════════════════
-- 1. ATOMIC WALLET MUTATION
--    Replaces the read-modify-write in lib/cashfreeServer.ts (mutateUserWallet),
--    which could lose credits/debits when two requests touch one wallet at once.
--    Serializes per-wallet via an advisory lock, then applies balance + ledger in
--    a single transaction. Idempotent on (wallet_key, kind, reference).
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.wallet_apply(
  p_wallet_key text,
  p_user_id    uuid DEFAULT NULL,
  p_email      text DEFAULT NULL,
  p_whatsapp   text DEFAULT NULL,
  p_delta_paise int DEFAULT 0,
  p_kind       text DEFAULT 'admin_credit',
  p_reference  text DEFAULT NULL,
  p_note       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet   user_wallets%ROWTYPE;
  v_next     int;
  v_recharge int := 0;
  v_withdraw int := 0;
BEGIN
  IF p_wallet_key IS NULL OR length(btrim(p_wallet_key)) = 0 THEN
    RAISE EXCEPTION 'invalid_wallet_key';
  END IF;

  -- Serialize all mutations for this wallet (works even before the row exists).
  PERFORM pg_advisory_xact_lock(hashtext(p_wallet_key));

  -- Idempotency: same reference + kind already applied -> return current balance.
  IF p_reference IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM wallet_transactions
      WHERE wallet_key = p_wallet_key AND kind = p_kind AND reference = p_reference
    ) THEN
      SELECT COALESCE(balance_paise, 0) INTO v_next FROM user_wallets WHERE wallet_key = p_wallet_key;
      RETURN jsonb_build_object('duplicate', true, 'balance_paise', COALESCE(v_next, 0));
    END IF;
  END IF;

  SELECT * INTO v_wallet FROM user_wallets WHERE wallet_key = p_wallet_key FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO user_wallets (
      wallet_key, user_id, email, whatsapp,
      balance_paise, total_recharged_paise, total_withdrawn_paise, created_at, updated_at
    ) VALUES (
      p_wallet_key, p_user_id,
      NULLIF(btrim(COALESCE(p_email, '')), ''),
      NULLIF(btrim(COALESCE(p_whatsapp, '')), ''),
      0, 0, 0, now(), now()
    )
    RETURNING * INTO v_wallet;
  END IF;

  v_next := COALESCE(v_wallet.balance_paise, 0) + COALESCE(p_delta_paise, 0);
  IF v_next < 0 THEN
    RAISE EXCEPTION 'insufficient_balance';
  END IF;

  IF p_kind IN ('recharge', 'admin_credit') AND COALESCE(p_delta_paise, 0) > 0 THEN
    v_recharge := COALESCE(p_delta_paise, 0);
  END IF;
  IF p_kind = 'withdrawal_debit' AND COALESCE(p_delta_paise, 0) < 0 THEN
    v_withdraw := abs(COALESCE(p_delta_paise, 0));
  END IF;

  UPDATE user_wallets
  SET balance_paise          = v_next,
      total_recharged_paise  = COALESCE(v_wallet.total_recharged_paise, 0) + v_recharge,
      total_withdrawn_paise  = COALESCE(v_wallet.total_withdrawn_paise, 0) + v_withdraw,
      user_id                = COALESCE(p_user_id, v_wallet.user_id),
      email                  = COALESCE(NULLIF(btrim(COALESCE(p_email, '')), ''), v_wallet.email),
      whatsapp               = COALESCE(NULLIF(btrim(COALESCE(p_whatsapp, '')), ''), v_wallet.whatsapp),
      updated_at             = now()
  WHERE wallet_key = p_wallet_key;

  INSERT INTO wallet_transactions (wallet_key, kind, amount_paise, status, reference, note)
  VALUES (p_wallet_key, p_kind, COALESCE(p_delta_paise, 0), 'completed', p_reference, p_note);

  RETURN jsonb_build_object('duplicate', false, 'balance_paise', v_next);
END;
$$;

GRANT EXECUTE ON FUNCTION public.wallet_apply(text, uuid, text, text, int, text, text, text) TO service_role;


-- ════════════════════════════════════════════════════════════════════════════
-- 2. OVERSELL GUARD — submit_tournament_registration
--    Same signature + return shape; only adds: reject a NEW registration when the
--    lobby already has max_slots active slots. Existing rows are never blocked.
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION submit_tournament_registration(
  p_order_id       uuid,
  p_event_id       uuid,
  p_team_name      text,
  p_whatsapp       text,
  p_utr            text,
  p_amount_paise   int     DEFAULT 3000,
  p_screenshot_url text    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_phone text := right(regexp_replace(COALESCE(p_whatsapp, ''), '[^0-9]', '', 'g'), 10);
  v_clean_utr text := trim(COALESCE(p_utr, ''));
  v_target_order_id uuid := COALESCE(p_order_id, gen_random_uuid());
  v_existing_team text;
  v_caller_id uuid := auth.uid();
  v_max_slots int;
  v_active int;
BEGIN
  -- 0. Anti-duplicate UTR validation
  IF length(v_clean_utr) = 12 THEN
    IF EXISTS (
      SELECT 1 FROM payments
      WHERE utr = v_clean_utr
        AND order_id IS NOT NULL
        AND order_id != v_target_order_id
        AND status::text != 'rejected'
    ) THEN
      SELECT r.team_name INTO v_existing_team
      FROM payments p
      JOIN registrations r ON r.order_id = p.order_id
      WHERE p.utr = v_clean_utr
      LIMIT 1;

      RAISE EXCEPTION 'duplicate_utr: This UTR (%) has already been used for another booking%s. Every tournament slot requires a separate payment. Please make a fresh payment for additional slots.',
        v_clean_utr,
        CASE WHEN v_existing_team IS NOT NULL THEN ' (Team: ' || v_existing_team || ')' ELSE '' END;
    END IF;
  END IF;

  -- 0b. Capacity (oversell) guard — only for a brand-new registration.
  IF NOT EXISTS (
    SELECT 1 FROM registrations WHERE order_id = v_target_order_id AND event_id = p_event_id
  ) THEN
    SELECT max_slots INTO v_max_slots FROM events WHERE id = p_event_id;
    IF v_max_slots IS NOT NULL AND v_max_slots > 0 THEN
      SELECT COUNT(*) INTO v_active
      FROM registrations
      WHERE event_id = p_event_id
        AND status::text NOT IN ('cancelled', 'rejected')
        AND order_id IS DISTINCT FROM v_target_order_id;
      IF v_active >= v_max_slots THEN
        RAISE EXCEPTION 'event_full: This lobby is already full (% / % slots). Please pick another lobby.', v_active, v_max_slots;
      END IF;
    END IF;
  END IF;

  -- 1. Ensure order exists
  IF EXISTS (SELECT 1 FROM orders WHERE id = v_target_order_id) THEN
    UPDATE orders
    SET whatsapp = v_clean_phone,
        total_paise = p_amount_paise,
        status = 'pending',
        user_id = COALESCE(v_caller_id, orders.user_id)
    WHERE id = v_target_order_id;
  ELSE
    INSERT INTO orders (id, whatsapp, total_paise, status, expires_at, user_id)
    VALUES (v_target_order_id, v_clean_phone, p_amount_paise, 'pending', now() + interval '1 day', v_caller_id);
  END IF;

  -- 2. Insert or update registration
  IF EXISTS (SELECT 1 FROM registrations WHERE order_id = v_target_order_id AND event_id = p_event_id) THEN
    UPDATE registrations
    SET whatsapp = v_clean_phone,
        team_name = p_team_name,
        amount_paise = p_amount_paise,
        status = 'pending_payment',
        user_id = COALESCE(v_caller_id, registrations.user_id)
    WHERE order_id = v_target_order_id AND event_id = p_event_id;
  ELSE
    INSERT INTO registrations (order_id, event_id, whatsapp, team_name, status, amount_paise, user_id)
    VALUES (v_target_order_id, p_event_id, v_clean_phone, p_team_name, 'pending_payment', p_amount_paise, v_caller_id);
  END IF;

  -- 3. Insert or update payment (strictly unique to this order)
  IF length(v_clean_utr) > 0 THEN
    IF EXISTS (SELECT 1 FROM payments WHERE utr = v_clean_utr) THEN
      UPDATE payments
      SET amount_paise = p_amount_paise,
          status = 'pending_verification',
          screenshot_url = COALESCE(p_screenshot_url, payments.screenshot_url)
      WHERE utr = v_clean_utr AND order_id = v_target_order_id;
    ELSE
      INSERT INTO payments (order_id, utr, amount_paise, status, screenshot_url)
      VALUES (v_target_order_id, v_clean_utr, p_amount_paise, 'pending_verification', p_screenshot_url);
    END IF;
  END IF;

  -- 4. Update event filled slots
  UPDATE events
  SET filled_slots = (
    SELECT COUNT(*)::int
    FROM registrations
    WHERE event_id = p_event_id
      AND status::text != 'cancelled'
  )
  WHERE id = p_event_id;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', v_target_order_id,
    'event_id', p_event_id,
    'utr', v_clean_utr
  );
END;
$$;

GRANT EXECUTE ON FUNCTION submit_tournament_registration(uuid, uuid, text, text, text, int, text) TO authenticated, anon;


-- ════════════════════════════════════════════════════════════════════════════
-- 3. OVERSELL GUARD — create_registration_order (multi-lobby cart)
--    Refuses to build an order if ANY selected lobby is already full.
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION create_registration_order(
  p_event_ids uuid[],
  p_whatsapp text,
  p_team_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid := gen_random_uuid();
  v_expires_at timestamptz := now() + interval '10 minutes';
  v_total_paise int := 0;
  v_clean_phone text := right(regexp_replace(COALESCE(p_whatsapp, ''), '[^0-9]', '', 'g'), 10);
  v_event events%ROWTYPE;
  v_eid uuid;
  v_fee int;
  v_active int;
BEGIN
  -- Compute total fee + capacity pre-check
  FOREACH v_eid IN ARRAY p_event_ids LOOP
    SELECT * INTO v_event FROM events WHERE id = v_eid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'event_not_found: %', v_eid;
    END IF;

    IF v_event.max_slots IS NOT NULL AND v_event.max_slots > 0 THEN
      SELECT COUNT(*) INTO v_active
      FROM registrations
      WHERE event_id = v_eid AND status::text NOT IN ('cancelled', 'rejected');
      IF v_active >= v_event.max_slots THEN
        RAISE EXCEPTION 'event_full: Lobby "%" is already full (% / % slots).', v_event.title, v_active, v_event.max_slots;
      END IF;
    END IF;

    IF v_event.early_bird_fee_paise IS NOT NULL AND v_event.early_bird_slots IS NOT NULL AND v_event.filled_slots < v_event.early_bird_slots THEN
      v_fee := v_event.early_bird_fee_paise;
    ELSE
      v_fee := v_event.entry_fee_paise;
    END IF;
    v_total_paise := v_total_paise + v_fee;
  END LOOP;

  -- Insert order
  INSERT INTO orders (id, whatsapp, total_paise, status, expires_at, user_id)
  VALUES (v_order_id, v_clean_phone, v_total_paise, 'pending', v_expires_at, auth.uid());

  -- Insert registrations
  FOREACH v_eid IN ARRAY p_event_ids LOOP
    SELECT * INTO v_event FROM events WHERE id = v_eid;
    IF v_event.early_bird_fee_paise IS NOT NULL AND v_event.early_bird_slots IS NOT NULL AND v_event.filled_slots < v_event.early_bird_slots THEN
      v_fee := v_event.early_bird_fee_paise;
    ELSE
      v_fee := v_event.entry_fee_paise;
    END IF;

    INSERT INTO registrations (order_id, event_id, whatsapp, team_name, status, amount_paise, user_id)
    VALUES (v_order_id, v_eid, v_clean_phone, p_team_name, 'pending_payment', v_fee, auth.uid());
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'expires_at', v_expires_at,
    'total_paise', v_total_paise
  );
END;
$$;

GRANT EXECUTE ON FUNCTION create_registration_order(uuid[], text, text) TO authenticated, anon;


-- ════════════════════════════════════════════════════════════════════════════
-- 4. PRIVILEGE-ESCALATION FIX
--    admin_roles previously allowed ANY anon/authenticated caller to INSERT/UPDATE/
--    DELETE (WITH CHECK true) - i.e. anyone with the public key could make themselves
--    an admin. All legitimate writes already go through the service-role / SECURITY
--    DEFINER paths, so we keep SELECT (role checks) and drop public writes.
-- ════════════════════════════════════════════════════════════════════════════
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_all_admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "admin_roles_read" ON public.admin_roles;
CREATE POLICY "admin_roles_read" ON public.admin_roles
  FOR SELECT TO anon, authenticated USING (true);

-- Done.
