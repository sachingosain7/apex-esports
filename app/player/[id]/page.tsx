import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SITE_URL } from "@/lib/config";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { formatPlayerUsername } from "@/lib/playerId";
import type { PlayerProfile, PlayerResultRow } from "@/app/api/player/[id]/route";

// Local copy of the loader helpers. Next.js 16 route files may only export HTTP
// handlers, so this page keeps its own copy of the shared read logic (types are
// still imported type-only from the route module).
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

// Career stats refresh as results are published — ISR keeps this shareable & cheap.
export const revalidate = 300;

type Props = {
  params: Promise<{ id: string }>;
};

function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const key = normalizePlayerKey(decodeId(id || ""));
  const player = key ? await loadPlayerProfile(key) : null;

  if (!player) {
    return {
      title: `Player Profile · ${ORG_NAME}`,
      description: `BGMI scrim career stats and results by ${ORG_NAME}.`,
    };
  }

  const title = `${player.handle} — Player Profile`;
  const description = `${player.matches} matches · ${player.kd.toFixed(1)} K/D · ${player.wwcd} WWCD · ₹${Math.round(
    player.earningsPaise / 100
  ).toLocaleString("en-IN")} earned — official ${ORG_NAME} career record.`;
  const url = `${SITE_URL}/player/${encodeURIComponent(player.key)}`;

  return {
    title,
    description,
    alternates: { canonical: `/player/${encodeURIComponent(player.key)}` },
    openGraph: { title, description, url, siteName: ORG_NAME, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

function toIstDate(iso: string | null): string {
  if (!iso) return "Date TBA";
  return new Date(iso).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function rupees(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

export default async function PlayerProfilePage({ params }: Props) {
  const { id } = await params;
  const key = normalizePlayerKey(decodeId(id || ""));
  const player = key ? await loadPlayerProfile(key) : null;

  const shareUrl = player ? `${SITE_URL}/player/${encodeURIComponent(player.key)}` : SITE_URL;

  return (
    <div className="min-h-screen bg-[#06070B] text-white">
      <div className="mx-auto max-w-3xl px-3 sm:px-6 py-6 sm:py-10 space-y-5">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2 text-sm font-black text-white/90 hover:text-white">
            <span className="inline-block w-2.5 h-2.5 rounded-[4px] bg-[#FFB800]" />
            <span>{ORG_NAME}</span>
          </Link>
          <Link
            href="/#tournaments"
            className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-3.5 py-2 text-xs font-black text-slate-950 transition-colors"
          >
            Play a scrim →
          </Link>
        </div>

        {!player ? (
          <div
            data-reveal
            className="upr-reveal rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-8 sm:p-12 text-center space-y-3"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFB800]/15 text-3xl">🎯</div>
            <p className="text-lg font-black">No career record yet</p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              This player has no published results on {ORG_NAME}. Once a lobby&apos;s points table goes official, the
              career profile appears here automatically — lock a squad and get on the board.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <Link
                href="/#tournaments"
                className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-4 py-2.5 text-xs font-black text-slate-950 transition-colors"
              >
                Find a lobby
              </Link>
              <Link
                href="/leaderboard"
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-black text-white transition-colors"
              >
                View leaderboard
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Career card */}
            <div
              data-reveal
              className="upr-reveal rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-5 sm:p-7"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-400">Player Career</p>
                  <h1 className="mt-1 text-2xl sm:text-3xl font-black leading-tight truncate">{player.handle}</h1>
                  <p className="mt-1 text-[11px] font-mono text-slate-400">ID: {player.key.toUpperCase()}</p>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-3 py-1 text-[10px] font-black text-emerald-300">
                  🛡️ Verified record
                </span>
              </div>

              <div data-reveal className="upr-stagger mt-5 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <Stat label="Matches" value={String(player.matches)} />
                <Stat label="Tournament wins" value={String(player.wins)} accent />
                <Stat label="WWCD 🍗" value={String(player.wwcd)} />
                <Stat label="K/D" value={player.kd.toFixed(2)} accent />
                <Stat label="Avg placement" value={player.avgPlacement.toFixed(1)} />
                <Stat label="Earned" value={rupees(player.earningsPaise)} accent />
              </div>

              {/* Share + leaderboard */}
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <a
                  href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                    `🏆 ${player.handle} — ${ORG_NAME} career\n🎮 ${player.matches} matches · ${player.wwcd} WWCD · ${player.kd.toFixed(
                      2
                    )} K/D\n💰 ${rupees(player.earningsPaise)} earned\n👉 ${shareUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] px-4 py-2.5 text-xs font-black text-black transition-colors"
                >
                  Share on WhatsApp
                </a>
                <Link
                  href="/leaderboard"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-black text-white transition-colors"
                >
                  🏅 Full leaderboard
                </Link>
              </div>
            </div>

            {/* Results list */}
            <div data-reveal className="upr-reveal rounded-3xl border border-white/10 bg-white/5 p-4 sm:p-5 space-y-3">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Recent tournament results</p>
              {player.results.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  No published results yet — this player&apos;s next lobby will show up here.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {player.results.map((r) => (
                    <Link
                      key={`${r.eventId}-${r.teamName}`}
                      href={r.eventId ? `/results/${r.eventId}` : "#"}
                      className="block rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 hover:border-amber-400/40 p-3.5 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-black text-sm truncate">{r.title}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                            <span>📅 {toIstDate(r.startsAt)}</span>
                            {r.mode && <span className="uppercase">{r.mode}</span>}
                            <span>🎯 {r.kills} kills</span>
                            {r.wwcd > 0 && <span className="text-amber-300">🍗 {r.wwcd} WWCD</span>}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          {r.finalRank > 0 && (
                            <p className="text-xs font-black text-amber-300">
                              {r.finalRank === 1 ? "🥇 #1" : r.finalRank === 2 ? "🥈 #2" : r.finalRank === 3 ? "🥉 #3" : `#${r.finalRank}`}
                            </p>
                          )}
                          <p className="text-[11px] font-mono text-slate-300">{r.totalPoints} PTS</p>
                          {r.prizePaise > 0 && <p className="text-[11px] font-black text-emerald-300">{rupees(r.prizePaise)}</p>}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <p className="text-center text-[11px] text-slate-500 pt-2">
          Official career stats by {ORG_NAME} · built for the underdogs
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5">
      <p className={`text-lg sm:text-xl font-black font-mono ${accent ? "text-amber-300" : "text-white"}`}>{value}</p>
      <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
    </div>
  );
}
