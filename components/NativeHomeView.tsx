"use client";

import React, { useState } from "react";
import Link from "next/link";
import { SUPPORT_WHATSAPP } from "@/lib/config";
import { extractLobbyLabel } from "@/lib/matchIdp";
import { InteractivePoster } from "@/components/InteractivePoster";
import type { EventRow, FilterKind, PublicReg, SortMode } from "@/lib/lobbyTypes";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";

const rupees = (p: number) => "₹" + Math.round(p / 100).toLocaleString("en-IN");

const whenCompact = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

function parseMatch3IdpTime(startsAt?: string, idpTimes?: string | null): number | null {
  if (!startsAt || !idpTimes) return null;
  const parts = idpTimes.split("|").map((s) => s.trim());
  if (parts.length >= 3) {
    const match = parts[2].match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (match) {
      let hours = parseInt(match[1], 10);
      const minutes = parseInt(match[2], 10);
      const meridiem = match[3]?.toUpperCase();
      if (meridiem === "PM" && hours < 12) hours += 12;
      if (meridiem === "AM" && hours === 12) hours = 0;
      const startMs = new Date(startsAt).getTime();
      const istDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
        new Date(startMs)
      );
      const hh = String(hours).padStart(2, "0");
      const mm = String(minutes).padStart(2, "0");
      let ms = new Date(`${istDate}T${hh}:${mm}:00+05:30`).getTime();
      if (ms < startMs) ms += 24 * 60 * 60 * 1000;
      return ms;
    }
  }
  return null;
}

function nativeSlotState(
  maxSlots: number,
  realFilled: number,
  startsAt?: string,
  status?: string,
  clientNow?: number,
  idpTimes?: string | null
) {
  if (status === "completed")
    return { label: "COMPLETED", pillCls: "bg-slate-800 text-slate-400 border-slate-700", closed: true, left: 0 };
  if (status === "cancelled")
    return { label: "CANCELLED", pillCls: "bg-rose-500/20 text-rose-300 border-rose-500/40", closed: true, left: 0 };

  const startMs = startsAt ? new Date(startsAt).getTime() : 0;
  const isStarted = startMs > 0 && clientNow ? startMs <= clientNow : false;
  const m3Ms = parseMatch3IdpTime(startsAt, idpTimes);
  const isConcluded =
    (m3Ms && clientNow ? clientNow >= m3Ms + 20 * 60 * 1000 : false) ||
    (startMs > 0 && clientNow ? clientNow >= startMs + 80 * 60 * 1000 : false);

  if (isConcluded)
    return { label: "COMPLETED", pillCls: "bg-slate-800 text-slate-400 border-slate-700", closed: true, left: 0 };
  if (status === "live" || isStarted)
    return { label: "🔴 LIVE", pillCls: "bg-rose-500/20 text-rose-300 border-rose-500/40 animate-pulse", closed: true, left: 0 };

  const left = Math.max(0, maxSlots - realFilled);
  if (left <= 0)
    return { label: "FULL", pillCls: "bg-slate-800 text-slate-400 border-slate-700", closed: true, left: 0 };
  if (left <= 4)
    return { label: `${left} LEFT`, pillCls: "bg-amber-500/20 text-amber-300 border-amber-400/40", closed: false, left };
  return { label: "OPEN", pillCls: "bg-emerald-500/20 text-emerald-300 border-emerald-400/40", closed: false, left };
}

function maskPhone(phone: string) {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length < 6) return "Registered";
  const last10 = digits.slice(-10);
  return `${last10.slice(0, 3)}XXXX${last10.slice(-3)}`;
}

function NativeLobbyCard({
  e,
  selected,
  onToggle,
  onViewPrize,
  onViewPointsImage,
  onViewPoster,
  regs,
  clientNow,
}: {
  e: EventRow;
  selected: boolean;
  onToggle: () => void;
  onViewPrize: (e: EventRow) => void;
  onViewPointsImage?: (url: string) => void;
  onViewPoster?: (poster: { url: string; title: string }) => void;
  regs: PublicReg[];
  clientNow: number;
}) {
  const [showSchedule, setShowSchedule] = useState(false);
  const [showTeams, setShowTeams] = useState(false);
  const [showSlotImg, setShowSlotImg] = useState(false);

  const eventRegs = regs.filter((r) => r.event_id === e.id);
  const activeRegs = eventRegs.filter(
    (r) => r.status !== "cancelled" && r.status !== "rejected" && r.status !== "pending_payment"
  );
  const confirmedCount = eventRegs.filter((r) => r.status === "confirmed").length;
  const realFilled = Math.max(e.filled_slots || 0, confirmedCount);
  const pct = Math.min(100, Math.round((realFilled / Math.max(1, e.max_slots)) * 100));
  const st = nativeSlotState(e.max_slots, realFilled, e.starts_at, e.status, clientNow, e.idp_times);

  const earlyRemaining =
    e.early_bird_slots != null ? Math.max(0, e.early_bird_slots - confirmedCount) : null;
  const showEarlyBird =
    e.early_bird_fee_paise != null && earlyRemaining != null && earlyRemaining > 0;
  const effectiveFee = showEarlyBird ? e.early_bird_fee_paise! : e.entry_fee_paise;
  const lobbyTag = extractLobbyLabel(e.title);

  const kindColor =
    e.kind === "league"
      ? "bg-amber-400/15 text-amber-300 border-amber-400/35"
      : e.kind === "tournament"
      ? "bg-purple-400/15 text-purple-300 border-purple-400/35"
      : "bg-sky-400/15 text-sky-300 border-sky-400/35";

  return (
    <article
      className={`rounded-2xl border bg-[#0E1730] p-3.5 space-y-3 transition-all min-w-0 w-full overflow-hidden ${
        selected
          ? "border-[#FFB800] ring-2 ring-[#FFB800]/30 shadow-lg shadow-amber-500/10"
          : "border-white/10 shadow-md shadow-black/30"
      }`}
    >
      {/* Optional Poster Banner */}
      {e.poster_url && (
        <InteractivePoster
          src={e.poster_url}
          alt={`${e.title} Poster`}
          title={e.title}
          badgeText="🔍 Tap Poster"
          onOpenLightbox={() => onViewPoster?.({ url: e.poster_url!, title: e.title })}
          className="-mx-3.5 -mt-3.5 mb-0.5 aspect-[16/9] w-[calc(100%+1.75rem)] bg-slate-950"
        />
      )}

      {/* Row 1: Badges + Live Status */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider shrink-0 ${kindColor}`}>
            {e.kind === "league" ? "LEAGUE" : e.kind.toUpperCase()}
          </span>
          {e.mode && (
            <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300 uppercase shrink-0">
              {e.mode}
            </span>
          )}
        </div>
        <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shrink-0 ${st.pillCls}`}>
          {st.label}
        </span>
      </div>

      {/* Row 2: Title + Start Time + Maps */}
      <div className="space-y-1.5 min-w-0">
        <h3 className="text-[15px] font-black text-white leading-snug line-clamp-2">{e.title}</h3>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-slate-400">
            🗓️ {whenCompact(e.starts_at)} IST
          </span>
          {e.maps.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              {e.maps.map((m) => (
                <span
                  key={m}
                  className="rounded-md bg-white/[0.06] border border-white/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-300"
                >
                  {m}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Telemetry Split (Prize Pool | Entry Fee) */}
      <div className="grid grid-cols-2 gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onViewPrize(e)}
          className="rounded-xl border border-amber-400/25 bg-amber-400/[0.07] active:scale-[0.98] p-2.5 text-left transition-all cursor-pointer min-w-0"
        >
          <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-amber-300">
            <span className="truncate">🏆 PRIZE POOL</span>
            <span className="underline shrink-0">Top 4 ↗</span>
          </div>
          <p className="text-lg font-black text-[#FFB800] font-mono mt-0.5 truncate">
            {rupees(e.prize_pool_paise)}
          </p>
        </button>

        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 flex flex-col justify-between min-w-0">
          <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 truncate">
            ENTRY FEE
          </span>
          <div className="flex items-baseline gap-1.5 min-w-0">
            <p className="text-lg font-black text-white font-mono truncate">
              {effectiveFee === 0 ? "FREE" : rupees(effectiveFee)}
            </p>
            {showEarlyBird && e.entry_fee_paise > 0 && (
              <span className="text-[11px] text-slate-500 line-through shrink-0">
                {rupees(e.entry_fee_paise)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Row 4: Slot Meter */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-bold text-slate-300">
            <span className="text-white font-black">{realFilled}</span> / {e.max_slots} Teams Locked
          </span>
          <span className="font-black text-emerald-300">
            {st.left > 0 ? `${st.left} Slots Left` : "Sold Out"}
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#FFB800] to-emerald-400 transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Row 5: Collapsible Schedule & Teams Accordions (keeps cards clean on mobile!) */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setShowSchedule((v) => !v)}
          className={`rounded-xl border px-2.5 py-2 text-[11px] font-bold flex items-center justify-between transition-colors cursor-pointer ${
            showSchedule
              ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
              : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]"
          }`}
        >
          <span className="truncate">🎯 3-Match IDP</span>
          <span className="text-[9px] shrink-0">{showSchedule ? "▲" : "▼"}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowTeams((v) => !v)}
          className={`rounded-xl border px-2.5 py-2 text-[11px] font-bold flex items-center justify-between transition-colors cursor-pointer ${
            showTeams
              ? "border-indigo-400/50 bg-indigo-500/15 text-indigo-200"
              : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]"
          }`}
        >
          <span className="truncate">👥 Teams ({activeRegs.length})</span>
          <span className="text-[9px] shrink-0">{showTeams ? "▲" : "▼"}</span>
        </button>
      </div>

      {showSchedule && (
        <div className="rounded-xl border border-white/10 bg-[#080E21] p-2.5 space-y-1.5 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="rounded bg-sky-500/20 text-sky-300 px-1.5 py-0.5 text-[9px] font-black shrink-0">
              IDP
            </span>
            <span className="font-mono text-slate-200 truncate">
              {e.idp_times?.trim() || "15m before each match"}
            </span>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="rounded bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[9px] font-black shrink-0">
              START
            </span>
            <span className="font-mono text-slate-200 truncate">
              {e.start_times?.trim() || "Per lobby schedule"}
            </span>
          </div>
          <p className="text-[10px] text-emerald-300 pt-0.5">
            ✓ IDP &amp; WhatsApp Group unlock for <strong>{lobbyTag}</strong> right after approval.
          </p>
        </div>
      )}

      {showTeams && (
        <div className="rounded-xl border border-white/10 bg-[#080E21] overflow-hidden">
          {e.is_slot_list_published && e.slot_list_image_url && (
            <button
              type="button"
              onClick={() => setShowSlotImg((v) => !v)}
              className="w-full px-3 py-2 bg-indigo-500/20 border-b border-white/10 text-[11px] font-black text-indigo-200 flex items-center justify-between cursor-pointer"
            >
              <span>🖼️ Official Slot List Graphic</span>
              <span>{showSlotImg ? "Hide" : "View →"}</span>
            </button>
          )}
          {showSlotImg && e.slot_list_image_url && (
            <img
              src={e.slot_list_image_url}
              alt={`${e.title} Slot List`}
              className="w-full max-h-64 object-contain bg-black p-1"
            />
          )}

          {activeRegs.length === 0 ? (
            <p className="p-3 text-center text-[11px] text-slate-400">
              No confirmed squads yet — grab the first slot!
            </p>
          ) : (
            <div className="max-h-44 overflow-y-auto divide-y divide-white/5">
              {activeRegs.map((r, idx) => (
                <div key={r.created_at + idx} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-white truncate">{r.team_name || `Squad ${idx + 1}`}</p>
                    <p className="text-[10px] font-mono text-slate-400">{maskPhone(r.masked_whatsapp)}</p>
                  </div>
                  {r.is_slot_list_published && r.slot_number ? (
                    <span className="rounded-md bg-indigo-500/25 border border-indigo-400/40 px-2 py-0.5 text-[10px] font-black text-indigo-200 font-mono shrink-0">
                      Slot #{r.slot_number}
                    </span>
                  ) : r.status === "confirmed" ? (
                    <span className="rounded-full bg-emerald-500/20 border border-emerald-400/35 px-2 py-0.5 text-[10px] font-black text-emerald-300 shrink-0">
                      Paid ✓
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-500/20 border border-amber-400/35 px-2 py-0.5 text-[10px] font-black text-amber-300 shrink-0">
                      Verifying
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Official Winners (if concluded with results) */}
      {(Boolean(e.top_teams?.first) || Boolean(e.final_points_table_url)) && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-400/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[10px] font-black text-amber-300 uppercase">
            <span>👑 Official Top 4 Winners</span>
            <span>Results Out</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            {e.top_teams?.first && (
              <div className="bg-black/30 rounded-lg px-2 py-1 truncate">🥇 {e.top_teams.first}</div>
            )}
            {e.top_teams?.second && (
              <div className="bg-black/30 rounded-lg px-2 py-1 truncate">🥈 {e.top_teams.second}</div>
            )}
            {e.top_teams?.third && (
              <div className="bg-black/30 rounded-lg px-2 py-1 truncate">🥉 {e.top_teams.third}</div>
            )}
            {e.top_teams?.fourth && (
              <div className="bg-black/30 rounded-lg px-2 py-1 truncate">4th {e.top_teams.fourth}</div>
            )}
          </div>
          {e.final_points_table_url && onViewPointsImage && (
            <button
              type="button"
              onClick={() => onViewPointsImage(e.final_points_table_url!)}
              className="w-full py-1.5 rounded-lg bg-[#FFB800] text-slate-950 font-black text-[11px] cursor-pointer"
            >
              📊 View Final Points Table
            </button>
          )}
        </div>
      )}

      {/* Primary Action CTA */}
      {st.closed ? (
        st.label === "COMPLETED" ? (
          <Link
            href={`/results/${e.id}`}
            className="w-full min-h-[44px] rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 flex items-center justify-center text-xs font-black uppercase tracking-wider text-amber-300 gap-1.5"
          >
            <span>📊</span>
            <span>View Points Table &amp; Results →</span>
          </Link>
        ) : (
          <div className="w-full min-h-[44px] rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center text-xs font-black uppercase tracking-wider text-slate-500">
            {st.label === "🔴 LIVE"
              ? "🔴 Match In Progress · Closed"
              : st.label === "CANCELLED"
              ? "❌ Cancelled"
              : "Sold Out"}
          </div>
        )
      ) : (
        <button
          type="button"
          onClick={onToggle}
          className={`w-full min-h-[44px] rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer ${
            selected
              ? "bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/25"
              : "bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 shadow-lg shadow-amber-500/20"
          }`}
        >
          <span>{selected ? "Selected ✓" : `Book Slot · ${effectiveFee === 0 ? "Free" : rupees(effectiveFee)}`}</span>
        </button>
      )}
    </article>
  );
}

export function NativeHomeView({
  events,
  regs,
  scrims,
  leagues,
  sel,
  totalFee,
  toggle,
  clearPicked,
  filter,
  setFilter,
  formatFilter,
  setFormatFilter,
  sort,
  setSort,
  search,
  setSearch,
  filters,
  formatFilters,
  totalLocked,
  clientNow,
  err,
  onViewPrize,
  onOpenUtrModal,
  onOpenPointsModal,
  onViewPointsImage,
  onViewPoster,
  onRefresh,
}: {
  events: EventRow[] | null;
  regs: PublicReg[];
  scrims: EventRow[];
  leagues: EventRow[];
  sel: string[];
  totalFee: number;
  toggle: (id: string) => void;
  clearPicked: () => void;
  filter: FilterKind;
  setFilter: (f: FilterKind) => void;
  formatFilter: "all" | "squad" | "duo" | "solo";
  setFormatFilter: (f: "all" | "squad" | "duo" | "solo") => void;
  sort: SortMode;
  setSort: (s: SortMode) => void;
  search: string;
  setSearch: (s: string) => void;
  filters: { key: FilterKind; label: string; count: number }[];
  formatFilters: { key: "all" | "squad" | "duo" | "solo"; label: string; count: number }[];
  totalLocked: number;
  clientNow: number;
  err: string | null;
  onViewPrize: (e: EventRow) => void;
  onOpenUtrModal: () => void;
  onOpenPointsModal: () => void;
  onViewPointsImage: (url: string) => void;
  onViewPoster: (poster: { url: string; title: string }) => void;
  onRefresh?: () => void | Promise<unknown>;
}) {
  // Featured spotlight card: highest-prize open lobby (or first available)
  const openEvents = (events || []).filter((e) => e.status === "open");
  const spotlight =
    [...openEvents].sort((a, b) => b.prize_pool_paise - a.prize_pool_paise)[0] ||
    (events && events[0]) ||
    null;

  const combinedFiltered = filter === "league" ? leagues : [...scrims, ...(filter === "all" ? leagues : [])];

  return (
    <div className="flex-1 bg-[#060B19] text-slate-100 px-3 pt-3 pb-6 space-y-4 w-full max-w-full min-w-0">
      {/* 1. Native App Spotlight Hero Card (Compact, High-Impact Battlin/Gamerji Style) */}
      <section className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#121E3E] via-[#0B142C] to-[#080E20] p-4 shadow-xl space-y-3 relative overflow-hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 border border-amber-400/35 px-2.5 py-0.5 text-[10px] font-black text-[#FFB800]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FFB800] animate-pulse" />
            <span>
              {totalLocked > 0 ? `${totalLocked} SQUADS LOCKED TODAY` : "ARENA LIVE"}
            </span>
          </span>
          <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 rounded-full px-2 py-0.5">
            ⚡ 30-Min UPI
          </span>
        </div>

        {spotlight ? (
          <div className="space-y-2.5">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                Featured Match
              </p>
              <h1 className="text-lg font-black text-white leading-tight truncate">
                {spotlight.title}
              </h1>
              <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                🗓️ {whenCompact(spotlight.starts_at)} IST · {spotlight.maps.join(" · ") || "3 Matches"}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-3">
                <div>
                  <span className="text-[9px] font-black uppercase text-slate-400 block">Prize Pool</span>
                  <span className="text-base font-black text-[#FFB800] font-mono">
                    {rupees(spotlight.prize_pool_paise)}
                  </span>
                </div>
                <div className="h-6 w-px bg-white/10" />
                <div>
                  <span className="text-[9px] font-black uppercase text-slate-400 block">Entry</span>
                  <span className="text-base font-black text-white font-mono">
                    {spotlight.entry_fee_paise === 0 ? "FREE" : rupees(spotlight.entry_fee_paise)}
                  </span>
                </div>
              </div>

              {spotlight.status === "open" && (
                <button
                  type="button"
                  onClick={() => toggle(spotlight.id)}
                  className={`rounded-xl px-4 py-2 text-xs font-black transition-all active:scale-95 cursor-pointer shrink-0 ${
                    sel.includes(spotlight.id)
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-[#FFB800] text-slate-950 shadow-md shadow-amber-500/20"
                  }`}
                >
                  {sel.includes(spotlight.id) ? "Selected ✓" : "Quick Join +"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="py-2">
            <h1 className="text-base font-black text-white">BGMI Daily Scrims &amp; Tournaments</h1>
            <p className="text-xs text-slate-400">Instant UPI slots · 3-Match Gmail &amp; App IDP</p>
          </div>
        )}
      </section>

      {/* 2. Quick Touch Utility Chips Rail */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {onRefresh && (
          <RefreshCircleButton
            onRefresh={onRefresh}
            tone="dark"
            title="Refresh live lobbies & slots"
          />
        )}
        <button
          type="button"
          onClick={onOpenUtrModal}
          className="shrink-0 rounded-xl border border-blue-400/35 bg-blue-500/15 px-3 py-2 text-[11px] font-black text-blue-200 flex items-center gap-1.5 active:scale-95 cursor-pointer"
        >
          <span>🔍</span>
          <span>Find Room (UTR)</span>
        </button>
        <button
          type="button"
          onClick={onOpenPointsModal}
          className="shrink-0 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 active:scale-95 cursor-pointer"
        >
          <span>📊</span>
          <span>Points Table</span>
        </button>
        <Link
          href="/comms"
          className="shrink-0 rounded-xl border border-[#5865F2]/40 bg-[#5865F2]/20 px-3 py-2 text-[11px] font-black text-indigo-200 flex items-center gap-1.5 active:scale-95"
        >
          <span>🎙️</span>
          <span>Voice Lounge</span>
        </Link>
        <Link
          href="/profile#profile-wallet"
          className="shrink-0 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 py-2 text-[11px] font-black text-amber-200 flex items-center gap-1.5 active:scale-95"
        >
          <span>💰</span>
          <span>Wallet</span>
        </Link>
        <Link
          href="/leaderboard"
          className="shrink-0 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 active:scale-95"
        >
          <span>🏆</span>
          <span>Rankings</span>
        </Link>
        <Link
          href="/how-it-works"
          className="shrink-0 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 active:scale-95"
        >
          <span>⚡</span>
          <span>Guide</span>
        </Link>
        <a
          href={`https://wa.me/${SUPPORT_WHATSAPP}`}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-[11px] font-bold text-emerald-300 flex items-center gap-1.5 active:scale-95"
        >
          <span>💬</span>
          <span>Help</span>
        </a>
      </div>

      {/* 3. Native Category Filter Tabs & Search Strip */}
      <div className="rounded-2xl border border-white/10 bg-[#0B1224] p-2.5 space-y-2.5">
        {/* Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`shrink-0 rounded-xl px-3 py-1.5 text-[11px] font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                filter === f.key
                  ? "bg-[#FFB800] text-slate-950 shadow-sm"
                  : "bg-white/[0.05] text-slate-300 hover:bg-white/10"
              }`}
            >
              <span>{f.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[9px] font-black ${
                  filter === f.key ? "bg-slate-950 text-[#FFB800]" : "bg-white/10 text-slate-300"
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {/* Search + Sort + Format Row */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative flex-1 min-w-0">
            <svg
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search lobby or map…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-[#060B19] pl-8 pr-8 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white/15 hover:bg-white/25 text-slate-200 text-[10px] font-black flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="rounded-xl border border-white/15 bg-[#060B19] px-2.5 py-2 text-[11px] font-bold text-slate-200 outline-none shrink-0"
          >
            <option value="soon">Soonest</option>
            <option value="prize_desc">Top Prize</option>
            <option value="fee_asc">Low Entry</option>
          </select>
        </div>

        {formatFilters.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {formatFilters.map((fmt) => (
              <button
                key={fmt.key}
                type="button"
                onClick={() => setFormatFilter(fmt.key)}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-bold border transition-colors cursor-pointer ${
                  formatFilter === fmt.key
                    ? "bg-white text-slate-950 border-white"
                    : "bg-transparent border-white/15 text-slate-400"
                }`}
              >
                {fmt.label} ({fmt.count})
              </button>
            ))}
          </div>
        )}
      </div>

      {err && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/15 p-3 text-xs font-bold text-rose-200">
          Could not load lobbies: {err}
        </div>
      )}

      {/* 4. Native Lobby Cards Feed */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-sm font-black uppercase tracking-wider text-white">
            {filter === "league"
              ? "Major Leagues"
              : filter === "tournament"
              ? "Tournaments"
              : filter === "scrim"
              ? "Daily Scrims"
              : "All Live Lobbies"}
          </h2>
          <span className="text-[11px] font-bold text-slate-400">
            {events ? `${combinedFiltered.length} available` : "Loading…"}
          </span>
        </div>

        {!events && !err ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-56 rounded-2xl border border-white/10 bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        ) : combinedFiltered.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0E1730] p-10 text-center space-y-2">
            <p className="text-3xl">🎮</p>
            <p className="text-sm font-black text-white">No lobbies match right now</p>
            <p className="text-xs text-slate-400">Try clearing search filters or check back soon.</p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {combinedFiltered.map((e) => (
              <NativeLobbyCard
                key={e.id}
                e={e}
                selected={sel.includes(e.id)}
                onToggle={() => toggle(e.id)}
                onViewPrize={onViewPrize}
                onViewPointsImage={onViewPointsImage}
                onViewPoster={onViewPoster}
                regs={regs}
                clientNow={clientNow}
              />
            ))}
          </div>
        )}
      </section>

      {/* 5. Native Checkout Bar Docked Cleanly ABOVE 4-Tab Bottom Nav */}
      {sel.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-30 border-t border-amber-400/35 bg-[#0A132C]/98 backdrop-blur-xl px-3.5 py-2.5 shadow-2xl">
          <div className="flex items-center justify-between gap-2 max-w-xl mx-auto">
            <div className="min-w-0">
              <p className="text-xs font-black text-white truncate">
                {sel.length} {sel.length === 1 ? "lobby" : "lobbies"} selected
              </p>
              <p className="text-[11px] font-bold text-[#FFB800] font-mono">
                Total: {totalFee === 0 ? "Free" : rupees(totalFee)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={clearPicked}
                className="rounded-xl border border-white/20 px-3 py-2 text-xs font-bold text-slate-300 cursor-pointer"
              >
                Clear
              </button>
              <Link
                href={"/register?e=" + sel.join(",")}
                className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-4 py-2 text-xs shadow-lg shadow-amber-500/25 shrink-0"
              >
                Book Now →
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
