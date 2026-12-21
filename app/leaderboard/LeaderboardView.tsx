"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ORG_NAME } from "@/lib/config";
import type { LeaderboardPayload, LeaderboardPlayer } from "@/app/api/leaderboard/route";

type Timeframe = "all" | "season" | "week";
type Mode = "all" | "solo" | "duo" | "squad";

const TIMEFRAMES: { key: Timeframe; label: string }[] = [
  { key: "week", label: "This week" },
  { key: "season", label: "Season" },
  { key: "all", label: "All time" },
];

const MODES: { key: Mode; label: string }[] = [
  { key: "all", label: "All modes" },
  { key: "squad", label: "Squad" },
  { key: "duo", label: "Duo" },
  { key: "solo", label: "Solo" },
];

function rupees(paise: number): string {
  if (!paise) return "—";
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

function usePrefersReducedMotion(): boolean {
  // Subscribing through useSyncExternalStore keeps the media-query read out of an
  // effect body (no setState-in-effect) and stays SSR-safe via the false snapshot.
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return () => {};
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  const getSnapshot = useCallback(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function LeaderboardView({ initial }: { initial: LeaderboardPayload }) {
  const [mode, setMode] = useState<Mode>("all");
  const [timeframe, setTimeframe] = useState<Timeframe>("all");
  const [players, setPlayers] = useState<LeaderboardPlayer[]>(initial.players);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reduce = usePrefersReducedMotion();
  const first = useRef(true);

  // Fetch whenever a filter changes (skips the initial server-provided render).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/leaderboard?mode=${mode}&timeframe=${timeframe}`, { cache: "no-store" });
        const json = (await res.json()) as LeaderboardPayload & { success?: boolean };
        if (cancelled) return;
        setPlayers(Array.isArray(json.players) ? json.players : []);
      } catch {
        if (!cancelled) {
          setPlayers([]);
          setError("Couldn't load the leaderboard — showing the last known rankings.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, timeframe]);

  const podium = players.slice(0, 3);
  const hasAny = players.length > 0;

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

        {/* Header */}
        <div data-reveal className="upr-reveal rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-5 sm:p-7">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-400">Official Ladder</p>
          <h1 className="mt-1 text-xl sm:text-3xl font-black leading-tight">PR / TR Leaderboard</h1>
          <p className="mt-2 text-xs text-slate-300 max-w-lg">
            Squads ranked by their tournament rating across published {ORG_NAME} lobbies. Climb the table — every result counts.
          </p>
        </div>

        {/* Filters */}
        <div data-reveal className="upr-reveal space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {TIMEFRAMES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTimeframe(t.key)}
                aria-pressed={timeframe === t.key}
                className={`rounded-full px-3.5 py-1.5 text-xs font-black transition-colors ${
                  timeframe === t.key
                    ? "bg-[#FFB800] text-slate-950"
                    : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMode(m.key)}
                aria-pressed={mode === m.key}
                className={`rounded-full px-3.5 py-1.5 text-xs font-black transition-colors ${
                  mode === m.key
                    ? "bg-white text-slate-950"
                    : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <p className="rounded-2xl border border-amber-400/30 bg-amber-400/5 px-4 py-2.5 text-[11px] font-semibold text-amber-200">
            {error}
          </p>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-32 rounded-3xl bg-white/5 animate-pulse" />
            <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />
          </div>
        ) : !hasAny ? (
          <div data-reveal className="upr-reveal rounded-3xl border border-white/10 bg-white/5 p-10 text-center space-y-2">
            <p className="text-3xl">🏅</p>
            <p className="font-black text-base">The ladder is warming up</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              No rankings published for this filter yet. As soon as lobby results go official, squads start climbing here.
            </p>
            <Link
              href="/#tournaments"
              className="inline-block mt-2 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-4 py-2.5 text-xs font-black text-slate-950 transition-colors"
            >
              Find a lobby
            </Link>
          </div>
        ) : (
          <>
            {/* Animated podium */}
            {podium.length > 0 && (
              <div data-reveal className="grid grid-cols-3 gap-2 sm:gap-3 items-end">
                <PodiumCard player={podium[1]} place={2} heightClass="h-24" reduce={reduce} />
                <PodiumCard player={podium[0]} place={1} heightClass="h-32" reduce={reduce} />
                <PodiumCard player={podium[2]} place={3} heightClass="h-20" reduce={reduce} />
              </div>
            )}

            {/* Ranked table */}
            <div data-reveal className="upr-reveal rounded-2xl border border-white/10 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-white/5 text-slate-400 font-extrabold uppercase text-[10px]">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Squad</th>
                    <th className="py-2.5 px-2 text-center">M</th>
                    <th className="py-2.5 px-2 text-center">WWCD</th>
                    <th className="py-2.5 px-2 text-right">K/D</th>
                    <th className="py-2.5 px-2 text-right">₹</th>
                    <th className="py-2.5 px-3 text-right font-black text-amber-300">Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {players.map((p) => (
                    <tr key={p.key} className={p.rank <= 3 ? "bg-amber-400/10" : ""}>
                      <td className="py-2.5 px-3 font-mono font-black text-slate-400">
                        {p.rank === 1 ? "🥇" : p.rank === 2 ? "🥈" : p.rank === 3 ? "🥉" : `#${p.rank}`}
                      </td>
                      <td className="py-2.5 px-3 font-bold">
                        <Link href={`/player/${encodeURIComponent(p.key)}`} className="hover:text-amber-300 transition-colors">
                          {p.handle}
                        </Link>
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono text-slate-300">{p.matches}</td>
                      <td className="py-2.5 px-2 text-center font-bold text-amber-400">{p.wwcd > 0 ? `${p.wwcd} 🍗` : "—"}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-300">{p.kd.toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-emerald-300">{rupees(p.earningsPaise)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-sm text-amber-300">
                        {p.rating !== null ? p.rating.toFixed(1) : p.tr !== null ? p.tr.toFixed(1) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <p className="text-center text-[11px] text-slate-500 pt-2">
          Official ladder by {ORG_NAME} · built for the underdogs
        </p>
      </div>
    </div>
  );
}

function PodiumCard({
  player,
  place,
  heightClass,
  reduce,
}: {
  player?: LeaderboardPlayer;
  place: 1 | 2 | 3;
  heightClass: string;
  reduce: boolean;
}) {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    if (reduce) return;
    const id = window.requestAnimationFrame(() => setGrown(true));
    return () => window.cancelAnimationFrame(id);
  }, [reduce, place]);
  // Reduced motion shows the bar fully grown without an effect-driven setState.
  const isGrown = reduce || grown;

  if (!player) {
    return <div className={`rounded-2xl border border-white/10 bg-white/5 ${heightClass}`} aria-hidden="true" />;
  }

  const medal = place === 1 ? "👑" : place === 2 ? "🥈" : "🥉";
  const ring = place === 1 ? "border-2 border-amber-400 bg-amber-400/10" : "border border-white/10 bg-white/5";

  return (
    <div className={`rounded-2xl ${ring} p-3 flex flex-col items-center justify-end text-center overflow-hidden`}>
      <span className="text-2xl mb-1">{medal}</span>
      <span className="text-[10px] font-black uppercase text-slate-400">{place === 1 ? "Champion" : place === 2 ? "2nd" : "3rd"}</span>
      <Link href={`/player/${encodeURIComponent(player.key)}`} className="font-black text-xs sm:text-sm truncate max-w-full hover:text-amber-300 transition-colors">
        {player.handle}
      </Link>
      <p className="text-xs font-mono font-black text-amber-300">{player.matches} M</p>
      <div
        className={`mt-2 w-full rounded-lg bg-[#FFB800]/80 ${heightClass}`}
        style={{
          transition: reduce ? "none" : "transform 0.6s cubic-bezier(0.22,1,0.36,1)",
          transform: isGrown ? "scaleY(1)" : "scaleY(0.25)",
          transformOrigin: "bottom",
        }}
        aria-hidden="true"
      />
    </div>
  );
}
