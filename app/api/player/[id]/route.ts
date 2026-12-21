import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { formatPlayerUsername } from "@/lib/playerId";

/**
 * Public player career profile — GET /api/player/[id]
 *
 * `id` is the player_key (URL-encoded squad handle). Aggregates come from the
 * `player_stats` table; recent results come from the `player_recent_results`
 * RPC (see supabase_player_stats.sql). Read-only and public-safe: only team
 * names, match counts and prizes cross this route — no phone numbers, emails,
 * wallet keys or any other personal data.
 *
 * Degrades gracefully: if the stats tables have not been created yet (or are
 * unreadable) the route returns 404 with { success:false } rather than a 500.
 */

export type PlayerResultRow = {
  eventId: string;
  title: string;
  mode: string | null;
  startsAt: string | null;
  status: string | null;
  teamName: string;
  matchesPlayed: number;
  kills: number;
  wwcd: number;
  finalRank: number;
  totalPoints: number;
  prizePaise: number;
};

export type PlayerProfile = {
  key: string;
  handle: string;
  matches: number;
  wins: number;
  wwcd: number;
  totalKills: number;
  avgPlacement: number;
  kd: number;
  earningsPaise: number;
  updatedAt: string | null;
  results: PlayerResultRow[];
};

/**
 * Canonical player key — mirrors public.uprising_player_key() in SQL.
 * Kept non-exported: Next.js 16 route files may only export HTTP handlers and
 * segment config, so consumers keep their own local copy of this helper.
 */
function normalizePlayerKey(raw: string): string {
  return (raw || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

function prettifyHandle(key: string): string {
  const name = key.replace(/_/g, " ").trim();
  return name ? formatPlayerUsername({ squadName: name }) : "@player";
}

async function loadPlayerProfile(key: string): Promise<PlayerProfile | null> {
  const sb = getServiceRoleSupabase() || getAdminSupabase();
  if (!sb) return null;

  let statsRow: Record<string, unknown> | null = null;
  try {
    const { data } = await sb
      .from("player_stats")
      .select("player_key, matches, wins, wwcd, total_kills, avg_placement, kd, earnings_paise, updated_at")
      .eq("player_key", key)
      .limit(1);
    statsRow = (data && data[0]) || null;
  } catch {
    statsRow = null;
  }
  if (!statsRow) return null;

  let results: PlayerResultRow[] = [];
  try {
    const { data, error } = await sb.rpc("player_recent_results", {
      p_player_key: key,
      p_limit: 20,
    });
    if (!error && Array.isArray(data)) {
      results = (data as Record<string, unknown>[]).map((r) => ({
        eventId: String(r.event_id ?? ""),
        title: String(r.title ?? "Lobby"),
        mode: (r.mode as string | null) ?? null,
        startsAt: (r.starts_at as string | null) ?? null,
        status: (r.status as string | null) ?? null,
        teamName: String(r.team_name ?? ""),
        matchesPlayed: toNum(r.matches_played),
        kills: toNum(r.kills),
        wwcd: toNum(r.wwcd),
        finalRank: toNum(r.final_rank),
        totalPoints: toNum(r.total_points),
        prizePaise: toNum(r.prize_paise),
      }));
    }
  } catch {
    results = [];
  }

  const named = results.find((r) => r.teamName.trim().length > 0);
  const handle = named ? formatPlayerUsername({ squadName: named.teamName }) : prettifyHandle(key);

  return {
    key,
    handle,
    matches: toNum(statsRow.matches),
    wins: toNum(statsRow.wins),
    wwcd: toNum(statsRow.wwcd),
    totalKills: toNum(statsRow.total_kills),
    avgPlacement: toNum(statsRow.avg_placement),
    kd: toNum(statsRow.kd),
    earningsPaise: toNum(statsRow.earnings_paise),
    updatedAt: (statsRow.updated_at as string | null) ?? null,
    results,
  };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = await enforceRateLimit(req, { name: "player-profile", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const { id } = await ctx.params;
  let rawId = id || "";
  try {
    rawId = decodeURIComponent(rawId);
  } catch {
    /* keep raw */
  }

  const key = normalizePlayerKey(rawId);
  if (!key) {
    return NextResponse.json({ success: false, message: "Player not found" }, { status: 404 });
  }

  const player = await loadPlayerProfile(key);
  if (!player) {
    return NextResponse.json({ success: false, message: "Player not found" }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    generatedAt: new Date().toISOString(),
    player,
  });
}
