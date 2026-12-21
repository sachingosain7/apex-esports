import { ImageResponse } from "next/og";
import { ORG_NAME, SITE_DOMAIN } from "@/lib/config";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { formatPlayerUsername } from "@/lib/playerId";
import type { PlayerProfile } from "@/app/api/player/[id]/route";

// Local copy of the loader helpers. Next.js 16 route files may only export HTTP
// handlers, so this OG route keeps its own copy of the shared read logic.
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

  let results: PlayerProfile["results"] = [];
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
  const fallbackName = key.replace(/_/g, " ").trim();
  const handle = named
    ? formatPlayerUsername({ squadName: named.teamName })
    : fallbackName
      ? formatPlayerUsername({ squadName: fallbackName })
      : "@player";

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

export const alt = `BGMI scrim player career card by ${ORG_NAME}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = normalizePlayerKey(decodeId(id || ""));
  const player = key ? await loadPlayerProfile(key) : null;

  const handle = player?.handle || "@player";
  const matches = player?.matches ?? 0;
  const kd = (player?.kd ?? 0).toFixed(1);
  const earned = `₹${Math.round((player?.earningsPaise ?? 0) / 100).toLocaleString("en-IN")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "70px 72px",
          background: "linear-gradient(135deg, #06070B 0%, #0A1128 55%, #141f3d 100%)",
          fontFamily: "sans-serif",
        }}
      >
        {/* Top bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ display: "flex", width: 18, height: 18, background: "#FFB800", borderRadius: 5, marginRight: 14 }} />
            <div style={{ display: "flex", color: "#FFFFFF", fontSize: 26, fontWeight: 900, letterSpacing: 4 }}>
              {ORG_NAME.toUpperCase()}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              color: "#FFB800",
              fontSize: 20,
              fontWeight: 900,
              letterSpacing: 5,
              border: "2px solid rgba(255,184,0,0.45)",
              borderRadius: 999,
              padding: "8px 22px",
            }}
          >
            PLAYER CAREER
          </div>
        </div>

        {/* Handle + headline stat */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              color: "#FFFFFF",
              fontSize: 78,
              fontWeight: 900,
              lineHeight: 1.08,
              maxWidth: 1000,
            }}
          >
            {handle.length > 26 ? `${handle.slice(0, 25)}…` : handle}
          </div>
          <div style={{ display: "flex", color: "#94a3b8", fontSize: 30, fontWeight: 700, marginTop: 16 }}>
            {`${matches} matches · ${kd} K/D · ${earned} earned`}
          </div>
        </div>

        {/* Bottom bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex" }}>
            {[
              `${player?.wwcd ?? 0} WWCD`,
              `${player?.wins ?? 0} tournament wins`,
              `Avg place ${(player?.avgPlacement ?? 0).toFixed(1)}`,
            ].map((chip) => (
              <div
                key={chip}
                style={{
                  display: "flex",
                  color: "#e2e8f0",
                  fontSize: 22,
                  fontWeight: 700,
                  background: "rgba(255,255,255,0.08)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  borderRadius: 12,
                  padding: "10px 20px",
                  marginRight: 14,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", color: "#FFB800", fontSize: 24, fontWeight: 900 }}>{SITE_DOMAIN}</div>
        </div>
      </div>
    ),
    { ...size }
  );
}
