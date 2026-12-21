import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  getAdminSupabase,
  getServiceRoleSupabase,
  mutateUserWallet,
  resolveWalletKey,
  syncWalletApprovedWithdrawnTotal,
} from "@/lib/cashfreeServer";
import { formatPlayerId, formatPlayerUsername } from "@/lib/playerId";
import { recordAdminAction } from "@/lib/auditLog";
import { enforceRateLimit } from "@/lib/rateLimit";

type WalletRow = {
  wallet_key: string;
  user_id?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  balance_paise?: number | null;
};

type DirectoryEntry = {
  userId: string;
  playerId: string;
  username: string;
  email: string;
  provider: string;
  displayName: string;
  ign: string;
  bgmiUid: string;
  squadName: string;
  whatsapp: string;
  role: string;
  createdAt: string;
  lastSignInAt?: string | null;
  walletKey: string;
  balancePaise: number;
  isBanned: boolean;
};

async function requireAdminCaller(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false as const, error: "Unauthorized: missing admin token" };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userRes, error: userErr } = await client.auth.getUser(token);
  if (userErr || !userRes.user) {
    return { ok: false as const, error: "Invalid session" };
  }

  const sb = getServiceRoleSupabase() || getAdminSupabase();
  if (!sb) {
    return { ok: false as const, error: "Supabase not configured" };
  }

  const { data: roleRows } = await sb
    .from("admin_roles")
    .select("role")
    .eq("user_id", userRes.user.id);

  if (!roleRows || roleRows.length === 0) {
    return { ok: false as const, error: "Forbidden: Admin role required" };
  }

  return { ok: true as const, adminEmail: userRes.user.email || "admin", sb };
}

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "admin-users-wallet-get", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const auth = await requireAdminCaller(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: 401 });
  }

  const sb = auth.sb;
  const svc = getServiceRoleSupabase();

  // 1. Load all wallets, withdrawals, recharge requests, bans safely
  const [walletsRes, withdrawalsRes, bansRes, regsRes] = await Promise.all([
    sb.from("user_wallets").select("*").order("updated_at", { ascending: false }).limit(300),
    sb.from("withdrawal_requests").select("*").order("created_at", { ascending: false }).limit(150),
    sb.from("banned_users").select("*").order("created_at", { ascending: false }).limit(200),
    sb
      .from("registrations")
      .select("id, user_id, team_name, whatsapp, status, event_id, created_at")
      .order("created_at", { ascending: false })
      .limit(400),
  ]);

  let rechargeRequests: unknown[] = [];
  try {
    const { data: rr } = await sb
      .from("wallet_recharge_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(150);
    rechargeRequests = rr || [];
  } catch {}

  const wallets = (walletsRes.data || []) as WalletRow[];
  const walletMap = new Map<string, WalletRow>();
  wallets.forEach((w) => walletMap.set(w.wallet_key, w));

  const bans = bansRes.data || [];
  const activeBanSet = new Set(
    bans.filter((b) => b.is_active).map((b) => String(b.identifier || "").toLowerCase())
  );

  // 2. Load Supabase Auth users directory if service_role is available
  const usersList: DirectoryEntry[] = [];
  let authUsersLoaded = false;

  if (svc) {
    try {
      const { data: listed } = await svc.auth.admin.listUsers({ page: 1, perPage: 500 });
      if (listed?.users) {
        authUsersLoaded = true;
        for (const u of listed.users) {
          const meta = (u.user_metadata || {}) as Record<string, string | undefined>;
          const cleanWa = String(meta.whatsapp || "").replace(/\D/g, "").slice(-10);
          const wKey = resolveWalletKey({ userId: u.id, whatsapp: cleanWa, email: u.email });
          const w = (wKey && walletMap.get(wKey)) ||
            wallets.find((x) => x.user_id === u.id || (u.email && x.email === u.email.toLowerCase()));

          const isBanned = Boolean(
            (u.email && activeBanSet.has(u.email.toLowerCase())) ||
              (cleanWa && activeBanSet.has(cleanWa)) ||
              activeBanSet.has(u.id.toLowerCase())
          );

          usersList.push({
            userId: u.id,
            playerId: formatPlayerId({ userId: u.id, whatsapp: cleanWa, email: u.email }),
            username: formatPlayerUsername({
              ign: meta.ign,
              displayName: meta.display_name || meta.full_name || meta.name,
              email: u.email,
              squadName: meta.squad_name,
            }),
            email: u.email || "",
            provider: String(u.app_metadata?.provider || "email"),
            displayName: meta.display_name || meta.full_name || meta.name || "",
            ign: meta.ign || "",
            bgmiUid: meta.bgmi_uid || "",
            squadName: meta.squad_name || "",
            whatsapp: cleanWa,
            role: meta.role || "",
            createdAt: u.created_at,
            lastSignInAt: u.last_sign_in_at,
            walletKey: wKey || w?.wallet_key || `u:${u.id}`,
            balancePaise: w?.balance_paise ?? 0,
            isBanned,
          });
        }
      }
    } catch {}
  }

  // Merge any unique registration players who may have booked as guest via WhatsApp without Auth entry
  const knownPhones = new Set(usersList.map((u) => u.whatsapp).filter(Boolean));
  for (const r of regsRes.data || []) {
    const cleanWa = String(r.whatsapp || "").replace(/\D/g, "").slice(-10);
    if (cleanWa && !knownPhones.has(cleanWa)) {
      knownPhones.add(cleanWa);
      const wKey = `w:${cleanWa}`;
      const w = walletMap.get(wKey);
      usersList.push({
        userId: r.user_id || "",
        playerId: formatPlayerId({ userId: r.user_id, whatsapp: cleanWa }),
        username: formatPlayerUsername({ squadName: r.team_name }),
        email: "",
        provider: "whatsapp-guest",
        displayName: r.team_name,
        ign: "",
        bgmiUid: "",
        squadName: r.team_name,
        whatsapp: cleanWa,
        role: "Player",
        createdAt: r.created_at,
        lastSignInAt: r.created_at,
        walletKey: wKey,
        balancePaise: w?.balance_paise ?? 0,
        isBanned: activeBanSet.has(cleanWa) || activeBanSet.has(String(r.team_name || "").toLowerCase()),
      });
    }
  }

  return NextResponse.json({
    success: true,
    authUsersLoaded,
    users: usersList,
    withdrawals: withdrawalsRes.data || [],
    rechargeRequests,
    bans,
    schemaMissing: Boolean(walletsRes.error && walletsRes.error.message.includes("does not exist")),
  });
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "admin-users-wallet-post", limit: 40, windowMs: 60_000 });
  if (limited) return limited;

  const auth = await requireAdminCaller(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: 401 });
  }

  const sb = auth.sb;
  try {
    const body = await req.json();
    const action = String(body?.action || "");

    // ── 1. Grant Direct Lobby Access (WhatsApp / Cash / Failed PG override) ──
    if (action === "grant_lobby_access") {
      const eventId = String(body?.eventId || "").trim();
      const teamName = String(body?.teamName || "").trim();
      const whatsappRaw = String(body?.whatsapp || "").replace(/\D/g, "").slice(-10);
      const userId = body?.userId ? String(body.userId) : null;
      const slotNumber = body?.slotNumber ? Number(body.slotNumber) : null;
      // Optional real UTR from a direct QR / social-media payment. When omitted a
      // HOSTGRANT-<timestamp> reference is generated for traceability.
      const utrRaw = String(body?.utr || "").trim().replace(/\s+/g, "");
      const note = String(body?.note || "Host Manual Direct Access").trim();

      if (!eventId || !teamName || whatsappRaw.length !== 10) {
        return NextResponse.json(
          { success: false, message: "Lobby, Team Name, and valid 10-digit WhatsApp are required." },
          { status: 400 }
        );
      }

      const { data: ev } = await sb
        .from("events")
        .select("id, title, entry_fee_paise")
        .eq("id", eventId)
        .maybeSingle();

      if (!ev) {
        return NextResponse.json({ success: false, message: "Lobby not found" }, { status: 404 });
      }

      const formattedPhone = `+91${whatsappRaw}`;
      const amountPaise = Number(body?.amountPaise ?? ev.entry_fee_paise ?? 0);

      const { data: ord, error: ordErr } = await sb
        .from("orders")
        .insert({
          whatsapp: formattedPhone,
          total_paise: amountPaise,
          status: "paid",
          user_id: userId,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        })
        .select("id")
        .single();

      if (ordErr || !ord) throw ordErr || new Error("Could not create order");

      const grantRef = utrRaw || `HOSTGRANT-${Date.now().toString().slice(-8)}`;
      await sb.from("payments").insert({
        order_id: ord.id,
        utr: grantRef,
        amount_paise: amountPaise,
        status: "approved",
        screenshot_url: note,
      });

      const { error: regErr } = await sb.from("registrations").insert({
        order_id: ord.id,
        event_id: eventId,
        team_name: teamName,
        whatsapp: formattedPhone,
        amount_paise: amountPaise,
        status: "confirmed",
        slot_number: slotNumber,
        user_id: userId,
      });

      if (regErr) throw regErr;

      const { count } = await sb
        .from("registrations")
        .select("*", { count: "exact", head: true })
        .eq("event_id", eventId)
        .neq("status", "cancelled")
        .neq("status", "rejected");

      if (typeof count === "number") {
        await sb.from("events").update({ filled_slots: count }).eq("id", eventId);
      }

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "grant_lobby_access",
        target: `${eventId}:${whatsappRaw}`,
        detail: { eventId, eventTitle: ev.title, teamName, whatsapp: whatsappRaw, slotNumber, amountPaise, grantRef, note },
        req,
      });

      return NextResponse.json({
        success: true,
        message: `Granted instant confirmed access to "${teamName}" in ${ev.title} (ref: ${grantRef})!`,
      });
    }

    // ── 2. Credit Wallet (Refund / Compensation / Prize) ──
    if (action === "credit_wallet") {
      const userId = body?.userId ? String(body.userId) : null;
      const email = body?.email ? String(body.email) : null;
      const whatsapp = body?.whatsapp ? String(body.whatsapp) : null;
      const walletKey =
        (body?.walletKey ? String(body.walletKey) : null) ||
        resolveWalletKey({ userId, email, whatsapp });

      const amountRupees = Number(body?.amountRupees || 0);
      const amountPaise = Math.round(amountRupees * 100);
      const creditKind = body?.creditKind === "prize_credit" ? "prize_credit" : "refund_credit";
      const note = String(body?.note || "Admin wallet refund/credit").trim();

      if (!walletKey || amountPaise <= 0) {
        return NextResponse.json(
          { success: false, message: "Valid user (email/phone) and positive ₹ amount required." },
          { status: 400 }
        );
      }

      const res = await mutateUserWallet({
        walletKey,
        userId,
        email,
        whatsapp,
        deltaPaise: amountPaise,
        kind: creditKind,
        note: `${note} (by ${auth.adminEmail})`,
      });

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "credit_wallet",
        target: walletKey,
        detail: { walletKey, amountPaise, creditKind, note, balancePaise: res.balancePaise },
        req,
      });

      return NextResponse.json({
        success: true,
        balancePaise: res.balancePaise,
        message: `Credited ₹${amountRupees} to user wallet!`,
      });
    }

    // ── 2b. Debit / Seize Wallet Balance (Ban Penalty or Manual Deduction) ──
    if (action === "debit_wallet") {
      const userId = body?.userId ? String(body.userId) : null;
      const email = body?.email ? String(body.email) : null;
      const whatsapp = body?.whatsapp ? String(body.whatsapp) : null;
      const walletKey =
        (body?.walletKey ? String(body.walletKey) : null) ||
        resolveWalletKey({ userId, email, whatsapp });

      if (!walletKey) {
        return NextResponse.json({ success: false, message: "Wallet not found." }, { status: 400 });
      }

      const { data: walletRow } = await sb
        .from("user_wallets")
        .select("balance_paise")
        .eq("wallet_key", walletKey)
        .maybeSingle();

      const currentPaise = walletRow?.balance_paise ?? 0;
      const seizeAll = Boolean(body?.seizeAll);
      const requestedPaise = seizeAll ? currentPaise : Math.round(Number(body?.amountRupees || 0) * 100);
      const note = String(body?.note || (seizeAll ? "Full balance seized on ban / rule violation" : "Admin manual wallet deduction")).trim();

      if (requestedPaise <= 0) {
        return NextResponse.json(
          { success: false, message: seizeAll ? "User wallet is already ₹0." : "Enter a valid positive deduction amount." },
          { status: 400 }
        );
      }

      if (requestedPaise > currentPaise) {
        return NextResponse.json(
          { success: false, message: `User only has ₹${(currentPaise / 100).toFixed(2)} in wallet.` },
          { status: 400 }
        );
      }

      const res = await mutateUserWallet({
        walletKey,
        userId,
        email,
        whatsapp,
        deltaPaise: -requestedPaise,
        kind: "admin_debit",
        note: `${note} (by ${auth.adminEmail})`,
      });

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "debit_wallet",
        target: walletKey,
        detail: { walletKey, requestedPaise, seizeAll, note, balancePaise: res.balancePaise },
        req,
      });

      return NextResponse.json({
        success: true,
        balancePaise: res.balancePaise,
        message: `Deducted ₹${(requestedPaise / 100).toFixed(2)} from user wallet.`,
      });
    }

    // ── 2c. Process Manual / Fallback Wallet Top-Up Request ──
    if (action === "process_recharge") {
      const rechargeId = String(body?.rechargeId || "");
      const decision = body?.decision === "approved" ? "approved" : "rejected";
      const adminNote = String(body?.adminNote || "").trim();

      // Atomically claim the pending row first so two admins cannot double-process
      const { data: claimedRecharge } = await sb
        .from("wallet_recharge_requests")
        .update({
          status: decision,
          admin_note: adminNote || null,
          processed_at: new Date().toISOString(),
        })
        .eq("id", rechargeId)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();

      if (!claimedRecharge) {
        const { data: existing } = await sb
          .from("wallet_recharge_requests")
          .select("id")
          .eq("id", rechargeId)
          .maybeSingle();
        return NextResponse.json(
          { success: false, message: existing ? "Already processed" : "Top-up request not found" },
          { status: existing ? 409 : 404 }
        );
      }

      if (decision === "approved") {
        await mutateUserWallet({
          walletKey: claimedRecharge.wallet_key,
          userId: claimedRecharge.user_id,
          email: claimedRecharge.email,
          whatsapp: claimedRecharge.whatsapp,
          deltaPaise: claimedRecharge.amount_paise,
          kind: "recharge",
          reference: `MANUAL_RECHARGE_${claimedRecharge.id}`,
          note: `Wallet top-up verified (UTR: ${claimedRecharge.utr}, approved by ${auth.adminEmail})`,
        });
      }

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "process_recharge",
        target: rechargeId,
        detail: {
          rechargeId,
          decision,
          amountPaise: claimedRecharge.amount_paise,
          utr: claimedRecharge.utr,
          adminNote,
        },
        req,
      });

      return NextResponse.json({
        success: true,
        message:
          decision === "approved"
            ? `Credited ₹${(claimedRecharge.amount_paise / 100).toFixed(0)} to player wallet!`
            : "Top-up request rejected.",
      });
    }

    // ── 3. Process Withdrawal Request (Approve/Paid or Reject+AutoRefund) ──
    if (action === "process_withdrawal") {
      const withdrawalId = String(body?.withdrawalId || "");
      const decision = body?.decision === "approved" ? "approved" : "rejected";
      const payoutUtr = String(body?.payoutUtr || "").trim();
      const adminNote = String(body?.adminNote || "").trim();

      // Atomically claim the pending withdrawal before refunding/marking paid
      const { data: claimedWd } = await sb
        .from("withdrawal_requests")
        .update({
          status: decision,
          payout_utr: payoutUtr || null,
          admin_note: adminNote || null,
          processed_at: new Date().toISOString(),
        })
        .eq("id", withdrawalId)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();

      if (!claimedWd) {
        const { data: existing } = await sb
          .from("withdrawal_requests")
          .select("id")
          .eq("id", withdrawalId)
          .maybeSingle();
        return NextResponse.json(
          { success: false, message: existing ? "Already processed" : "Withdrawal not found" },
          { status: existing ? 409 : 404 }
        );
      }

      if (decision === "rejected") {
        // Return held amount back to player's wallet cleanly
        await mutateUserWallet({
          walletKey: claimedWd.wallet_key,
          userId: claimedWd.user_id,
          email: claimedWd.email,
          whatsapp: claimedWd.whatsapp,
          deltaPaise: claimedWd.amount_paise,
          kind: "refund_credit",
          reference: `WD_REFUND_${claimedWd.id}`,
          note: adminNote || "Withdrawal rejected — returned to wallet",
        });
      }

      // Ensure user_wallets.total_withdrawn_paise reflects ONLY admin-approved withdrawals.
      await syncWalletApprovedWithdrawnTotal(sb, claimedWd.wallet_key);

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "process_withdrawal",
        target: withdrawalId,
        detail: { withdrawalId, decision, amountPaise: claimedWd.amount_paise, payoutUtr, adminNote },
        req,
      });

      return NextResponse.json({
        success: true,
        message:
          decision === "approved"
            ? "Withdrawal marked as Paid & Cleared!"
            : "Withdrawal rejected & balance returned to user wallet.",
      });
    }

    // ── 4. Ban / Unban User or Team ──
    if (action === "ban_user") {
      const identifier = String(body?.identifier || "").trim();
      const identifierType = String(body?.identifierType || "phone");
      const reason = String(body?.reason || "Rule violation / Prohibited item usage").trim();

      if (!identifier) {
        return NextResponse.json({ success: false, message: "Enter phone, email, or team name." }, { status: 400 });
      }

      const norm =
        identifierType === "phone"
          ? identifier.replace(/\D/g, "").slice(-10)
          : identifier.toLowerCase();

      await sb.from("banned_users").upsert(
        {
          identifier: norm,
          identifier_type: identifierType,
          reason,
          banned_by: auth.adminEmail,
          is_active: true,
        },
        { onConflict: "identifier" }
      );

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "ban_user",
        target: norm,
        detail: { identifierType, reason },
        req,
      });

      return NextResponse.json({ success: true, message: `Banned "${norm}".` });
    }

    if (action === "unban_user") {
      const banId = String(body?.banId || "");
      await sb.from("banned_users").update({ is_active: false }).eq("id", banId);

      await recordAdminAction({
        sb,
        adminEmail: auth.adminEmail,
        action: "unban_user",
        target: banId,
        detail: { banId },
        req,
      });

      return NextResponse.json({ success: true, message: "Ban lifted." });
    }

    return NextResponse.json({ success: false, message: "Unknown action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Operation failed" },
      { status: 500 }
    );
  }
}
