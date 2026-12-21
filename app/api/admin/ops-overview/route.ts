import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAdminSupabase, getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";

/**
 * Daily Ops Overview — one cheap, admin-only snapshot of "today" so the operator
 * doesn't have to open five tabs to find out what actually needs action.
 *
 * "Today" is the 3:00 AM → 3:00 AM IST window, matching the daily scrim lifecycle
 * in lib/lobbyLifecycle.ts. That window math is inlined on purpose: this is a server
 * route, and lib/lobbyLifecycle.ts imports the browser Supabase client.
 *
 * Every read goes through the service role, so this keeps working once RLS on
 * events/registrations/payments is tightened.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STARTING_SOON_MS = 45 * 60 * 1000;
const EXPIRING_SOON_MS = 30 * 60 * 1000;

function istOpsWindow(nowMs: number) {
  const shifted = new Date(nowMs + IST_OFFSET_MS);
  const today3am = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    3,
    0,
    0,
    0
  );
  const startShifted = shifted.getUTCHours() < 3 ? today3am - DAY_MS : today3am;
  const startMs = startShifted - IST_OFFSET_MS;
  return { startMs, endMs: startMs + DAY_MS };
}

async function requireAdmin(req: NextRequest) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return { ok: false as const, error: "Unauthorized: missing admin token" };
  }

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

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

  return { ok: true as const, sb, usingServiceRole: Boolean(getServiceRoleSupabase()) };
}

type EventRow = {
  id: string;
  kind: string | null;
  title: string;
  mode: string | null;
  starts_at: string;
  status: string;
  max_slots: number | null;
  filled_slots: number | null;
  entry_fee_paise: number | null;
  room_id: string | null;
  whatsapp_group_link: string | null;
  archived_at: string | null;
};

type PayRow = {
  utr: string | null;
  order_id: string | null;
  amount_paise: number | null;
  status: string | null;
  created_at: string | null;
};

/**
 * withdrawal_requests / banned_users have RLS revoked from anon, so they only read
 * when the service-role key is configured. Degrade to null instead of failing the
 * whole dashboard.
 */
async function safeAmountCount(
  run: () => PromiseLike<{ data: unknown; error: unknown }>
): Promise<{ count: number; paise: number } | null> {
  try {
    const { data, error } = await run();
    if (error) return null;
    const rows = (data || []) as { amount_paise?: number | null }[];
    return {
      count: rows.length,
      paise: rows.reduce((sum, r) => sum + (Number(r.amount_paise) || 0), 0),
    };
  } catch {
    return null;
  }
}

const EVENT_COLUMNS =
  "id, kind, title, mode, starts_at, status, max_slots, filled_slots, entry_fee_paise, room_id, whatsapp_group_link, archived_at";

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "admin-ops-overview", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const auth = await requireAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: 401 });
  }

  const sb = auth.sb;
  const nowMs = Date.now();
  const { startMs, endMs } = istOpsWindow(nowMs);
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const [dayEventsRes, liveEventsRes, pendingPaysRes, approvedPaysRes, pendingOrdersRes, regsTodayRes] =
    await Promise.all([
      // Today's window is filtered in SQL: without it the row limit would silently
      // start dropping today's lobbies once the events table grows.
      sb
        .from("events")
        .select(EVENT_COLUMNS)
        .gte("starts_at", startIso)
        .lt("starts_at", endIso)
        .limit(500),
      // A lobby from the previous ops window can still be live just past 3 AM IST.
      sb.from("events").select(EVENT_COLUMNS).eq("status", "live").limit(100),
      sb
        .from("payments")
        .select("utr, order_id, amount_paise, status, created_at")
        .eq("status", "pending_verification")
        .limit(1000),
      sb
        .from("payments")
        .select("utr, order_id, amount_paise, status, created_at")
        .eq("status", "approved")
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .limit(2000),
      sb
        .from("orders")
        .select("id, whatsapp, total_paise, status, expires_at, created_at")
        .eq("status", "pending")
        .gte("created_at", startIso)
        .limit(1000),
      sb
        .from("registrations")
        .select("id, order_id, event_id, team_name, whatsapp, status, amount_paise, created_at")
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .limit(3000),
    ]);

  const withdrawals = await safeAmountCount(() =>
    sb.from("withdrawal_requests").select("id, amount_paise").eq("status", "pending").limit(500)
  );
  const activeBans = await safeAmountCount(() =>
    sb.from("banned_users").select("id").eq("is_active", true).limit(500)
  );

  // Today's lobbies plus anything still live from the previous window, deduped.
  const eventsById = new Map<string, EventRow>();
  for (const e of [...((dayEventsRes.data || []) as EventRow[]), ...((liveEventsRes.data || []) as EventRow[])]) {
    eventsById.set(e.id, e);
  }
  const allEvents = Array.from(eventsById.values());
  const pendingPays = (pendingPaysRes.data || []) as PayRow[];
  const approvedToday = (approvedPaysRes.data || []) as PayRow[];
  const pendingOrders = pendingOrdersRes.data || [];
  const regsToday = regsTodayRes.data || [];

  // Only today's lobbies (plus anything currently live) belong on the ops screen.
  const todaysLobbies = allEvents
    .filter((e) => {
      if (e.archived_at) return false;
      const t = e.starts_at ? new Date(e.starts_at).getTime() : NaN;
      if (Number.isNaN(t)) return false;
      return (t >= startMs && t < endMs) || e.status === "live";
    })
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  const lobbyIds = new Set(todaysLobbies.map((e) => e.id));

  // Map each order to the lobbies it paid for so pending UTRs can be attributed
  // to a specific lobby in the attention list.
  const orderIds = Array.from(
    new Set(
      [...pendingPays, ...approvedToday]
        .map((p) => p.order_id)
        .filter((v): v is string => Boolean(v))
    )
  );

  const orderToEventIds = new Map<string, string[]>();
  if (orderIds.length > 0) {
    const { data: regForOrders } = await sb
      .from("registrations")
      .select("order_id, event_id")
      .in("order_id", orderIds)
      .limit(3000);
    for (const r of regForOrders || []) {
      const key = String(r.order_id);
      const list = orderToEventIds.get(key) || [];
      if (r.event_id) list.push(String(r.event_id));
      orderToEventIds.set(key, list);
    }
  }

  const pendingByLobby = new Map<string, { count: number; paise: number }>();
  let unattributedPending = 0;
  for (const p of pendingPays) {
    const ids = (p.order_id && orderToEventIds.get(String(p.order_id))) || [];
    const inTodays = ids.filter((id) => lobbyIds.has(id));
    if (inTodays.length === 0) {
      unattributedPending += 1;
      continue;
    }
    for (const id of inTodays) {
      const cur = pendingByLobby.get(id) || { count: 0, paise: 0 };
      cur.count += 1;
      cur.paise += Number(p.amount_paise) || 0;
      pendingByLobby.set(id, cur);
    }
  }

  const confirmedToday = regsToday.filter((r) => r.status === "confirmed");

  const lobbies = todaysLobbies.map((e) => {
    const startMsLobby = new Date(e.starts_at).getTime();
    const maxSlots = Number(e.max_slots) || 0;
    const filled = Number(e.filled_slots) || 0;
    const confirmedCount = confirmedToday.filter((r) => r.event_id === e.id).length;
    const pending = pendingByLobby.get(e.id) || { count: 0, paise: 0 };
    const hasStarted = nowMs >= startMsLobby;
    return {
      id: e.id,
      title: e.title,
      kind: e.kind || "scrim",
      mode: e.mode,
      status: e.status,
      startsAt: e.starts_at,
      startsInMs: startMsLobby - nowMs,
      filledSlots: filled,
      maxSlots,
      fillPct: maxSlots > 0 ? Math.round((filled / maxSlots) * 100) : 0,
      confirmedTeams: confirmedCount,
      idpReleased: Boolean(e.room_id && String(e.room_id).trim()),
      whatsappGroupSet: Boolean(e.whatsapp_group_link && String(e.whatsapp_group_link).trim()),
      pendingPayments: pending.count,
      pendingPaise: pending.paise,
      // A started lobby with confirmed teams but no room ID is the one thing that
      // blocks players from actually playing — surface it loudly.
      awaitingIdp: hasStarted && confirmedCount > 0 && !(e.room_id && String(e.room_id).trim()),
    };
  });

  const startingSoon = lobbies
    .filter((l) => l.startsInMs > 0 && l.startsInMs <= STARTING_SOON_MS)
    .map((l) => ({ id: l.id, title: l.title, startsInMs: l.startsInMs, idpReleased: l.idpReleased, filledSlots: l.filledSlots, maxSlots: l.maxSlots }));

  const ordersExpiringSoon = pendingOrders.filter((o) => {
    if (!o.expires_at) return false;
    const t = new Date(o.expires_at).getTime();
    return !Number.isNaN(t) && t > nowMs && t - nowMs <= EXPIRING_SOON_MS;
  });

  const awaitingIdpLobbies = lobbies.filter((l) => l.awaitingIdp);
  const pendingPaise = pendingPays.reduce((s, p) => s + (Number(p.amount_paise) || 0), 0);
  const revenueTodayPaise = approvedToday.reduce((s, p) => s + (Number(p.amount_paise) || 0), 0);
  const seatsOfferedToday = lobbies.reduce((s, l) => s + l.maxSlots, 0);
  const squadsToday = lobbies.reduce((s, l) => s + l.filledSlots, 0);

  const attention: {
    key: string;
    severity: "critical" | "warning" | "info";
    title: string;
    detail: string;
    actionTab: string;
    actionLobbyId?: string;
  }[] = [];

  if (awaitingIdpLobbies.length > 0) {
    attention.push({
      key: "awaiting_idp",
      severity: "critical",
      title: `${awaitingIdpLobbies.length} lobby${awaitingIdpLobbies.length > 1 ? "s" : ""} started without a Room ID`,
      detail: awaitingIdpLobbies
        .slice(0, 3)
        .map((l) => l.title)
        .join(" · "),
      actionTab: "lobbies",
    });
  }

  if (pendingPays.length > 0) {
    attention.push({
      key: "pending_utr",
      severity: "warning",
      title: `${pendingPays.length} payment${pendingPays.length > 1 ? "s" : ""} awaiting UTR approval`,
      detail: `₹${(pendingPaise / 100).toLocaleString("en-IN")} held until verified${
        unattributedPending > 0 ? ` · ${unattributedPending} not linked to a lobby` : ""
      }`,
      actionTab: "payments",
    });
  }

  if (withdrawals && withdrawals.count > 0) {
    attention.push({
      key: "withdrawals",
      severity: "warning",
      title: `${withdrawals.count} withdrawal${withdrawals.count > 1 ? "s" : ""} pending payout`,
      detail: `₹${(withdrawals.paise / 100).toLocaleString("en-IN")} owed to players`,
      actionTab: "users_wallet",
    });
  }

  if (awaitingIdpLobbies.length === 0) {
    const missingIdpUpcoming = lobbies.filter((l) => !l.idpReleased && l.startsInMs > 0);
    if (missingIdpUpcoming.length > 0) {
      attention.push({
        key: "idp_missing_upcoming",
        severity: "info",
        title: `${missingIdpUpcoming.length} upcoming lobby${missingIdpUpcoming.length > 1 ? "s" : ""} without a Room ID`,
        detail: missingIdpUpcoming
          .slice(0, 3)
          .map((l) => l.title)
          .join(" · "),
        actionTab: "lobbies",
      });
    }
  }

  if (ordersExpiringSoon.length > 0) {
    attention.push({
      key: "orders_expiring",
      severity: "info",
      title: `${ordersExpiringSoon.length} unpaid booking${ordersExpiringSoon.length > 1 ? "s" : ""} expiring within 30 min`,
      detail: "Seats will be released back to the lobby automatically.",
      actionTab: "payments",
    });
  }

  return NextResponse.json({
    success: true,
    generatedAt: new Date(nowMs).toISOString(),
    window: { startIso, endIso },
    usingServiceRole: auth.usingServiceRole,
    totals: {
      lobbiesToday: lobbies.length,
      lobbiesLive: lobbies.filter((l) => l.status === "live").length,
      squadsToday,
      seatsOfferedToday,
      revenueTodayPaise,
      paymentsPendingCount: pendingPays.length,
      paymentsPendingPaise: pendingPaise,
      unattributedPending,
      withdrawalsPendingCount: withdrawals?.count ?? null,
      withdrawalsPendingPaise: withdrawals?.paise ?? null,
      activeBans: activeBans?.count ?? null,
      unpaidOrders: pendingOrders.length,
      ordersExpiringSoon: ordersExpiringSoon.length,
      awaitingIdpLobbies: awaitingIdpLobbies.length,
    },
    attention,
    startingSoon,
    lobbies,
  });
}
