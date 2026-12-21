import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  getAdminSupabase,
  getServiceRoleSupabase,
  mutateUserWallet,
  resolveWalletKey,
} from "@/lib/cashfreeServer";
import { recordAdminAction } from "@/lib/auditLog";
import { enforceRateLimit } from "@/lib/rateLimit";
import { pushNotificationSafely } from "@/lib/notifications";

// ─────────────────────────────────────────────────────────────────────────────
// Phase 3.1 — Automated points → prize payout (approval-gated)
//
//   GET  ?eventId=      Preview only: load published standings, compute each
//                       winning placement's prize, and flag already-paid winners.
//   POST                Approve & pay: credit winners via the atomic
//                       mutateUserWallet (wallet_apply RPC) and record each
//                       payout idempotently. Safe to call twice.
//
// Money moves ONLY through mutateUserWallet — never a read-modify-write on balances.
// ─────────────────────────────────────────────────────────────────────────────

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

function statusForError(error: string): number {
  return error.startsWith("Forbidden") ? 403 : 401;
}

// ── Prize math: ported verbatim from calculateDefaultPrizes() in app/admin/page.tsx ──
function calculateDefaultPrizes(totalRupees: number) {
  if (totalRupees <= 0) return { first: 0, second: 0, third: 0, fourth: 0 };
  if (totalRupees === 600) {
    return { first: 350, second: 150, third: 70, fourth: 30 };
  }
  if (totalRupees === 1000) {
    return { first: 550, second: 250, third: 130, fourth: 70 };
  }
  if (totalRupees === 1200) {
    return { first: 650, second: 320, third: 150, fourth: 80 };
  }
  if (totalRupees === 1500) {
    return { first: 800, second: 400, third: 200, fourth: 100 };
  }
  if (totalRupees === 20000) {
    return { first: 10000, second: 5000, third: 3000, fourth: 2000 };
  }
  const first = Math.round(totalRupees * 0.55);
  const second = Math.round(totalRupees * 0.25);
  const third = Math.round(totalRupees * 0.12);
  const fourth = Math.max(0, totalRupees - first - second - third);
  return { first, second, third, fourth };
}

// ── BGIS placement points: ported from components/PointsTableTab.tsx ──
function getBgmiPlacePoints(rank: number): number {
  switch (rank) {
    case 1:
      return 10;
    case 2:
      return 6;
    case 3:
      return 5;
    case 4:
      return 4;
    case 5:
      return 3;
    case 6:
      return 2;
    case 7:
      return 1;
    case 8:
      return 1;
    default:
      return 0;
  }
}

type TeamMatchScore = {
  slotNumber?: number;
  teamName: string;
  rank: number;
  kills: number;
  penaltyPoints?: number;
  bonusPoints?: number;
  disqualified?: boolean;
};

type Standing = {
  teamName: string;
  disqualified: boolean;
  wwcd: number;
  placementPoints: number;
  killPoints: number;
  totalPoints: number;
};

// ── Overall standings: ported from app/results/[eventId]/ResultsView.tsx ──
function computeStandings(matches: TeamMatchScore[][]): Standing[] {
  const map: Record<string, Standing & { penaltyPoints: number }> = {};

  for (const scores of matches) {
    for (const s of scores) {
      const name = s.teamName?.trim();
      if (!name) continue;
      if (!map[name]) {
        map[name] = {
          teamName: name,
          disqualified: false,
          wwcd: 0,
          placementPoints: 0,
          killPoints: 0,
          totalPoints: 0,
          penaltyPoints: 0,
        };
      }
      const isDq = Boolean(s.disqualified);
      const placePts = isDq ? 0 : getBgmiPlacePoints(s.rank);
      const killPts = isDq ? 0 : Math.max(0, s.kills || 0);
      const penPts = Math.max(0, Number(s.penaltyPoints) || 0);
      const bonPts = Math.max(0, Number(s.bonusPoints) || 0);

      if (!isDq && s.rank === 1) map[name].wwcd += 1;
      map[name].placementPoints += placePts;
      map[name].killPoints += killPts;
      map[name].penaltyPoints += penPts;
      if (isDq) map[name].disqualified = true;
      map[name].totalPoints += placePts + killPts - penPts + bonPts;
    }
  }

  const list: Standing[] = Object.values(map).map((t) => ({
    teamName: t.teamName,
    disqualified: t.disqualified,
    wwcd: t.wwcd,
    placementPoints: t.placementPoints,
    killPoints: t.killPoints,
    totalPoints: t.disqualified ? -t.penaltyPoints : t.totalPoints,
  }));

  list.sort((a, b) => {
    if (a.disqualified !== b.disqualified) return a.disqualified ? 1 : -1;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.wwcd !== a.wwcd) return b.wwcd - a.wwcd;
    if (b.placementPoints !== a.placementPoints) return b.placementPoints - a.placementPoints;
    return b.killPoints - a.killPoints;
  });

  return list;
}

type ReviewRow = {
  placement: number;
  teamName: string;
  playerKey: string | null;
  whatsapp: string;
  prizePaise: number;
  alreadyPaid: boolean;
  paidAt: string | null;
};

type Review = {
  event: { id: string; title: string; prize_pool_paise: number | null } | null;
  review: ReviewRow[];
  totalPaise: number;
  unpaidPaise: number;
  standingsReady: boolean;
};

// Builds the approve-gated review list: published standings → winning placements
// ← computeStandings + calculateDefaultPrizes, cross-referenced with registrations
// (for wallet resolution) and prize_payouts (for already-paid detection).
async function buildReview(sb: SupabaseClient, eventId: string): Promise<Review> {
  const { data: ev } = await sb
    .from("events")
    .select("id, title, prize_pool_paise, prize_distribution")
    .eq("id", eventId)
    .maybeSingle();

  if (!ev) {
    return { event: null, review: [], totalPaise: 0, unpaidPaise: 0, standingsReady: false };
  }

  const { data: tables } = await sb
    .from("points_tables")
    .select("match_number, data")
    .eq("event_id", eventId)
    .eq("is_published", true);

  const matches: TeamMatchScore[][] = [];
  for (const t of tables || []) {
    if (Array.isArray(t.data)) matches.push(t.data as TeamMatchScore[]);
  }

  const standings = computeStandings(matches).filter((s) => !s.disqualified);

  const poolRupees = Math.round(Number(ev.prize_pool_paise || 0) / 100);
  const dist = (
    ev.prize_distribution && typeof ev.prize_distribution === "object"
      ? ev.prize_distribution
      : calculateDefaultPrizes(poolRupees)
  ) as Record<string, unknown>;

  const prizeRupees: Record<number, number> = {
    1: Number(dist.first) || 0,
    2: Number(dist.second) || 0,
    3: Number(dist.third) || 0,
    4: Number(dist.fourth) || 0,
  };

  // Registrations carry the whatsapp / user_id needed to resolve each winner's wallet.
  const regMap = new Map<string, { whatsapp: string; userId: string }>();
  const { data: regs } = await sb
    .from("registrations")
    .select("team_name, whatsapp, user_id")
    .eq("event_id", eventId);
  for (const r of regs || []) {
    const key = String(r.team_name || "").trim().toLowerCase();
    if (key && !regMap.has(key)) {
      regMap.set(key, {
        whatsapp: String(r.whatsapp || "").replace(/\D/g, "").slice(-10),
        userId: r.user_id ? String(r.user_id) : "",
      });
    }
  }

  // Existing payouts → mark winners already paid (idempotent review).
  const paidKeys = new Set<string>();
  const paidAtMap = new Map<string, string>();
  try {
    const { data: existing } = await sb
      .from("prize_payouts")
      .select("placement, team_name, status, created_at")
      .eq("event_id", eventId);
    for (const p of existing || []) {
      if (p.status === "paid") {
        const k = `${String(p.team_name || "").trim().toLowerCase()}|${Number(p.placement)}`;
        paidKeys.add(k);
        paidAtMap.set(k, String(p.created_at || ""));
      }
    }
  } catch {}

  const review: ReviewRow[] = [];
  for (let placement = 1; placement <= 4; placement++) {
    const standing = standings[placement - 1];
    if (!standing) break;
    const prizePaise = Math.round((prizeRupees[placement] || 0) * 100);
    if (prizePaise <= 0) continue;

    const norm = standing.teamName.trim().toLowerCase();
    const reg = regMap.get(norm);
    const walletKey = resolveWalletKey({ userId: reg?.userId, whatsapp: reg?.whatsapp });
    const k = `${norm}|${placement}`;

    review.push({
      placement,
      teamName: standing.teamName,
      playerKey: walletKey,
      whatsapp: reg?.whatsapp || "",
      prizePaise,
      alreadyPaid: paidKeys.has(k),
      paidAt: paidAtMap.get(k) || null,
    });
  }

  const totalPaise = review.reduce((sum, r) => sum + r.prizePaise, 0);
  const unpaidPaise = review.filter((r) => !r.alreadyPaid).reduce((sum, r) => sum + r.prizePaise, 0);

  return {
    event: {
      id: String(ev.id),
      title: String(ev.title || ""),
      prize_pool_paise: ev.prize_pool_paise ?? null,
    },
    review,
    totalPaise,
    unpaidPaise,
    standingsReady: standings.length > 0,
  };
}

type PayoutTarget = {
  placement: number;
  teamName: string;
  walletKey: string | null;
  whatsapp: string;
  amountPaise: number;
};

type PayoutResult = {
  placement: number;
  teamName: string;
  playerKey: string | null;
  amountPaise: number;
  status: "paid" | "already_paid" | "failed";
  reference?: string;
  balancePaise?: number;
  message?: string;
};

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "distribute-prizes", limit: 40, windowMs: 60_000 });
  if (limited) return limited;

  const auth = await requireAdminCaller(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: statusForError(auth.error) });
  }

  const eventId = (new URL(req.url).searchParams.get("eventId") || "").trim();
  if (!eventId) {
    return NextResponse.json({ success: false, message: "eventId is required" }, { status: 400 });
  }

  const { event, review, totalPaise, unpaidPaise, standingsReady } = await buildReview(auth.sb, eventId);
  if (!event) {
    return NextResponse.json({ success: false, message: "Event not found" }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    eventId,
    event: {
      id: event.id,
      title: event.title,
      prizePoolPaise: Number(event.prize_pool_paise || 0),
    },
    standingsReady,
    // Preview only — nothing is credited here.
    payouts: review,
    totalPaise,
    unpaidPaise,
  });
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "distribute-prizes", limit: 20, windowMs: 60_000 });
  if (limited) return limited;

  const auth = await requireAdminCaller(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.error }, { status: statusForError(auth.error) });
  }

  const sb = auth.sb;
  try {
    const body = await req.json();
    const eventId = String(body?.eventId || "").trim();
    if (!eventId) {
      return NextResponse.json({ success: false, message: "eventId is required" }, { status: 400 });
    }

    // Resolve the list of winners to pay.
    let targets: PayoutTarget[] = [];

    if (body?.confirmAll) {
      // "Pay all computed" — recompute the same review server-side (no client trust).
      const { event, review } = await buildReview(sb, eventId);
      if (!event) {
        return NextResponse.json({ success: false, message: "Event not found" }, { status: 404 });
      }
      targets = review.map((r) => ({
        placement: r.placement,
        teamName: r.teamName,
        walletKey: r.playerKey,
        whatsapp: r.whatsapp,
        amountPaise: r.prizePaise,
      }));
    } else if (Array.isArray(body?.payouts)) {
      const { data: regs } = await sb
        .from("registrations")
        .select("team_name, whatsapp, user_id")
        .eq("event_id", eventId);
      const regMap = new Map<string, { whatsapp: string; userId: string }>();
      for (const r of regs || []) {
        const key = String(r.team_name || "").trim().toLowerCase();
        if (key && !regMap.has(key)) {
          regMap.set(key, {
            whatsapp: String(r.whatsapp || "").replace(/\D/g, "").slice(-10),
            userId: r.user_id ? String(r.user_id) : "",
          });
        }
      }

      targets = (body.payouts as Array<Record<string, unknown>>).map((p) => {
        const placement = Number(p?.placement) || 0;
        const teamName = String(p?.teamName || "").trim();
        const reg = regMap.get(teamName.toLowerCase());
        const whatsapp = String(p?.whatsapp || reg?.whatsapp || "").replace(/\D/g, "").slice(-10);
        const providedKey = p?.playerKey ? String(p.playerKey) : null;
        const walletKey = providedKey || resolveWalletKey({ userId: reg?.userId, whatsapp });
        const amountPaise = Math.max(0, Math.round(Number(p?.amountPaise) || 0));
        return { placement, teamName, walletKey, whatsapp, amountPaise };
      });
    } else {
      return NextResponse.json(
        { success: false, message: "Provide payouts[] or confirmAll: true" },
        { status: 400 }
      );
    }

    const results: PayoutResult[] = [];
    let paid = 0;
    let alreadyPaid = 0;
    let failed = 0;
    let totalCreditedPaise = 0;

    for (const t of targets) {
      if (!t.placement || !t.teamName) {
        failed += 1;
        results.push({
          placement: t.placement,
          teamName: t.teamName || "(unknown)",
          playerKey: t.walletKey,
          amountPaise: t.amountPaise,
          status: "failed",
          message: "Missing placement or team name",
        });
        continue;
      }

      if (t.amountPaise <= 0) continue; // nothing owed at this placement

      if (!t.walletKey) {
        failed += 1;
        results.push({
          placement: t.placement,
          teamName: t.teamName,
          playerKey: null,
          amountPaise: t.amountPaise,
          status: "failed",
          message: "Could not resolve a player wallet for this winner",
        });
        continue;
      }

      // Idempotency pre-check: this (event, team, placement) already paid?
      const { data: existing } = await sb
        .from("prize_payouts")
        .select("id, status")
        .eq("event_id", eventId)
        .eq("team_name", t.teamName)
        .eq("placement", t.placement)
        .maybeSingle();

      if (existing && existing.status === "paid") {
        alreadyPaid += 1;
        results.push({
          placement: t.placement,
          teamName: t.teamName,
          playerKey: t.walletKey,
          amountPaise: t.amountPaise,
          status: "already_paid",
          message: "Already paid",
        });
        continue;
      }

      const reference = `PRIZE_${eventId}_${t.placement}`;

      try {
        // Money moves ONLY through the atomic wallet_apply RPC (idempotent on
        // wallet_key + kind + reference, so a retried double-click never double-pays).
        const res = await mutateUserWallet({
          walletKey: t.walletKey,
          whatsapp: t.whatsapp || undefined,
          deltaPaise: t.amountPaise,
          kind: "prize_credit",
          reference,
          note: `Prize payout — placement #${t.placement} (by ${auth.adminEmail})`,
        });

        if (res.duplicate) {
          // wallet_apply already applied this reference (previous crashed attempt) —
          // backfill the payout row and report as already paid.
          await sb
            .from("prize_payouts")
            .upsert(
              {
                event_id: eventId,
                placement: t.placement,
                team_name: t.teamName,
                player_key: t.walletKey,
                amount_paise: t.amountPaise,
                status: "paid",
                reference,
                paid_by: auth.adminEmail,
              },
              { onConflict: "event_id,team_name,placement", ignoreDuplicates: true }
            );
          alreadyPaid += 1;
          results.push({
            placement: t.placement,
            teamName: t.teamName,
            playerKey: t.walletKey,
            amountPaise: t.amountPaise,
            status: "already_paid",
            message: "Already credited (idempotent)",
          });
          continue;
        }

        const { error: insErr } = await sb.from("prize_payouts").insert({
          event_id: eventId,
          placement: t.placement,
          team_name: t.teamName,
          player_key: t.walletKey,
          amount_paise: t.amountPaise,
          status: "paid",
          reference,
          paid_by: auth.adminEmail,
        });

        if (insErr && (insErr as { code?: string }).code === "23505") {
          alreadyPaid += 1;
          results.push({
            placement: t.placement,
            teamName: t.teamName,
            playerKey: t.walletKey,
            amountPaise: t.amountPaise,
            status: "already_paid",
            message: "Already paid",
          });
          continue;
        }

        await recordAdminAction({
          sb,
          adminEmail: auth.adminEmail,
          action: "distribute_prize",
          target: `${eventId}:${t.teamName}:${t.placement}`,
          detail: {
            eventId,
            placement: t.placement,
            teamName: t.teamName,
            walletKey: t.walletKey,
            amountPaise: t.amountPaise,
            reference,
            balancePaise: res.balancePaise,
          },
          req,
        });

        await pushNotificationSafely(sb, {
          audience: "user",
          recipient_key: t.walletKey,
          recipient_id: t.walletKey.startsWith("u:") ? t.walletKey.slice(2) : null,
          category: "wallet",
          kind: "payout_received",
          title: `🏆 Prize Payout Credited · ₹${Math.round(t.amountPaise / 100)}`,
          body: `Congrats Team ${t.teamName}! Placement #${t.placement} prize (₹${Math.round(
            t.amountPaise / 100
          )}) has been credited to your Uprising Wallet.`,
          href: "/profile",
          event_id: eventId,
          priority: "high",
          requires_action: false,
          meta: { placement: t.placement, team: t.teamName, amountPaise: t.amountPaise },
          dedupe_key: `prize_payout:${eventId}:${t.teamName}:${t.placement}`,
        });

        paid += 1;
        totalCreditedPaise += t.amountPaise;
        results.push({
          placement: t.placement,
          teamName: t.teamName,
          playerKey: t.walletKey,
          amountPaise: t.amountPaise,
          status: "paid",
          reference,
          balancePaise: res.balancePaise,
        });
      } catch (err) {
        failed += 1;
        results.push({
          placement: t.placement,
          teamName: t.teamName,
          playerKey: t.walletKey,
          amountPaise: t.amountPaise,
          status: "failed",
          message: err instanceof Error ? err.message : "Payout failed",
        });
      }
    }

    return NextResponse.json({
      success: true,
      eventId,
      paid,
      alreadyPaid,
      failed,
      totalCreditedPaise,
      results,
      message: `Paid ${paid} winner(s)${alreadyPaid ? `, ${alreadyPaid} already paid` : ""}${
        failed ? `, ${failed} failed` : ""
      }.`,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Operation failed" },
      { status: 500 }
    );
  }
}
