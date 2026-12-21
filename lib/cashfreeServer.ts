import { createClient } from "@supabase/supabase-js";
import { sendIdpEmail } from "@/lib/emailService";
import { parse3MatchIDP } from "@/lib/matchIdp";
import { awardReferralBonusForUsers } from "@/lib/referrals";

export function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || (!serviceKey && !anonKey)) return null;
  return createClient(url, serviceKey || anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getServiceRoleSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getCashfreeConfig() {
  const clientId = (process.env.CASHFREE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.CASHFREE_CLIENT_SECRET || "").trim();
  const envRaw = (process.env.CASHFREE_ENV || "sandbox").trim().toLowerCase();
  const isProd = envRaw === "production" || envRaw === "prod";
  const baseUrl = isProd
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    mode: isProd ? ("production" as const) : ("sandbox" as const),
    baseUrl,
  };
}

export function resolveWalletKey(params: {
  userId?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}): string | null {
  if (params.userId && params.userId.trim().length > 4) {
    return `u:${params.userId.trim()}`;
  }
  const phone10 = (params.whatsapp || "").replace(/\D/g, "").slice(-10);
  if (phone10.length === 10) {
    return `w:${phone10}`;
  }
  const cleanEmail = (params.email || "").trim().toLowerCase();
  if (cleanEmail.includes("@")) {
    return `e:${cleanEmail}`;
  }
  return null;
}

export async function computeApprovedWithdrawnPaise(
  sb: NonNullable<ReturnType<typeof getAdminSupabase>>,
  walletKey: string
): Promise<number> {
  const { data: approvedRows } = await sb
    .from("withdrawal_requests")
    .select("amount_paise")
    .eq("wallet_key", walletKey)
    .in("status", ["approved", "paid"]);

  return (approvedRows || []).reduce(
    (sum, row) => sum + Math.max(0, Number(row.amount_paise) || 0),
    0
  );
}

/**
 * Keeps user_wallets.total_withdrawn_paise aligned strictly with withdrawals
 * approved/paid by an admin (excluding pending holds and rejected requests).
 */
export async function syncWalletApprovedWithdrawnTotal(
  sb: NonNullable<ReturnType<typeof getAdminSupabase>>,
  walletKey: string
): Promise<number> {
  const approvedTotal = await computeApprovedWithdrawnPaise(sb, walletKey);
  try {
    await sb
      .from("user_wallets")
      .update({
        total_withdrawn_paise: approvedTotal,
        updated_at: new Date().toISOString(),
      })
      .eq("wallet_key", walletKey);
  } catch {
    // non-fatal: getWalletSnapshot always computes approved total directly
  }
  return approvedTotal;
}

export async function getWalletSnapshot(walletKey: string) {
  const sb = getAdminSupabase();
  if (!sb) throw new Error("Supabase not configured");

  const [{ data: wallet }, { data: transactions }, { data: withdrawals }, approvedWithdrawnPaise] =
    await Promise.all([
      sb.from("user_wallets").select("*").eq("wallet_key", walletKey).maybeSingle(),
      sb
        .from("wallet_transactions")
        .select("*")
        .eq("wallet_key", walletKey)
        .order("created_at", { ascending: false })
        .limit(40),
      sb
        .from("withdrawal_requests")
        .select("*")
        .eq("wallet_key", walletKey)
        .order("created_at", { ascending: false })
        .limit(20),
      computeApprovedWithdrawnPaise(sb, walletKey),
    ]);

  let rechargeRequests: unknown[] = [];
  try {
    const { data: recharges } = await sb
      .from("wallet_recharge_requests")
      .select("*")
      .eq("wallet_key", walletKey)
      .order("created_at", { ascending: false })
      .limit(20);
    rechargeRequests = recharges || [];
  } catch {}

  return {
    walletKey,
    balancePaise: wallet?.balance_paise ?? 0,
    totalRechargedPaise: wallet?.total_recharged_paise ?? 0,
    totalWithdrawnPaise: approvedWithdrawnPaise,
    transactions: transactions || [],
    withdrawals: withdrawals || [],
    rechargeRequests,
  };
}

// Atomic wallet write via the Postgres wallet_apply() RPC: a single transaction that
// serializes on the wallet_key, so concurrent recharges/debits can never lose updates.
// Falls back to the legacy read-modify-write only if the RPC has not been installed yet.
export async function mutateUserWallet(params: {
  walletKey: string;
  userId?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  deltaPaise: number; // positive = credit, negative = debit
  kind:
    | "recharge"
    | "lobby_booking"
    | "refund_credit"
    | "withdrawal_debit"
    | "prize_credit"
    | "admin_credit"
    | "admin_debit";
  reference?: string;
  note?: string;
}) {
  const sb = getAdminSupabase();
  if (!sb) throw new Error("Supabase not configured");

  const { walletKey, userId, email, whatsapp, deltaPaise, kind, reference, note } = params;

  const { data, error } = await sb.rpc("wallet_apply", {
    p_wallet_key: walletKey,
    p_user_id: userId || null,
    p_email: (email || "").trim().toLowerCase() || null,
    p_whatsapp: (whatsapp || "").replace(/\D/g, "").slice(-10) || null,
    p_delta_paise: deltaPaise,
    p_kind: kind,
    p_reference: reference || null,
    p_note: note || null,
  });

  if (!error && data) {
    const row = (Array.isArray(data) ? data[0] : data) as
      | { duplicate?: boolean; balance_paise?: number }
      | null;
    return { duplicate: Boolean(row?.duplicate), balancePaise: Number(row?.balance_paise ?? 0) };
  }

  const msg = error?.message || "";
  const missingRpc =
    (msg.includes("wallet_apply") &&
      (msg.includes("does not exist") || msg.includes("Could not find"))) ||
    error?.code === "PGRST202";

  if (!missingRpc) {
    if (msg.includes("insufficient_balance")) throw new Error("Insufficient wallet balance.");
    throw new Error(msg || "Wallet update failed.");
  }

  // Legacy fallback (only until supabase_production_hardening.sql is applied).
  return mutateUserWalletLegacy(params);
}

async function mutateUserWalletLegacy(params: {
  walletKey: string;
  userId?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  deltaPaise: number; // positive = credit, negative = debit
  kind:
    | "recharge"
    | "lobby_booking"
    | "refund_credit"
    | "withdrawal_debit"
    | "prize_credit"
    | "admin_credit"
    | "admin_debit";
  reference?: string;
  note?: string;
}) {
  const sb = getAdminSupabase();
  if (!sb) throw new Error("Supabase not configured");

  const { walletKey, userId, email, whatsapp, deltaPaise, kind, reference, note } = params;

  // Idempotency guard when reference is provided (prevents duplicate webhook recharge credits)
  if (reference) {
    const { data: existingTx } = await sb
      .from("wallet_transactions")
      .select("id")
      .eq("wallet_key", walletKey)
      .eq("kind", kind)
      .eq("reference", reference)
      .maybeSingle();

    if (existingTx?.id) {
      const snap = await getWalletSnapshot(walletKey);
      return { duplicate: true, balancePaise: snap.balancePaise };
    }
  }

  const { data: existingWallet } = await sb
    .from("user_wallets")
    .select("*")
    .eq("wallet_key", walletKey)
    .maybeSingle();

  const currentBalance = existingWallet?.balance_paise ?? 0;
  const nextBalance = currentBalance + deltaPaise;
  if (nextBalance < 0) {
    throw new Error("Insufficient wallet balance.");
  }

  const cleanPhone = (whatsapp || "").replace(/\D/g, "").slice(-10) || existingWallet?.whatsapp || null;
  const cleanEmail = (email || "").trim().toLowerCase() || existingWallet?.email || null;

  const upsertPayload = {
    wallet_key: walletKey,
    user_id: userId || existingWallet?.user_id || null,
    email: cleanEmail,
    whatsapp: cleanPhone,
    balance_paise: nextBalance,
    total_recharged_paise:
      (existingWallet?.total_recharged_paise ?? 0) +
      ((kind === "recharge" || kind === "admin_credit") && deltaPaise > 0 ? deltaPaise : 0),
    // Total withdrawn is tracked strictly from admin-approved withdrawals, never pending holds.
    total_withdrawn_paise: existingWallet?.total_withdrawn_paise ?? 0,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertErr } = await sb
    .from("user_wallets")
    .upsert(upsertPayload, { onConflict: "wallet_key" });

  if (upsertErr) throw upsertErr;

  const { error: txErr } = await sb.from("wallet_transactions").insert({
    wallet_key: walletKey,
    kind,
    amount_paise: deltaPaise,
    status: "completed",
    reference: reference || null,
    note: note || null,
  });

  if (txErr) throw txErr;

  return { duplicate: false, balancePaise: nextBalance };
}

export async function checkBanStatus(identifiers: {
  whatsapp?: string | null;
  email?: string | null;
  userId?: string | null;
  teamName?: string | null;
}): Promise<{ banned: boolean; reason?: string }> {
  const sb = getAdminSupabase();
  if (!sb) return { banned: false };

  const checks: string[] = [];
  const phone10 = (identifiers.whatsapp || "").replace(/\D/g, "").slice(-10);
  if (phone10.length === 10) {
    checks.push(phone10, `+91${phone10}`, `91${phone10}`);
  }
  if (identifiers.email) checks.push(identifiers.email.trim().toLowerCase());
  if (identifiers.userId) checks.push(identifiers.userId.trim());
  if (identifiers.teamName) checks.push(identifiers.teamName.trim().toLowerCase());

  if (checks.length === 0) return { banned: false };

  try {
    const { data } = await sb
      .from("banned_users")
      .select("identifier, reason, is_active")
      .eq("is_active", true);

    const hit = (data || []).find((b) =>
      checks.includes(String(b.identifier || "").trim().toLowerCase())
    );
    if (hit) {
      return { banned: true, reason: hit.reason || "Account banned by Admin for rule violations." };
    }
  } catch {
    // Table not migrated yet — fail open so existing flows work
  }
  return { banned: false };
}

export async function finalizeConfirmedCashfreeOrder(params: {
  supabaseOrderId: string;
  cashfreeOrderId: string;
  referenceId: string;
  amountPaise: number;
}) {
  const sb = getAdminSupabase();
  if (!sb) throw new Error("Supabase URL or key not configured on server");

  const { supabaseOrderId, cashfreeOrderId, referenceId, amountPaise } = params;
  const utrValue = (referenceId || cashfreeOrderId).slice(0, 64);

  // 0. Verify paid amount covers the Supabase order total before marking paid.
  const { data: orderCheck } = await sb
    .from("orders")
    .select("id, total_paise, status")
    .eq("id", supabaseOrderId)
    .maybeSingle();

  if (!orderCheck) {
    throw new Error("Order not found.");
  }
  if (amountPaise < (orderCheck.total_paise ?? 0)) {
    throw new Error("Paid amount is less than order total.");
  }

  // 1. Upsert payment as approved (idempotent). Use a limited lookup (never .maybeSingle,
  //    which throws if more than one payment row exists for the order and would leave the
  //    order stuck as "pending" after a successful payment).
  const { data: existingRows } = await sb
    .from("payments")
    .select("id")
    .eq("order_id", supabaseOrderId)
    .order("created_at", { ascending: false })
    .limit(1);

  const existingByOrder = existingRows?.[0];

  if (existingByOrder?.id) {
    await sb
      .from("payments")
      .update({
        utr: utrValue,
        amount_paise: amountPaise,
        status: "approved",
      })
      .eq("id", existingByOrder.id);
  } else {
    await sb.from("payments").upsert(
      {
        order_id: supabaseOrderId,
        utr: utrValue,
        amount_paise: amountPaise,
        status: "approved",
      },
      { onConflict: "utr" }
    );
  }

  // 2. Mark order paid & registration confirmed
  await sb.from("orders").update({ status: "paid" }).eq("id", supabaseOrderId);
  await sb
    .from("registrations")
    .update({ status: "confirmed" })
    .eq("order_id", supabaseOrderId);

  // 3. Recompute filled_slots for affected events + forward published IDPs if email available
  const { data: regRows } = await sb
    .from("registrations")
    .select("id, event_id, team_name, slot_number, user_id")
    .eq("order_id", supabaseOrderId);

  const eventIds = Array.from(new Set((regRows || []).map((r) => r.event_id).filter(Boolean)));
  for (const evId of eventIds) {
    const { count } = await sb
      .from("registrations")
      .select("*", { count: "exact", head: true })
      .eq("event_id", evId)
      .neq("status", "cancelled")
      .neq("status", "rejected");
    if (typeof count === "number") {
      await sb.from("events").update({ filled_slots: count }).eq("id", evId);
    }
  }

  // 4. Referral earning: the first confirmed booking of a referred player credits
  //    their referrer ₹5 non-withdrawable bonus. Idempotent + non-blocking.
  try {
    if (regRows && regRows.length > 0) {
      await awardReferralBonusForUsers(getServiceRoleSupabase() || sb, regRows.map((r) => r.user_id));
    }
  } catch {
    // Referral credit is best-effort; never block a confirmed payment.
  }

  // Automatic IDP Email Drop if Room Credentials are ALREADY live on confirmed event
  try {
    const svc = getServiceRoleSupabase();
    if (svc && regRows && regRows.length > 0) {
      for (const r of regRows) {
        if (!r.user_id || !r.event_id) continue;
        const { data: ev } = await svc
          .from("events")
          .select("title, mode, room_id, room_password, idp_times, start_times, maps, whatsapp_group_link")
          .eq("id", r.event_id)
          .maybeSingle();

        if (ev?.room_id && ev.room_id.trim() && !ev.room_id.includes("PENDING")) {
          const { data: uRes } = await svc.auth.admin.getUserById(r.user_id);
          const recipientEmail = uRes?.user?.email;
          if (recipientEmail) {
            const parsed = parse3MatchIDP({
              roomId: ev.room_id,
              roomPassword: ev.room_password,
              idpTimes: ev.idp_times,
              startTimes: ev.start_times,
              maps: ev.maps,
            });
            await sendIdpEmail({
              recipientEmail,
              teamName: r.team_name,
              lobbyTitle: ev.title,
              lobbyMode: ev.mode || "Squad",
              assignedSlot: r.slot_number || null,
              whatsappGroupLink: ev.whatsapp_group_link,
              matches: parsed.map((m) => ({
                matchNumber: m.matchNumber,
                map: m.map,
                roomId: m.roomId || "PENDING",
                roomPassword: m.password || "PENDING",
                startTime: m.startTime,
                idpTime: m.idpTime,
              })),
            });
          }
        }
      }
    }
  } catch {
    // Non-blocking: IDP is always accessible live in /my-tournaments
  }
}
