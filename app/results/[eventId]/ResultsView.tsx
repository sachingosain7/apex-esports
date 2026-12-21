"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SITE_URL } from "@/lib/config";
import { getBgmiPlacePoints, type TeamMatchScore, type OverallTeamStanding } from "@/components/PointsTableTab";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";

type ResultEvent = {
  id: string;
  title: string;
  starts_at: string;
  prize_pool_paise: number | null;
  final_points_table_url?: string | null;
};

function toIstDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Standalone, deep-linkable results page for a single lobby.
 *
 * Reuses the same BGIS 10-point scoring as the in-app Points Table modal so the
 * numbers players share are always identical. Read-only and public.
 */
export function ResultsView({ eventId }: { eventId: string }) {
  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState<ResultEvent | null>(null);
  const [match1, setMatch1] = useState<TeamMatchScore[]>([]);
  const [match2, setMatch2] = useState<TeamMatchScore[]>([]);
  const [match3, setMatch3] = useState<TeamMatchScore[]>([]);
  const [copied, setCopied] = useState(false);

  const shareUrl = `${SITE_URL}/results/${eventId}`;

  const loadResults = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: ev }, { data: tables }] = await Promise.all([
        supabase
          .from("events")
          .select("id, title, starts_at, prize_pool_paise, final_points_table_url")
          .eq("id", eventId)
          .maybeSingle(),
        supabase
          .from("points_tables")
          .select("match_number, data")
          .eq("event_id", eventId)
          .eq("is_published", true),
      ]);

      setEvent((ev as ResultEvent) || null);

      let m1: TeamMatchScore[] = [];
      let m2: TeamMatchScore[] = [];
      let m3: TeamMatchScore[] = [];
      for (const t of tables || []) {
        if (t.match_number === 1 && Array.isArray(t.data)) m1 = t.data as TeamMatchScore[];
        if (t.match_number === 2 && Array.isArray(t.data)) m2 = t.data as TeamMatchScore[];
        if (t.match_number === 3 && Array.isArray(t.data)) m3 = t.data as TeamMatchScore[];
      }
      setMatch1(m1);
      setMatch2(m2);
      setMatch3(m3);
    } catch {
      setEvent(null);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void loadResults();
  }, [loadResults]);

  const overallStandings: OverallTeamStanding[] = useMemo(() => {
    const map: Record<
      string,
      {
        slotNumber?: number;
        matchesPlayed: number;
        wwcd: number;
        placementPoints: number;
        killPoints: number;
        penaltyPoints: number;
        bonusPoints: number;
        disqualified: boolean;
        restrictedItems: string[];
        penaltyReasons: string[];
        bonusReasons: string[];
        totalPoints: number;
      }
    > = {};

    const process = (scores: TeamMatchScore[], label: string) => {
      for (const s of scores) {
        const name = s.teamName?.trim();
        if (!name) continue;
        if (!map[name]) {
          map[name] = {
            slotNumber: s.slotNumber,
            matchesPlayed: 0,
            wwcd: 0,
            placementPoints: 0,
            killPoints: 0,
            penaltyPoints: 0,
            bonusPoints: 0,
            disqualified: false,
            restrictedItems: [],
            penaltyReasons: [],
            bonusReasons: [],
            totalPoints: 0,
          };
        }
        const isDq = Boolean(s.disqualified);
        const placePts = isDq ? 0 : getBgmiPlacePoints(s.rank);
        const killPts = isDq ? 0 : Math.max(0, s.kills || 0);
        const penPts = Math.max(0, Number(s.penaltyPoints) || 0);
        const bonPts = Math.max(0, Number(s.bonusPoints) || 0);

        map[name].matchesPlayed += 1;
        if (!isDq && s.rank === 1) map[name].wwcd += 1;
        map[name].placementPoints += placePts;
        map[name].killPoints += killPts;
        map[name].penaltyPoints += penPts;
        map[name].bonusPoints += bonPts;
        if (isDq) map[name].disqualified = true;

        if (Array.isArray(s.restrictedItems)) {
          for (const item of s.restrictedItems) {
            if (item && !map[name].restrictedItems.includes(item)) {
              map[name].restrictedItems.push(item);
            }
          }
        }
        if (s.penaltyReason?.trim()) map[name].penaltyReasons.push(`${label}: ${s.penaltyReason.trim()}`);
        if (s.bonusReason?.trim()) map[name].bonusReasons.push(`${label}: ${s.bonusReason.trim()}`);

        map[name].totalPoints += placePts + killPts - penPts + bonPts;
      }
    };

    process(match1, "M1");
    process(match2, "M2");
    process(match3, "M3");

    const list: OverallTeamStanding[] = Object.keys(map).map((teamName) => ({
      rank: 1,
      teamName,
      ...map[teamName],
      totalPoints: map[teamName].disqualified ? -map[teamName].penaltyPoints : map[teamName].totalPoints,
    }));

    list.sort((a, b) => {
      if (a.disqualified !== b.disqualified) return a.disqualified ? 1 : -1;
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.wwcd !== a.wwcd) return b.wwcd - a.wwcd;
      if (b.placementPoints !== a.placementPoints) return b.placementPoints - a.placementPoints;
      return b.killPoints - a.killPoints;
    });

    return list.map((item, idx) => ({ ...item, rank: idx + 1 }));
  }, [match1, match2, match3]);

  const top1 = overallStandings[0];
  const top2 = overallStandings[1];
  const top3 = overallStandings[2];
  const hasDiscipline = overallStandings.some(
    (s) => s.disqualified || s.penaltyPoints > 0 || s.bonusPoints > 0 || s.restrictedItems.length > 0
  );

  const getShareText = () => {
    const lines = [
      `🏆 *${(event?.title || "UPRISING TOURNAMENT").toUpperCase()} — OFFICIAL STANDINGS* 🏆`,
      event?.starts_at ? `📅 ${toIstDate(event.starts_at)}` : "",
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
    ].filter(Boolean);
    overallStandings.slice(0, 10).forEach((s) => {
      const medal = s.disqualified ? "🚫 DQ" : s.rank === 1 ? "🥇" : s.rank === 2 ? "🥈" : s.rank === 3 ? "🥉" : `#${s.rank}`;
      lines.push(`${medal} ${s.teamName}: ${s.totalPoints} PTS (${s.wwcd} WWCD · ${s.killPoints} Kills)`);
    });
    lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`⚡ Full results: ${shareUrl}`);
    lines.push(`Official results by ${ORG_NAME}`);
    return lines.join("\n");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(`${getShareText()}\n\n${shareUrl}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleWhatsApp = () => {
    window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(getShareText())}`, "_blank");
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: `${event?.title || "Uprising Esports"} — Results`, text: getShareText(), url: shareUrl });
      } catch {}
    } else {
      void handleCopy();
    }
  };

  return (
    <div className="min-h-screen bg-[#06070B] text-white">
      <div className="mx-auto max-w-3xl px-3 sm:px-6 py-6 sm:py-10 space-y-5">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2 text-sm font-black text-white/90 hover:text-white">
            <span className="text-base">🎮</span>
            <span>{ORG_NAME}</span>
          </Link>
          <div className="flex items-center gap-2">
            <RefreshCircleButton
              onRefresh={loadResults}
              loading={loading}
              tone="dark"
              title="Refresh standings & points table"
            />
            <Link href="/#tournaments" className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-3.5 py-2 text-xs font-black text-slate-950 transition-colors">
              Play a scrim →
            </Link>
          </div>
        </div>

        {/* Header */}
        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-5 sm:p-7">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-400">Official Results</p>
          <h1 className="mt-1 text-xl sm:text-3xl font-black leading-tight">
            {loading ? "Loading standings…" : event?.title || "Results"}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
            {event?.starts_at && <span>📅 {toIstDate(event.starts_at)}</span>}
            {event && (event.prize_pool_paise || 0) > 0 && (
              <span>💰 ₹{Math.round((event.prize_pool_paise || 0) / 100).toLocaleString("en-IN")} prize pool</span>
            )}
            <span className="inline-flex items-center gap-1 font-bold text-emerald-400">🛡️ Host verified</span>
          </div>
          <Link href="/results" className="mt-3 inline-block text-[11px] font-black text-slate-400 hover:text-amber-300 transition-colors">
            ← Browse all results
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3">
            <div className="h-28 rounded-3xl bg-white/5 animate-pulse" />
            <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />
          </div>
        ) : !event ? (
          <div className="rounded-3xl border border-white/10 bg-white/5 p-10 text-center space-y-2">
            <p className="text-3xl">🔍</p>
            <p className="font-black text-base">Results not found</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              This lobby doesn&apos;t exist or its results haven&apos;t been published yet. Head to the homepage to see today&apos;s scrims.
            </p>
          </div>
        ) : overallStandings.length === 0 ? (
          <div className="rounded-3xl border border-white/10 bg-white/5 p-10 text-center space-y-2">
            <p className="text-3xl">⏱️</p>
            <p className="font-black text-base">Results aren&apos;t published yet</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              The host is still tallying this lobby. Standings will appear here the moment they&apos;re official — bookmark this link.
            </p>
          </div>
        ) : (
          <>
            {/* Podium */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3 flex flex-col items-center justify-end">
                <span className="text-2xl mb-1">🥈</span>
                <span className="text-[10px] font-extrabold uppercase text-slate-400">2nd</span>
                <p className="font-black text-xs sm:text-sm truncate max-w-full">{top2?.teamName || "—"}</p>
                <p className="text-xs font-mono font-bold text-sky-300">{top2?.totalPoints ?? 0} PTS</p>
              </div>
              <div className="rounded-2xl border-2 border-amber-400 bg-amber-400/10 p-3.5 flex flex-col items-center justify-end">
                <span className="text-3xl mb-1">👑</span>
                <span className="text-[10px] font-black uppercase text-amber-400">Champion</span>
                <p className="font-black text-sm sm:text-base truncate max-w-full">{top1?.teamName || "—"}</p>
                <p className="text-sm font-mono font-black text-amber-300">{top1?.totalPoints ?? 0} PTS</p>
                {top1?.wwcd > 0 && (
                  <span className="text-[9px] bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full font-bold mt-1">
                    🍗 {top1.wwcd} WWCD
                  </span>
                )}
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3 flex flex-col items-center justify-end">
                <span className="text-2xl mb-1">🥉</span>
                <span className="text-[10px] font-extrabold uppercase text-amber-500">3rd</span>
                <p className="font-black text-xs sm:text-sm truncate max-w-full">{top3?.teamName || "—"}</p>
                <p className="text-xs font-mono font-bold text-amber-300">{top3?.totalPoints ?? 0} PTS</p>
              </div>
            </div>

            {/* Overall standings */}
            <div className="rounded-2xl border border-white/10 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-white/5 text-slate-400 font-extrabold uppercase text-[10px]">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Squad</th>
                    <th className="py-2.5 px-2 text-center">M</th>
                    <th className="py-2.5 px-2 text-center">WWCD 🍗</th>
                    <th className="py-2.5 px-2 text-right">Place</th>
                    <th className="py-2.5 px-2 text-right">Kills</th>
                    <th className="py-2.5 px-3 text-right font-black text-amber-300">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {overallStandings.map((s) => (
                    <tr key={s.teamName} className={s.disqualified ? "bg-red-500/10" : s.rank === 1 ? "bg-amber-400/10 font-bold" : ""}>
                      <td className="py-2.5 px-3 font-mono font-black text-slate-400">
                        {s.disqualified ? "🚫" : s.rank === 1 ? "🥇" : s.rank === 2 ? "🥈" : s.rank === 3 ? "🥉" : `#${s.rank}`}
                      </td>
                      <td className="py-2.5 px-3 font-bold">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={s.disqualified ? "line-through text-red-300" : ""}>{s.teamName}</span>
                          {s.disqualified && <span className="text-[9px] font-black bg-red-600 text-white px-1.5 py-0.5 rounded">DQ</span>}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-400 font-mono">{s.matchesPlayed}</td>
                      <td className="py-2.5 px-2 text-center font-bold text-amber-400">{s.wwcd > 0 ? `${s.wwcd} 🍗` : "—"}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-300">{s.placementPoints}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-300">{s.killPoints}</td>
                      <td className={`py-2.5 px-3 text-right font-mono font-black text-sm ${s.totalPoints < 0 ? "text-red-400" : "text-amber-300"}`}>
                        {s.totalPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Discipline & fair-play */}
            {hasDiscipline && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/5 p-4 space-y-2">
                <p className="text-[11px] font-black uppercase tracking-wider">⚖️ Discipline & Fair-Play</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {overallStandings
                    .filter((s) => s.disqualified || s.penaltyPoints > 0 || s.bonusPoints > 0 || s.restrictedItems.length > 0)
                    .map((s) => (
                      <div key={`log-${s.teamName}`} className="rounded-xl border border-white/10 bg-white/5 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-black">{s.teamName}</span>
                          <div className="flex items-center gap-1">
                            {s.disqualified && <span className="text-[9px] font-black bg-red-600 text-white px-1.5 py-0.5 rounded">DQ</span>}
                            {s.penaltyPoints > 0 && <span className="text-[9px] font-black bg-red-500/20 text-red-300 px-1.5 py-0.5 rounded">-{s.penaltyPoints} PTS</span>}
                            {s.bonusPoints > 0 && <span className="text-[9px] font-black bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded">+{s.bonusPoints} COMP</span>}
                          </div>
                        </div>
                        {s.restrictedItems.length > 0 && <p className="text-[11px] font-bold text-red-300">Restricted: {s.restrictedItems.join(", ")}</p>}
                        {s.penaltyReasons.length > 0 && <p className="text-[10px] text-slate-400">{s.penaltyReasons.join(" | ")}</p>}
                        {s.bonusReasons.length > 0 && <p className="text-[10px] text-emerald-300 font-semibold">{s.bonusReasons.join(" | ")}</p>}
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Per-match results */}
            {[
              { label: "Match 1", scores: match1 },
              { label: "Match 2", scores: match2 },
              { label: "Match 3", scores: match3 },
            ]
              .filter((m) => m.scores.length > 0)
              .map((m) => (
                <div key={m.label} className="rounded-2xl border border-white/10 overflow-hidden">
                  <div className="bg-white/5 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-slate-300">{m.label}</div>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500 font-extrabold uppercase text-[10px] border-b border-white/5">
                        <th className="py-2 px-3">Rank</th>
                        <th className="py-2 px-3">Squad</th>
                        <th className="py-2 px-2 text-right">Place</th>
                        <th className="py-2 px-2 text-right">Kills</th>
                        <th className="py-2 px-3 text-right font-black text-amber-300">Pts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {[...m.scores]
                        .sort((a, b) => {
                          const pA = (a.disqualified ? 0 : getBgmiPlacePoints(a.rank) + (a.kills || 0)) - (a.penaltyPoints || 0) + (a.bonusPoints || 0);
                          const pB = (b.disqualified ? 0 : getBgmiPlacePoints(b.rank) + (b.kills || 0)) - (b.penaltyPoints || 0) + (b.bonusPoints || 0);
                          return pB - pA;
                        })
                        .map((s, idx) => {
                          const isDq = Boolean(s.disqualified);
                          const total = isDq
                            ? -(Math.max(0, Number(s.penaltyPoints) || 0))
                            : getBgmiPlacePoints(s.rank) + (s.kills || 0) - (Math.max(0, Number(s.penaltyPoints) || 0)) + (Math.max(0, Number(s.bonusPoints) || 0));
                          return (
                            <tr key={`${m.label}-${s.teamName}-${idx}`} className={isDq ? "bg-red-500/10" : s.rank === 1 ? "bg-amber-400/10 font-bold" : ""}>
                              <td className="py-2 px-3 font-mono text-slate-400">{isDq ? "🚫" : s.rank === 1 ? "🍗 #1" : `#${s.rank}`}</td>
                              <td className={`py-2 px-3 font-bold ${isDq ? "line-through text-red-300" : ""}`}>{s.teamName}</td>
                              <td className="py-2 px-2 text-right font-mono text-slate-300">{isDq ? 0 : getBgmiPlacePoints(s.rank)}</td>
                              <td className="py-2 px-2 text-right font-mono text-slate-300">{isDq ? 0 : s.kills || 0}</td>
                              <td className={`py-2 px-3 text-right font-mono font-black ${total < 0 ? "text-red-400" : "text-amber-300"}`}>{total}</td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ))}

            {/* Share bar */}
            <div className="rounded-2xl border border-white/10 bg-white/5 p-4 space-y-3">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Share these results</p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleWhatsApp}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] px-4 py-2.5 text-xs font-black text-black transition-colors"
                >
                  Share on WhatsApp
                </button>
                <button
                  onClick={handleNativeShare}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-black text-white transition-colors"
                >
                  {copied ? "✓ Copied" : "Copy / Share link"}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 break-all">{shareUrl}</p>
            </div>
          </>
        )}

        <p className="text-center text-[11px] text-slate-500 pt-2">
          Official results by {ORG_NAME} · built for the underdogs
        </p>
      </div>
    </div>
  );
}
