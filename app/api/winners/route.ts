import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { enforceRateLimit } from "@/lib/rateLimit";

/**
 * Public "Winners wall" / Hall of Fame feed.
 *
 * Derived from the *published* standings in `points_tables`: each event's overall
 * order is rebuilt from its match rows (BGMI placement points + kills − penalties),
 * and the top few placements become "winners" cards on the homepage.
 *
 * Read-only and public-safe: this payload contains team names only — no phone
 * numbers, emails, wallet keys or any other personal data ever crosses this route.
 * If the standings table is empty, unreadable, or unparseable, it degrades to [].
 */

const WINNER_LIMIT = 12;
const POINTS_TABLE_LIMIT = 120;
const STANDINGS_PER_EVENT = 3;

type PointsRow = {
  event_id: string | null;
  match_number: number | null;
  data: unknown;
  updated_at: string | null;
};

type ScoreRow = {
  teamName?: string;
  rank?: number;
  kills?: number;
  penaltyPoints?: number;
  bonusPoints?: number;
  disqualified?: boolean;
};

type EventRow = {
  id: string;
  title: string | null;
  mode: string | null;
  starts_at: string | null;
  prize_distribution: unknown;
  top_teams: unknown;
};

type WinnerEntry = {
  eventId: string;
  eventTitle: string;
  mode: string | null;
  startsAt: string;
  winnerTeam: string;
  placement: number;
  prizePaise?: number;
};

// Mirrors getBgmiPlacePoints() in components/PointsTableTab.tsx. Inlined so this
// server route never imports a "use client" module.
function placePoints(rank: number): number {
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
    case 8:
      return 1;
    default:
      return 0;
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Rebuild the overall standings for one event from its match rows. */
function standingsFromMatches(rows: PointsRow[]): { teamName: string; total: number }[] {
  const totals = new Map<string, number>();
  const dq = new Set<string>();

  for (const row of rows) {
    const scores = Array.isArray(row.data) ? (row.data as ScoreRow[]) : [];
    for (const s of scores) {
      const name = str(s.teamName);
      if (!name) continue;
      if (s.disqualified) {
        dq.add(name);
        continue;
      }
      const pts =
        placePoints(Number(s.rank) || 0) +
        Math.max(0, Number(s.kills) || 0) -
        Math.max(0, Number(s.penaltyPoints) || 0) +
        Math.max(0, Number(s.bonusPoints) || 0);
      totals.set(name, (totals.get(name) || 0) + pts);
    }
  }

  return Array.from(totals.entries())
    .filter(([name]) => !dq.has(name))
    .map(([teamName, total]) => ({ teamName, total }))
    .sort((a, b) => b.total - a.total);
}

/** `prize_distribution` holds rupee amounts (see supabase_fix_all.sql); return paise. */
function prizeForPlacement(dist: unknown, placement: number): number | undefined {
  if (!dist || typeof dist !== "object") return undefined;
  const key = placement === 1 ? "first" : placement === 2 ? "second" : placement === 3 ? "third" : null;
  if (!key) return undefined;
  const rupees = Number((dist as Record<string, unknown>)[key]);
  if (!Number.isFinite(rupees) || rupees <= 0) return undefined;
  return Math.round(rupees * 100);
}

function topTeamsFallback(topTeams: unknown): { teamName: string; placement: number }[] {
  if (!topTeams || typeof topTeams !== "object") return [];
  const t = topTeams as Record<string, unknown>;
  const out: { teamName: string; placement: number }[] = [];
  const first = str(t.first);
  const second = str(t.second);
  const third = str(t.third);
  if (first) out.push({ teamName: first, placement: 1 });
  if (second) out.push({ teamName: second, placement: 2 });
  if (third) out.push({ teamName: third, placement: 3 });
  return out;
}

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "winners", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) {
    return NextResponse.json({ success: true, winners: [] });
  }

  const sb = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let pointsRows: PointsRow[] = [];
  try {
    const { data, error } = await sb
      .from("points_tables")
      .select("event_id, match_number, data, updated_at")
      .eq("is_published", true)
      .order("updated_at", { ascending: false })
      .limit(POINTS_TABLE_LIMIT);
    if (error) return NextResponse.json({ success: true, winners: [] });
    pointsRows = (data || []) as PointsRow[];
  } catch {
    return NextResponse.json({ success: true, winners: [] });
  }

  // Group match rows per event, preserving recency (most recently published first).
  const rowsByEvent = new Map<string, PointsRow[]>();
  for (const row of pointsRows) {
    if (!row.event_id) continue;
    const list = rowsByEvent.get(row.event_id) || [];
    list.push(row);
    rowsByEvent.set(row.event_id, list);
  }
  if (rowsByEvent.size === 0) {
    return NextResponse.json({ success: true, winners: [] });
  }

  const eventIds = Array.from(rowsByEvent.keys());

  let eventMap = new Map<string, EventRow>();
  try {
    const { data, error } = await sb
      .from("events")
      .select("id, title, mode, starts_at, prize_distribution, top_teams")
      .in("id", eventIds)
      .limit(60);
    if (error) return NextResponse.json({ success: true, winners: [] });
    eventMap = new Map(((data || []) as EventRow[]).map((e) => [e.id, e]));
  } catch {
    return NextResponse.json({ success: true, winners: [] });
  }

  const winners: WinnerEntry[] = [];
  for (const eventId of eventIds) {
    if (winners.length >= WINNER_LIMIT) break;
    const event = eventMap.get(eventId);
    if (!event) continue;

    const standings = standingsFromMatches(rowsByEvent.get(eventId) || []);
    let placements: { teamName: string; placement: number }[];
    if (standings.length > 0) {
      placements = standings
        .slice(0, STANDINGS_PER_EVENT)
        .map((s, idx) => ({ teamName: s.teamName, placement: idx + 1 }));
    } else {
      // Standings JSON empty — fall back to the event's published top teams.
      placements = topTeamsFallback(event.top_teams);
    }
    if (placements.length === 0) continue;

    for (const p of placements) {
      if (winners.length >= WINNER_LIMIT) break;
      const entry: WinnerEntry = {
        eventId,
        eventTitle: str(event.title) || "Lobby",
        mode: event.mode || null,
        startsAt: event.starts_at || "",
        winnerTeam: p.teamName,
        placement: p.placement,
      };
      const prizePaise = prizeForPlacement(event.prize_distribution, p.placement);
      if (prizePaise !== undefined) entry.prizePaise = prizePaise;
      winners.push(entry);
    }
  }

  return NextResponse.json({
    success: true,
    generatedAt: new Date().toISOString(),
    winners,
  });
}
