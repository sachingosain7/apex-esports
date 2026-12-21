-- ============================================================================
-- UPRISING ESPORTS — IN-APP NOTIFICATION CENTER (Players + Admins)
-- ----------------------------------------------------------------------------
-- Run once in Supabase Dashboard -> SQL Editor -> Run.
-- Idempotent & safe to re-run at any time.
--
-- WHAT THIS DOES
--   * Creates public.notifications — a single, persistent store for BOTH player
--     and admin notifications.
--   * Postgres TRIGGERS auto-capture every important event from ANY code path
--     (admin panel, RPCs, Cashfree webhook, wallet API), so nothing is missed.
--   * Locks the table to the server (service-role) only — all reads/writes go
--     through /api/notifications, matching the wallet-table hardening.
--
-- AFTER RUNNING: player & admin notifications start flowing automatically.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. TABLE
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience        text        NOT NULL DEFAULT 'user',   -- 'user' | 'admin'
  recipient_key   text,                                   -- 'u:<uid>' | 'w:<phone10>' | 'e:<email>'
  recipient_id    uuid,                                   -- auth user id when known
  category        text        NOT NULL,                  -- workflow/flow key
  kind            text        NOT NULL,                  -- specific event type
  title           text        NOT NULL,
  body            text,
  href            text,                                   -- deep-link target
  event_id        uuid,
  registration_id uuid,
  priority        text        NOT NULL DEFAULT 'normal',  -- low | normal | high
  requires_action boolean     NOT NULL DEFAULT false,     -- admin tasks still open
  meta            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key      text,                                   -- makes triggers idempotent
  read_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Self-heal: if an older/partial `notifications` table already exists, the
-- CREATE TABLE IF NOT EXISTS above is a no-op — so explicitly ensure EVERY
-- column exists. Safe to run whether the table is fresh or pre-existing.
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS audience        text        NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS recipient_key   text,
  ADD COLUMN IF NOT EXISTS recipient_id    uuid,
  ADD COLUMN IF NOT EXISTS category        text,
  ADD COLUMN IF NOT EXISTS kind            text,
  ADD COLUMN IF NOT EXISTS title           text,
  ADD COLUMN IF NOT EXISTS body            text,
  ADD COLUMN IF NOT EXISTS href            text,
  ADD COLUMN IF NOT EXISTS event_id        uuid,
  ADD COLUMN IF NOT EXISTS registration_id uuid,
  ADD COLUMN IF NOT EXISTS priority        text        NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS requires_action boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS meta            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS dedupe_key      text,
  ADD COLUMN IF NOT EXISTS read_at         timestamptz,
  ADD COLUMN IF NOT EXISTS created_at      timestamptz NOT NULL DEFAULT now();

-- Drop NOT NULL from any legacy columns (e.g., user_id, message, type) if `notifications`
-- already existed from an older schema so admin/guest rows never fail on missing legacy columns.
DO $$
DECLARE
  col record;
BEGIN
  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'notifications'
      AND is_nullable = 'NO'
      AND column_name NOT IN ('id','audience','category','kind','title','priority','requires_action','meta','created_at')
  LOOP
    EXECUTE format('ALTER TABLE public.notifications ALTER COLUMN %I DROP NOT NULL', col.column_name);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON public.notifications (recipient_key, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_audience_idx  ON public.notifications (audience, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx    ON public.notifications (recipient_key) WHERE read_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uidx ON public.notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. LOCK DOWN (server-only, deny-by-default)
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON TABLE public.notifications FROM anon, authenticated;
GRANT  ALL ON TABLE public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
-- RLS enabled with no policies => deny for anon/authenticated; service_role bypasses.

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. HELPERS
-- ─────────────────────────────────────────────────────────────────────────────

-- Mirrors lib/cashfreeServer.ts resolveWalletKey()
CREATE OR REPLACE FUNCTION public.notif_wallet_key(p_user_id uuid, p_whatsapp text, p_email text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_digits text;
BEGIN
  IF p_user_id IS NOT NULL THEN
    RETURN 'u:' || p_user_id::text;
  END IF;
  v_digits := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  IF length(v_digits) >= 10 THEN
    RETURN 'w:' || right(v_digits, 10);
  END IF;
  IF trim(coalesce(p_email, '')) <> '' THEN
    RETURN 'e:' || lower(trim(p_email));
  END IF;
  RETURN NULL;
END;
$$;

-- Idempotent insert (dedupe_key prevents duplicates even if a trigger re-fires)
CREATE OR REPLACE FUNCTION public.notif_push(
  p_audience text, p_recipient_key text, p_recipient_id uuid,
  p_category text, p_kind text, p_title text, p_body text, p_href text,
  p_event_id uuid, p_registration_id uuid,
  p_priority text, p_requires_action boolean, p_meta jsonb, p_dedupe_key text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_audience = 'user' AND coalesce(p_recipient_key, '') = '' THEN
    RETURN; -- nowhere to deliver a user notification
  END IF;
  INSERT INTO public.notifications (
    audience, recipient_key, recipient_id, category, kind, title, body, href,
    event_id, registration_id, priority, requires_action, meta, dedupe_key
  ) VALUES (
    coalesce(p_audience, 'user'), p_recipient_key, p_recipient_id, p_category, p_kind,
    p_title, p_body, p_href, p_event_id, p_registration_id,
    coalesce(p_priority, 'normal'), coalesce(p_requires_action, false),
    coalesce(p_meta, '{}'::jsonb), p_dedupe_key
  )
  ON CONFLICT DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- Never let a non-critical bell notification abort a real payment, UTR, or registration.
  RAISE WARNING 'notif_push skipped (%): %', SQLSTATE, SQLERRM;
END;
$$;

-- ₹ formatting helper
CREATE OR REPLACE FUNCTION public.notif_inr(p_paise bigint)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT '₹' || to_char(coalesce(p_paise,0) / 100.0, 'FM999999990.00');
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. TRIGGERS
-- ─────────────────────────────────────────────────────────────────────────────

-- 4a. PAYMENTS  →  Admin "payment to verify"  (+ auto-clears when processed)
CREATE OR REPLACE FUNCTION public.trg_notif_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_team text; v_titles text; v_reg_id uuid; v_event_id uuid;
BEGIN
  IF NEW.status = 'pending_verification'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending_verification') THEN
    SELECT r.id, r.team_name, r.event_id INTO v_reg_id, v_team, v_event_id
      FROM public.registrations r WHERE r.order_id = NEW.order_id
      ORDER BY r.created_at LIMIT 1;
    SELECT string_agg(DISTINCT e.title, ', ') INTO v_titles
      FROM public.registrations r JOIN public.events e ON e.id = r.event_id
      WHERE r.order_id = NEW.order_id;

    -- Deep link lands the admin on the Payments tab, focused on the exact lobby.
    PERFORM public.notif_push('admin', NULL, NULL, 'payments', 'payment_submitted',
      'New payment to verify · ' || public.notif_inr(NEW.amount_paise),
      coalesce(v_team, 'New squad')
        || CASE WHEN v_titles IS NOT NULL THEN ' · ' || v_titles ELSE '' END
        || ' · UTR ' || coalesce(NEW.utr, '—'),
      '/admin?tab=payments' || CASE WHEN v_event_id IS NOT NULL THEN '&lobby=' || v_event_id::text ELSE '' END,
      v_event_id, v_reg_id, 'high', true,
      jsonb_build_object('utr', NEW.utr, 'amount_paise', NEW.amount_paise, 'order_id', NEW.order_id, 'team', v_team, 'events', v_titles, 'event_id', v_event_id),
      'pay_sub:' || coalesce(NEW.utr, NEW.order_id::text));
  END IF;

  -- Once approved/rejected, close the open admin task so the queue stays clean
  IF TG_OP = 'UPDATE' AND NEW.status IN ('approved', 'rejected') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.notifications
      SET read_at = now()
      WHERE dedupe_key = 'pay_sub:' || coalesce(NEW.utr, NEW.order_id::text) AND read_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_payment_trg ON public.payments;
CREATE TRIGGER notif_payment_trg
  AFTER INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_payment();

-- 4b. REGISTRATIONS  →  Player "slot confirmed" / "booking rejected"
CREATE OR REPLACE FUNCTION public.trg_notif_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_title text; v_key text;
BEGIN
  SELECT title INTO v_title FROM public.events WHERE id = NEW.event_id;
  v_key := public.notif_wallet_key(NEW.user_id, NEW.whatsapp, NULL);

  IF NEW.status = 'confirmed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'confirmed') THEN
    PERFORM public.notif_push('user', v_key, NEW.user_id, 'slot', 'slot_confirmed',
      '✅ Slot Confirmed' || CASE WHEN NEW.slot_number IS NOT NULL THEN ' · Slot #' || NEW.slot_number ELSE '' END,
      'Your booking for ' || coalesce(v_title, 'the lobby') || ' (Team ' || coalesce(NEW.team_name, '—') || ') is confirmed & paid. Open your Room IDP & Match Chat.',
      '/my-tournaments', NEW.event_id, NEW.id, 'high', false,
      jsonb_build_object('slot', NEW.slot_number, 'team', NEW.team_name, 'event', v_title),
      'slot_conf:' || NEW.id::text || ':' || coalesce(NEW.slot_number::text, 'na'));
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IN ('cancelled', 'rejected') AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.notif_push('user', v_key, NEW.user_id, 'payments', 'slot_rejected',
      '❌ Booking Not Confirmed',
      'Your entry for ' || coalesce(v_title, 'the lobby') || ' (Team ' || coalesce(NEW.team_name, '—') || ') was cancelled. Tap to view details or contact the host.',
      '/my-tournaments', NEW.event_id, NEW.id, 'high', false,
      jsonb_build_object('team', NEW.team_name, 'event', v_title),
      'slot_rej:' || NEW.id::text || ':' || NEW.status::text);
  END IF;

  -- Admin moved this squad to a different slot (Squad / Slot Shift)
  IF TG_OP = 'UPDATE'
     AND NEW.slot_number IS NOT NULL
     AND NEW.slot_number IS DISTINCT FROM OLD.slot_number THEN
    PERFORM public.notif_push('user', v_key, NEW.user_id, 'slot', 'slot_moved',
      '🔄 Slot Updated · You are now Slot #' || NEW.slot_number,
      'An admin shifted Team ' || coalesce(NEW.team_name, '—') || ' to Slot #' || NEW.slot_number
        || ' in ' || coalesce(v_title, 'the lobby') || '. Please re-check your slot before joining the room.',
      '/my-tournaments', NEW.event_id, NEW.id, 'normal', false,
      jsonb_build_object('slot', NEW.slot_number, 'team', NEW.team_name, 'event', v_title),
      'slot_move:' || NEW.id::text || ':' || NEW.slot_number::text);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_registration_trg ON public.registrations;
CREATE TRIGGER notif_registration_trg
  AFTER INSERT OR UPDATE ON public.registrations
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_registration();

-- 4c. EVENTS  →  fan-out to every confirmed squad (IDP live / slot list / lobby live)
CREATE OR REPLACE FUNCTION public.trg_notif_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
BEGIN
  -- Room ID & Password released or updated (M1, M2, M3, or password correction)
  IF (NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.room_password IS DISTINCT FROM OLD.room_password)
     AND coalesce(trim(NEW.room_id), '') <> ''
     AND NEW.room_id NOT ILIKE '%PENDING%' THEN
    FOR r IN SELECT id, user_id, whatsapp, team_name, slot_number
             FROM public.registrations
             WHERE event_id = NEW.id AND status = 'confirmed' LOOP
      PERFORM public.notif_push('user',
        public.notif_wallet_key(r.user_id, r.whatsapp, NULL), r.user_id,
        'idp', 'idp_live',
        CASE
          WHEN coalesce(trim(OLD.room_id), '') <> '' AND OLD.room_id NOT ILIKE '%PENDING%'
            THEN '🔄 Room IDP Updated'
          ELSE '🔑 Room ID & Password LIVE'
        END,
        'Room credentials for ' || NEW.title || ' are live'
          || CASE WHEN r.slot_number IS NOT NULL THEN ' · Slot #' || r.slot_number ELSE '' END
          || '. Tap to view & copy Room ID.',
        '/my-tournaments', NEW.id, r.id, 'high', false,
        jsonb_build_object('room_id', NEW.room_id, 'slot', r.slot_number, 'team', r.team_name),
        'idp:' || NEW.id::text || ':' || r.id::text || ':' || substr(md5(coalesce(NEW.room_id, '') || '|' || coalesce(NEW.room_password, '')), 1, 10));
    END LOOP;
  END IF;

  -- Official slot list published
  IF coalesce(NEW.is_slot_list_published, false) = true
     AND coalesce(OLD.is_slot_list_published, false) = false THEN
    FOR r IN SELECT id, user_id, whatsapp, team_name, slot_number
             FROM public.registrations
             WHERE event_id = NEW.id AND status = 'confirmed' LOOP
      PERFORM public.notif_push('user',
        public.notif_wallet_key(r.user_id, r.whatsapp, NULL), r.user_id,
        'slot', 'slot_list_published', '🎯 Slot List Published',
        'The official slot list for ' || NEW.title || ' is live'
          || CASE WHEN r.slot_number IS NOT NULL THEN '. You are Slot #' || r.slot_number ELSE '' END || '.',
        '/my-tournaments', NEW.id, r.id, 'normal', false,
        jsonb_build_object('slot', r.slot_number, 'team', r.team_name),
        'slotlist:' || NEW.id::text || ':' || r.id::text);
    END LOOP;
  END IF;

  -- Lobby went LIVE
  IF NEW.status = 'live' AND OLD.status IS DISTINCT FROM 'live' THEN
    FOR r IN SELECT id, user_id, whatsapp, team_name
             FROM public.registrations
             WHERE event_id = NEW.id AND status = 'confirmed' LOOP
      PERFORM public.notif_push('user',
        public.notif_wallet_key(r.user_id, r.whatsapp, NULL), r.user_id,
        'lobby', 'lobby_live', '🔴 ' || NEW.title || ' is LIVE now',
        'Your match has started. Join the room with your slot IDP and open Match Chat & Voice.',
        '/comms?event=' || NEW.id::text, NEW.id, r.id, 'high', false,
        jsonb_build_object('team', r.team_name),
        'lobby_live:' || NEW.id::text || ':' || r.id::text);
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_event_trg ON public.events;
CREATE TRIGGER notif_event_trg
  AFTER UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_event();

-- 4d. WALLET RECHARGE REQUESTS  →  Admin queue + player decision
CREATE OR REPLACE FUNCTION public.trg_notif_recharge()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.notif_push('admin', NULL, NULL, 'recharges', 'recharge_request',
      '➕ Wallet top-up to verify · ' || public.notif_inr(NEW.amount_paise),
      coalesce(NEW.player_id, 'A player') || ' submitted UTR ' || coalesce(NEW.utr, '—') || '. Verify & credit their wallet.',
      '/admin?tab=users_wallet', NULL, NULL, 'high', true,
      jsonb_build_object('utr', NEW.utr, 'amount_paise', NEW.amount_paise, 'wallet_key', NEW.wallet_key),
      'rreq:' || NEW.id::text);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'rejected') THEN
    PERFORM public.notif_push('user', NEW.wallet_key, NEW.user_id, 'wallet', 'recharge_' || NEW.status,
      CASE WHEN NEW.status = 'approved' THEN '✅ Wallet Top-up Approved' ELSE '❌ Wallet Top-up Rejected' END,
      CASE WHEN NEW.status = 'approved'
        THEN public.notif_inr(NEW.amount_paise) || ' was added to your Uprising wallet.'
        ELSE 'Your top-up (UTR ' || coalesce(NEW.utr, '—') || ') was rejected.'
             || CASE WHEN coalesce(NEW.admin_note, '') <> '' THEN ' Note: ' || NEW.admin_note ELSE '' END
      END,
      '/profile', NULL, NULL, 'normal', false,
      jsonb_build_object('amount_paise', NEW.amount_paise),
      'rreq_dec:' || NEW.id::text || ':' || NEW.status);

    UPDATE public.notifications SET read_at = now()
      WHERE dedupe_key = 'rreq:' || NEW.id::text AND read_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_recharge_trg ON public.wallet_recharge_requests;
CREATE TRIGGER notif_recharge_trg
  AFTER INSERT OR UPDATE ON public.wallet_recharge_requests
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_recharge();

-- 4e. WITHDRAWAL REQUESTS  →  Admin queue + player decision
CREATE OR REPLACE FUNCTION public.trg_notif_withdrawal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.notif_push('admin', NULL, NULL, 'withdrawals', 'withdrawal_request',
      '🏧 Withdrawal request · ' || public.notif_inr(NEW.amount_paise),
      coalesce(NEW.team_name, 'A player') || ' requested a payout to ' || coalesce(NEW.upi_or_paytm, 'their UPI') || '.',
      '/admin?tab=users_wallet', NULL, NULL, 'high', true,
      jsonb_build_object('amount_paise', NEW.amount_paise, 'wallet_key', NEW.wallet_key, 'upi', NEW.upi_or_paytm),
      'wreq:' || NEW.id::text);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'rejected') THEN
    PERFORM public.notif_push('user', NEW.wallet_key, NEW.user_id, 'wallet', 'withdrawal_' || NEW.status,
      CASE WHEN NEW.status = 'approved' THEN '🏧 Payout Completed' ELSE '↩️ Payout Rejected' END,
      CASE WHEN NEW.status = 'approved'
        THEN public.notif_inr(NEW.amount_paise) || ' was paid out to your UPI/Paytm.'
        ELSE 'Your withdrawal of ' || public.notif_inr(NEW.amount_paise) || ' was rejected and returned to your wallet.'
             || CASE WHEN coalesce(NEW.admin_note, '') <> '' THEN ' Note: ' || NEW.admin_note ELSE '' END
      END,
      '/profile', NULL, NULL, 'normal', false,
      jsonb_build_object('amount_paise', NEW.amount_paise),
      'wreq_dec:' || NEW.id::text || ':' || NEW.status);

    UPDATE public.notifications SET read_at = now()
      WHERE dedupe_key = 'wreq:' || NEW.id::text AND read_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_withdrawal_trg ON public.withdrawal_requests;
CREATE TRIGGER notif_withdrawal_trg
  AFTER INSERT OR UPDATE ON public.withdrawal_requests
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_withdrawal();

-- 4f. WALLET LEDGER  →  player "wallet credited/debited" (admin/prize/refund only)
CREATE OR REPLACE FUNCTION public.trg_notif_wallet_tx()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind NOT IN ('admin_credit', 'admin_debit', 'prize_credit', 'refund_credit') THEN
    RETURN NEW;
  END IF;

  PERFORM public.notif_push('user', NEW.wallet_key, NULL, 'wallet', 'wallet_' || NEW.kind,
    CASE WHEN NEW.amount_paise < 0 THEN '👛 Wallet Update · ' ELSE '🎁 Wallet Credit · ' END
      || public.notif_inr(abs(coalesce(NEW.amount_paise, 0))),
    CASE WHEN NEW.amount_paise < 0 THEN 'Your wallet balance was reduced.' ELSE 'Your wallet balance was credited.' END
      || CASE WHEN coalesce(NEW.note, '') <> '' THEN ' ' || NEW.note ELSE '' END,
    '/profile', NULL, NULL, 'normal', false,
    jsonb_build_object('kind', NEW.kind, 'amount_paise', NEW.amount_paise),
    'wtx:' || NEW.id::text);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_wallet_tx_trg ON public.wallet_transactions;
CREATE TRIGGER notif_wallet_tx_trg
  AFTER INSERT ON public.wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_wallet_tx();

-- 4g. BANS  →  notify the restricted player
CREATE OR REPLACE FUNCTION public.trg_notif_ban()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_key text;
BEGIN
  IF TG_OP <> 'INSERT' OR NOT coalesce(NEW.is_active, true) THEN
    RETURN NEW;
  END IF;

  IF coalesce(NEW.identifier_type, '') = 'phone' THEN
    v_key := 'w:' || right(regexp_replace(coalesce(NEW.identifier, ''), '\D', '', 'g'), 10);
  ELSIF coalesce(NEW.identifier_type, '') = 'email' THEN
    v_key := 'e:' || lower(trim(coalesce(NEW.identifier, '')));
  END IF;

  PERFORM public.notif_push('user', v_key, NULL, 'account', 'account_banned',
    '🛡️ Account Restricted',
    'Your account has been restricted by an admin. Reason: ' || coalesce(NEW.reason, 'Rule violation') || '. Contact support for assistance.',
    '/contact-us', NULL, NULL, 'high', false,
    jsonb_build_object('reason', NEW.reason),
    'ban:' || NEW.id::text);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_ban_trg ON public.banned_users;
CREATE TRIGGER notif_ban_trg
  AFTER INSERT ON public.banned_users
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_ban();

-- 4h. POINTS TABLE  →  fan-out to every confirmed squad when a match result is published or updated
CREATE OR REPLACE FUNCTION public.trg_notif_points()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record; v_title text; v_hash text;
BEGIN
  IF coalesce(NEW.is_published, true) = false THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data AND coalesce(OLD.is_published, false) = true THEN
    RETURN NEW;
  END IF;

  SELECT title INTO v_title FROM public.events WHERE id = NEW.event_id;
  v_hash := substr(md5(coalesce(NEW.data::text, '[]')), 1, 8);

  FOR r IN SELECT id, user_id, whatsapp, team_name
           FROM public.registrations
           WHERE event_id = NEW.event_id AND status = 'confirmed' LOOP
    PERFORM public.notif_push('user',
      public.notif_wallet_key(r.user_id, r.whatsapp, NULL), r.user_id,
      'lobby', 'points_published', '🏆 Result & Points Table Out · Match ' || NEW.match_number,
      'The points table for ' || coalesce(v_title, 'your match') || ' (Match ' || NEW.match_number
        || ') is out. Tap to see your rank, WWCD and prize.',
      '/results/' || NEW.event_id::text, NEW.event_id, r.id, 'high', false,
      jsonb_build_object('match_number', NEW.match_number, 'event', v_title),
      'points:' || NEW.event_id::text || ':' || NEW.match_number::text || ':' || r.id::text || ':' || v_hash);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notif_points_trg ON public.points_tables;
CREATE TRIGGER notif_points_trg
  AFTER INSERT OR UPDATE ON public.points_tables
  FOR EACH ROW EXECUTE FUNCTION public.trg_notif_points();

-- ============================================================================
-- DONE. Player + admin notifications now flow automatically from every path.
-- ============================================================================
