"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "Hall of Fame" — recent champions on the homepage.
 *
 * Fetches the public /api/winners feed (top placements rebuilt from published
 * standings) and renders an on-brand, animated card grid. Motion rides on the
 * existing `upr-` classes in globals.css, so it is already prefers-reduced-motion
 * safe and fails open (content stays visible if JS never reveals it).
 */

type WinnerEntry = {
  eventId: string;
  eventTitle: string;
  mode: string | null;
  startsAt: string;
  winnerTeam: string;
  placement: number;
  prizePaise?: number;
};

function inr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function istDate(iso: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
}

const PLACEMENT_STYLE: Record<number, { ring: string; badge: string; label: string }> = {
  1: { ring: "border-[#FFB800]/70", badge: "bg-[#FFB800] text-[#0A1128]", label: "1st" },
  2: { ring: "border-slate-400/60", badge: "bg-slate-200 text-slate-800", label: "2nd" },
  3: { ring: "border-amber-700/60", badge: "bg-amber-700 text-amber-50", label: "3rd" },
};

export function WinnersWall() {
  const [winners, setWinners] = useState<WinnerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    (async () => {
      try {
        const res = await fetch("/api/winners", { cache: "no-store" });
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        const json = (await res.json()) as { winners?: WinnerEntry[] };
        if (!mountedRef.current) return;
        setWinners(Array.isArray(json.winners) ? json.winners : []);
      } catch {
        if (mountedRef.current) setWinners([]);
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    })();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return (
    <section className="upr-mesh-hero rounded-2xl border border-white/10 px-4 sm:px-6 py-7 sm:py-9">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.22em] text-[#FFB800]">Hall of Fame</p>
          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-1">Recent champions</h2>
          <p className="text-[12px] font-medium text-slate-400 mt-1">
            Squads that topped the standings — fresh off the battleground.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-[128px] rounded-2xl bg-white/5 border border-white/10 skeleton" />
          ))}
        </div>
      ) : winners.length === 0 ? (
        <div className="rounded-2xl border border-[#FFB800]/30 bg-[#0A1128] px-6 py-10 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-[#FFB800]/15 border border-[#FFB800]/30 flex items-center justify-center mb-3">
            <span className="text-xl">🏆</span>
          </div>
          <p className="text-base font-black text-white">The first champions are being crowned</p>
          <p className="text-[12px] text-slate-400 mt-1 max-w-md mx-auto">
            Once the first points tables are published, every winning squad lands here. Lock your team and write
            your name into Uprising history.
          </p>
          <a
            href="#tournaments"
            className="upr-shine inline-block mt-4 px-5 py-2.5 rounded-xl text-xs font-black bg-[#FFB800] text-[#0A1128] hover:bg-[#F59E0B] transition-colors motion-reduce:transition-none"
          >
            See open lobbies
          </a>
        </div>
      ) : (
        <div data-reveal className="upr-stagger grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {winners.map((w, idx) => {
            const style = PLACEMENT_STYLE[w.placement] || PLACEMENT_STYLE[2];
            return (
              <article
                key={`${w.eventId}-${w.placement}-${idx}`}
                className={`upr-pop-card relative rounded-2xl border bg-gradient-to-b from-[#0F1D38] to-[#0A1128] px-4 py-4 overflow-hidden ${style.ring}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-black uppercase tracking-wider rounded-full px-2.5 py-1 ${style.badge}`}
                  >
                    {style.label} place
                  </span>
                  {w.prizePaise !== undefined && (
                    <span className="text-[11px] font-black text-[#FFB800]">{inr(w.prizePaise)}</span>
                  )}
                </div>
                <p className="text-base font-black text-white mt-3 leading-tight truncate" title={w.winnerTeam}>
                  {w.winnerTeam}
                </p>
                <p className="text-[11px] font-medium text-slate-400 mt-1 truncate" title={w.eventTitle}>
                  {w.eventTitle}
                </p>
                <div className="flex items-center gap-2 mt-3 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {w.mode && <span className="text-slate-300">{w.mode}</span>}
                  {w.mode && w.startsAt && <span aria-hidden>·</span>}
                  {w.startsAt && <span>{istDate(w.startsAt)}</span>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
