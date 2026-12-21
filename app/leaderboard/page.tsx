import type { Metadata } from "next";
import { ORG_NAME, SITE_URL } from "@/lib/config";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { formatPlayerUsername } from "@/lib/playerId";
import type { LeaderboardPayload, LeaderboardPlayer } from "@/app/api/leaderboard/route";
import { LeaderboardView } from "./LeaderboardView";

// Local copy of the loader helpers. Next.js 16 route files may only export HTTP
// handlers, so this page keeps its own copy of the shared read logic (types are
// still imported type-only from the route module).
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

// Rankings move as results publish — refresh hourly without a redeploy.
export const revalidate = 60;

export const metadata: Metadata = {
  title: `Leaderboard · ${ORG_NAME}`,
  description: `Official ${ORG_NAME} BGMI scrim leaderboard — top squads ranked by PR/TR with match counts, WWCD, K/D and earnings.`,
  alternates: { canonical: "/leaderboard" },
  openGraph: {
    title: `Leaderboard · ${ORG_NAME}`,
    description: `Top BGMI squads ranked by PR/TR — official ${ORG_NAME} ladder.`,
    url: `${SITE_URL}/leaderboard`,
    siteName: ORG_NAME,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: `Leaderboard · ${ORG_NAME}`,
    description: `Top BGMI squads ranked by PR/TR — official ${ORG_NAME} ladder.`,
  },
};

export default async function LeaderboardPage() {
  const initial = await loadLeaderboard({ timeframe: "all", limit: 100 });
  return <LeaderboardView initial={initial} />;
}
