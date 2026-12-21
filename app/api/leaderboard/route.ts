import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { formatPlayerUsername } from "@/lib/playerId";

/**
 * Public leaderboard — GET /api/leaderboard?mode=&timeframe=
 *
 *   mode      — optional: solo | duo | squad (loose match on events.mode)
 *   timeframe — optional: week | season | all (default all)
 *
 * Primary source is the `uprising_leaderboard` RPC (supabase_ratings.sql). If the
 * ratings tables/RPC have not been created yet it falls back to `player_stats`,
 * and if even that is missing it degrades to an empty list with HTTP 200 — this
 * route never 500s on missing migrations.
 */

export type LeaderboardPlayer = {
  rank: number;
  key: string;
  handle: string;
  matches: number;
  wins: number;
  wwcd: number;
  totalKills: number;
  kd: number;
  avgPlacement: number;
  earningsPaise: number;
  pr: number | null;
  tr: number | null;
  rating: number | null;
};

export type LeaderboardPayload = {
  players: LeaderboardPlayer[];
  mode: string | null;
  timeframe: "week" | "season" | "all";
  source: "ratings" | "stats" | "none";
};

function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : null;
}

function normalizeTimeframe(raw: string | null | undefined): "week" | "season" | "all" {
  const v = (raw || "").trim().toLowerCase();
  return v === "week" || v === "season" ? v : "all";
}

function normalizeMode(raw: string | null | undefined): string | null {
  const v = (raw || "").trim().toLowerCase();
  if (!v || v === "all") return null;
  return /^[a-z0-9_-]{1,16}$/.test(v) ? v : null;
}

function handleFor(rawHandle: string | null | undefined, key: string): string {
  const name = (rawHandle || "").trim();
  if (name) return formatPlayerUsername({ squadName: name });
  const fallback = key.replace(/_/g, " ").trim();
  return fallback ? formatPlayerUsername({ squadName: fallback }) : "@player";
}

async function loadLeaderboard(opts: {
  mode?: string | null;
  timeframe?: string | null;
  limit?: number;
}): Promise<LeaderboardPayload> {
  const timeframe = normalizeTimeframe(opts.timeframe);
  const mode = normalizeMode(opts.mode);
  const limit = Math.min(200, Math.max(1, opts.limit ?? 100));

  const sb = getServiceRoleSupabase() || getAdminSupabase();
  if (!sb) return { players: [], mode, timeframe, source: "none" };

  // Preferred path: the ratings RPC (honours mode + timeframe).
  try {
    const { data, error } = await sb.rpc("uprising_leaderboard", {
      p_mode: mode,
      p_timeframe: timeframe,
      p_limit: limit,
    });
    if (!error && Array.isArray(data) && data.length > 0) {
      const players: LeaderboardPlayer[] = (data as Record<string, unknown>[]).map((r, idx) => {
        const key = String(r.player_key ?? "");
        return {
          rank: idx + 1,
          key,
          handle: handleFor(r.handle as string | null, key),
          matches: toNum(r.matches),
          wins: toNum(r.wins),
          wwcd: toNum(r.wwcd),
          totalKills: toNum(r.total_kills),
          kd: toNum(r.kd),
          avgPlacement: toNum(r.avg_placement),
          earningsPaise: toNum(r.earnings_paise),
          pr: toNullableNum(r.pr),
          tr: toNullableNum(r.tr),
          rating: toNullableNum(r.rating),
        };
      });
      return { players, mode, timeframe, source: "ratings" };
    }
  } catch {
    /* fall through to stats */
  }

  // Fallback path: no ratings yet — rank by the all-time aggregate.
  try {
    const { data, error } = await sb
      .from("player_stats")
      .select("player_key, matches, wins, wwcd, total_kills, kd, avg_placement, earnings_paise")
      .order("wins", { ascending: false })
      .order("kd", { ascending: false })
      .order("matches", { ascending: false })
      .limit(limit);
    if (!error && Array.isArray(data)) {
      const players: LeaderboardPlayer[] = (data as Record<string, unknown>[]).map((r, idx) => {
        const key = String(r.player_key ?? "");
        return {
          rank: idx + 1,
          key,
          handle: handleFor(key, key),
          matches: toNum(r.matches),
          wins: toNum(r.wins),
          wwcd: toNum(r.wwcd),
          totalKills: toNum(r.total_kills),
          kd: toNum(r.kd),
          avgPlacement: toNum(r.avg_placement),
          earningsPaise: toNum(r.earnings_paise),
          pr: null,
          tr: null,
          rating: null,
        };
      });
      return { players, mode, timeframe, source: "stats" };
    }
  } catch {
    /* fall through to empty */
  }

  return { players: [], mode, timeframe, source: "none" };
}

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "leaderboard", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const payload = await loadLeaderboard({
    mode: searchParams.get("mode"),
    timeframe: searchParams.get("timeframe"),
    limit: Number(searchParams.get("limit")) || 100,
  });

  return NextResponse.json({
    success: true,
    generatedAt: new Date().toISOString(),
    mode: payload.mode,
    timeframe: payload.timeframe,
    source: payload.source,
    players: payload.players,
  });
}
