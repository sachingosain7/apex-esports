import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAdminSupabase, getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";

/**
 * Admin Analytics — trends behind "Today at a glance".
 *
 * `ops-overview` answers "what needs me right now?" by looking at the current
 * 3:00 AM → 3:00 AM IST ops window. This route extends that exact ops-day maths
 * into a rolling window so the operator can see whether revenue, fill-rate and
 * conversion are actually trending the right way.
 *
 * All reads go through the service role (when configured). Any table that may be
 * RLS-blocked is read via `safeRows` and degrades to a null/zero instead of
 * failing the whole request — this endpoint never returns a 500 for missing data.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 14;
const MAX_DAYS = 90;

// Hard row caps keep the aggregation cheap no matter how large the tables grow.
const PAY_LIMIT = 5000;
const EVENT_LIMIT = 3000;
const REG_LIMIT = 6000;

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

/** Start (ms) of the ops day containing `nowMs` — the 3:00 AM IST boundary. */
function istOpsStartMs(nowMs: number) {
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
  return startShifted - IST_OFFSET_MS;
}

/** The ops-day label ("YYYY-MM-DD") a timestamp belongs to. */
function istOpsDayKey(ms: number) {
  const shifted = new Date(ms + IST_OFFSET_MS);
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
  const label = new Date(startShifted);
  const mm = String(label.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(label.getUTCDate()).padStart(2, "0");
  return `${label.getUTCFullYear()}-${mm}-${dd}`;
}

/** IST hour-of-day (0–23) for an ISO timestamp, or null if unparseable. */
function istHour(iso: string | null): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + IST_OFFSET_MS).getUTCHours();
}

/**
 * `withdrawal_requests`-style tables can be RLS-revoked from anon. Read through
 * this so a blocked table degrades to `null` rather than failing the request.
 */
async function safeRows<T>(
  run: () => PromiseLike<{ data: unknown; error: unknown }>
): Promise<T[] | null> {
  try {
    const { data, error } = await run();
    if (error) return null;
    return (data || []) as T[];
  } catch {
    return null;
  }
}

type PayRow = { amount_paise: number | null; created_at: string | null; status: string | null };
type EventRow = {
  id: string;
  starts_at: string | null;
  max_slots: number | null;
  filled_slots: number | null;
  archived_at: string | null;
  status: string | null;
};
type RegRow = { status: string | null; whatsapp: string | null; created_at: string | null };

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, {
    name: "admin-analytics",
    limit: 60,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const auth = await requireAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: 401 });
  }

  const sb = auth.sb;

  const daysParam = Number(req.nextUrl.searchParams.get("days"));
  const days =
    Number.isFinite(daysParam) && daysParam > 0
      ? Math.min(MAX_DAYS, Math.floor(daysParam))
      : DEFAULT_DAYS;

  const nowMs = Date.now();
  const todayStartMs = istOpsStartMs(nowMs);
  const windowStartMs = todayStartMs - (days - 1) * DAY_MS;
  const windowStartIso = new Date(windowStartMs).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  // Pre-fill every day bucket so quiet days still render as zero bars.
  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    dayKeys.push(istOpsDayKey(todayStartMs - i * DAY_MS));
  }

  const [approvedPays, windowEvents, windowRegs] = await Promise.all([
    safeRows<PayRow>(() =>
      sb
        .from("payments")
        .select("amount_paise, created_at, status")
        .eq("status", "approved")
        .gte("created_at", windowStartIso)
        .limit(PAY_LIMIT)
    ),
    safeRows<EventRow>(() =>
      sb
        .from("events")
        .select("id, starts_at, max_slots, filled_slots, archived_at, status")
        .gte("starts_at", windowStartIso)
        .lt("starts_at", nowIso)
        .limit(EVENT_LIMIT)
    ),
    safeRows<RegRow>(() =>
      sb
        .from("registrations")
        .select("status, whatsapp, amount_paise, created_at")
        .gte("created_at", windowStartIso)
        .limit(REG_LIMIT)
    ),
  ]);

  // ── Revenue by ops day (approved payments, bucketed 3AM→3AM IST) ──────────
  const revenueMap = new Map<string, number>(dayKeys.map((k) => [k, 0]));
  let revenuePaise = 0;
  for (const p of approvedPays || []) {
    if (!p.created_at) continue;
    const t = new Date(p.created_at).getTime();
    if (Number.isNaN(t)) continue;
    const key = istOpsDayKey(t);
    if (!revenueMap.has(key)) continue; // outside the rendered window
    const amt = Number(p.amount_paise) || 0;
    revenueMap.set(key, (revenueMap.get(key) || 0) + amt);
    revenuePaise += amt;
  }
  const revenueByDay = dayKeys.map((day) => ({ day, revenuePaise: revenueMap.get(day) || 0 }));

  // ── Fill rate grouped by IST start hour ───────────────────────────────────
  const slotAgg = new Map<number, { sumFillPct: number; lobbies: number }>();
  let lobbies = 0;
  let squads = 0;
  for (const e of windowEvents || []) {
    if (e.archived_at) continue;
    const hr = istHour(e.starts_at);
    if (hr === null) continue;
    const maxSlots = Number(e.max_slots) || 0;
    const filled = Number(e.filled_slots) || 0;
    const fillPct = maxSlots > 0 ? Math.min(100, Math.round((filled / maxSlots) * 100)) : 0;
    const cur = slotAgg.get(hr) || { sumFillPct: 0, lobbies: 0 };
    cur.sumFillPct += fillPct;
    cur.lobbies += 1;
    slotAgg.set(hr, cur);
    lobbies += 1;
    squads += filled;
  }
  const fillRateBySlot = Array.from(slotAgg.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hr, v]) => ({
      slot: `${String(hr).padStart(2, "0")}:00`,
      avgFillPct: v.lobbies > 0 ? Math.round(v.sumFillPct / v.lobbies) : 0,
      lobbies: v.lobbies,
    }));

  // ── Funnel / refund / repeat from the window's registrations ──────────────
  const regs = windowRegs || [];
  const booked = regs.length;
  const confirmed = regs.filter((r) => r.status === "confirmed");
  const paid = confirmed.length;

  // "Refund" is approximated from registration outcomes: a cancelled/rejected
  // booking is the registration-side mirror of a refunded order. Good enough for
  // a trend line without joining the orders table.
  const refunded = regs.filter((r) => r.status === "cancelled" || r.status === "rejected").length;
  const refundRatePct = booked > 0 ? Math.round((refunded / booked) * 1000) / 10 : 0;

  const perPlayer = new Map<string, number>();
  for (const r of confirmed) {
    const key = (r.whatsapp || "").replace(/\D/g, "").slice(-10) || "unknown";
    perPlayer.set(key, (perPlayer.get(key) || 0) + 1);
  }
  const distinctPlayers = perPlayer.size;
  const repeatPlayers = Array.from(perPlayer.values()).filter((c) => c > 1).length;
  const repeatPlayerRatePct =
    distinctPlayers > 0 ? Math.round((repeatPlayers / distinctPlayers) * 1000) / 10 : 0;

  // Revenue per paid seat. Approved payments also cover wallet top-ups, so this is
  // an upper-bound "average ticket" rather than a strict per-registration figure.
  const avgTicketPaise = paid > 0 ? Math.round(revenuePaise / paid) : 0;

  return NextResponse.json({
    success: true,
    generatedAt: new Date(nowMs).toISOString(),
    window: { startIso: windowStartIso, endIso: nowIso, days },
    usingServiceRole: auth.usingServiceRole,
    revenueByDay,
    fillRateBySlot,
    // We don't track true page "views" (there is no analytics-event table), so the
    // funnel exposes only the two stages we can actually count: booked → paid.
    funnel: { views: null as number | null, booked, paid },
    refundRatePct,
    repeatPlayerRatePct,
    totals: { revenuePaise, lobbies, squads, avgTicketPaise },
  });
}
