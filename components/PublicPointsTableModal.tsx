"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SITE_URL, SUPPORT_WHATSAPP } from "@/lib/config";
import { getBgmiPlacePoints, TeamMatchScore, OverallTeamStanding } from "./PointsTableTab";
import { shareContent } from "@/lib/share";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";
import {
  formatDateChipLabel,
  formatMonthLabel,
  getIstDateKey,
  getIstMonthKey,
  getTodayIstDateKey,
  getTodayIstMonthKey,
} from "@/lib/dateFilter";

interface PublicPointsTableModalProps {
  onClose: () => void;
}

type ModalSubTab = "overall" | "match1" | "match2" | "match3" | "poster";

export function PublicPointsTableModal({ onClose }: PublicPointsTableModalProps) {
  const [events, setEvents] = useState<
    { id: string; title: string; starts_at: string; prize_pool_paise: number; final_points_table_url?: string | null }[]
  >([]);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayIstMonthKey());
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIstDateKey());
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [match1, setMatch1] = useState<TeamMatchScore[]>([]);
  const [match2, setMatch2] = useState<TeamMatchScore[]>([]);
  const [match3, setMatch3] = useState<TeamMatchScore[]>([]);
  const [activeTab, setActiveTab] = useState<ModalSubTab>("overall");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);

  // 1. Fetch available tournaments & initialize Month -> Date -> Lobby cascade
  const loadEventsList = useCallback(async (preserveSelection = false) => {
    setLoading(true);
    try {
      const { data } = await supabase
        .from("events")
        .select("id, title, starts_at, prize_pool_paise, final_points_table_url")
        .order("starts_at", { ascending: false })
        .limit(80);

      if (data && data.length > 0) {
        setEvents(data);
        if (!preserveSelection) {
          const todayDate = getTodayIstDateKey();
          const todayMonth = getTodayIstMonthKey();
          const todayEvents = data.filter((e) => getIstDateKey(e.starts_at) === todayDate);
          if (todayEvents.length > 0) {
            setSelectedMonth(todayMonth);
            setSelectedDate(todayDate);
            setSelectedEventId(todayEvents[0].id);
          } else {
            const latestDate = getIstDateKey(data[0].starts_at) || todayDate;
            const latestMonth = getIstMonthKey(data[0].starts_at) || todayMonth;
            setSelectedMonth(latestMonth);
            setSelectedDate(latestDate);
            setSelectedEventId(data[0].id);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEventsList(false);
  }, [loadEventsList]);

  // Derive available Months & Dates dynamically
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    const todayM = getTodayIstMonthKey();
    if (todayM) set.add(todayM);
    events.forEach((ev) => {
      const m = getIstMonthKey(ev.starts_at);
      if (m) set.add(m);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [events]);

  const datesInSelectedMonth = useMemo(() => {
    const set = new Set<string>();
    const todayD = getTodayIstDateKey();
    if (todayD.startsWith(selectedMonth)) set.add(todayD);
    events.forEach((ev) => {
      const dk = getIstDateKey(ev.starts_at);
      if (dk && dk.startsWith(selectedMonth)) set.add(dk);
    });
    if (selectedDate && selectedDate.startsWith(selectedMonth)) {
      set.add(selectedDate);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [events, selectedMonth, selectedDate]);

  const lobbiesOnSelectedDate = useMemo(() => {
    return events.filter((ev) => getIstDateKey(ev.starts_at) === selectedDate);
  }, [events, selectedDate]);

  const handleSelectMonth = (monthKey: string) => {
    setSelectedMonth(monthKey);
    const matchingDates = Array.from(
      new Set(
        events
          .map((e) => getIstDateKey(e.starts_at))
          .filter((dk) => dk && dk.startsWith(monthKey))
      )
    ).sort((a, b) => b.localeCompare(a));

    const todayD = getTodayIstDateKey();
    const nextDate = matchingDates.includes(todayD)
      ? todayD
      : matchingDates[0] || `${monthKey}-01`;
    setSelectedDate(nextDate);

    const matchingLobbies = events.filter((e) => getIstDateKey(e.starts_at) === nextDate);
    setSelectedEventId(matchingLobbies[0]?.id || "");
    setActiveTab("overall");
  };

  const handleSelectDate = (dateKey: string) => {
    if (!dateKey) return;
    setSelectedDate(dateKey);
    setSelectedMonth(dateKey.slice(0, 7));
    const matchingLobbies = events.filter((e) => getIstDateKey(e.starts_at) === dateKey);
    setSelectedEventId(matchingLobbies[0]?.id || "");
    setActiveTab("overall");
  };

  // 2. Fetch points table data for selected event
  const loadTablesForEvent = useCallback(async (eventIdToLoad: string) => {
    if (!eventIdToLoad) return;
    let m1: TeamMatchScore[] = [];
    let m2: TeamMatchScore[] = [];
    let m3: TeamMatchScore[] = [];

    try {
      const { data: savedTables } = await supabase
        .from("points_tables")
        .select("match_number, data")
        .eq("event_id", eventIdToLoad)
        .eq("is_published", true);

      if (savedTables && savedTables.length > 0) {
        for (const st of savedTables) {
          if (st.match_number === 1 && Array.isArray(st.data)) m1 = st.data;
          if (st.match_number === 2 && Array.isArray(st.data)) m2 = st.data;
          if (st.match_number === 3 && Array.isArray(st.data)) m3 = st.data;
        }
      }
    } catch {}

    // Check localStorage cache fallback
    if (m1.length === 0) {
      try {
        const cached = localStorage.getItem(`apex_points_${eventIdToLoad}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          m1 = parsed.m1 || [];
          m2 = parsed.m2 || [];
          m3 = parsed.m3 || [];
        }
      } catch {}
    }

    setMatch1(m1);
    setMatch2(m2);
    setMatch3(m3);
  }, []);

  useEffect(() => {
    void loadTablesForEvent(selectedEventId);
  }, [selectedEventId, loadTablesForEvent]);

  const handleRefreshPoints = useCallback(async () => {
    await Promise.all([
      loadEventsList(Boolean(selectedEventId)),
      selectedEventId ? loadTablesForEvent(selectedEventId) : Promise.resolve(),
    ]);
  }, [loadEventsList, loadTablesForEvent, selectedEventId]);

  // Compute standings (including negative penalty deductions, restricted items, DQ, & victim compensation)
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
        if (s.penaltyReason?.trim()) {
          map[name].penaltyReasons.push(`${label}: ${s.penaltyReason.trim()}`);
        }
        if (s.bonusReason?.trim()) {
          map[name].bonusReasons.push(`${label}: ${s.bonusReason.trim()}`);
        }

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

  const selectedEvent = events.find((e) => e.id === selectedEventId);
  const top1 = overallStandings[0];
  const top2 = overallStandings[1];
  const top3 = overallStandings[2];

  // Search filtering
  const filteredOverall = useMemo(() => {
    if (!search.trim()) return overallStandings;
    const q = search.toLowerCase();
    return overallStandings.filter((s) => s.teamName.toLowerCase().includes(q));
  }, [overallStandings, search]);

  const getFilteredMatch = (scores: TeamMatchScore[]) => {
    const sorted = [...scores].sort((a, b) => {
      if (Boolean(a.disqualified) !== Boolean(b.disqualified)) return a.disqualified ? 1 : -1;
      const ptsA = (a.disqualified ? 0 : getBgmiPlacePoints(a.rank) + (a.kills || 0)) - (a.penaltyPoints || 0) + (a.bonusPoints || 0);
      const ptsB = (b.disqualified ? 0 : getBgmiPlacePoints(b.rank) + (b.kills || 0)) - (b.penaltyPoints || 0) + (b.bonusPoints || 0);
      return ptsB - ptsA;
    });
    if (!search.trim()) return sorted;
    const q = search.toLowerCase();
    return sorted.filter((s) => s.teamName.toLowerCase().includes(q));
  };

  const currentMatchScores = activeTab === "match1" ? match1 : activeTab === "match2" ? match2 : match3;
  const filteredCurrentMatch = getFilteredMatch(currentMatchScores);

  // Formatted Text for WhatsApp & Clipboard
  const getShareableText = () => {
    if (overallStandings.length === 0) return "";
    const lines = [
      `🏆 *${(selectedEvent?.title || "UPRISING TOURNAMENT").toUpperCase()} — OFFICIAL STANDINGS* 🏆`,
      `📅 *Date:* ${selectedEvent?.starts_at ? new Date(selectedEvent.starts_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "Today"}`,
      `💰 *Prize Pool:* ₹${Math.round((selectedEvent?.prize_pool_paise || 0) / 100)}`,
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
    ];
    overallStandings.forEach((s) => {
      const medal = s.disqualified ? "🚫 DQ" : s.rank === 1 ? "🥇" : s.rank === 2 ? "🥈" : s.rank === 3 ? "🥉" : `#${s.rank}`;
      const adj = `${s.penaltyPoints > 0 ? ` · -${s.penaltyPoints} Pen` : ""}${s.bonusPoints > 0 ? ` · +${s.bonusPoints} Comp` : ""}`;
      lines.push(`${medal} ${s.teamName}: ${s.totalPoints} PTS (${s.wwcd} WWCD · ${s.killPoints} Kills${adj})`);
    });
    lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━`);
    if (selectedEventId) lines.push(`⚡ Full results: ${SITE_URL}/results/${selectedEventId}`);
    lines.push(`Official Results by ${ORG_NAME}`);
    return lines.join("\n");
  };

  const handleCopyStandings = () => {
    const text = getShareableText();
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleWhatsAppShare = () => {
    const text = getShareableText();
    if (!text) return;
    const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-7 max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center text-xl font-black shadow-2xs">
              🏆
            </span>
            <div>
              <h3 className="font-black text-slate-900 text-lg sm:text-xl leading-tight">
                Points Table &amp; Standings
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Official BGIS 10-Point Scoring · Real-Time Match Results
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <RefreshCircleButton
              onRefresh={handleRefreshPoints}
              loading={loading}
              tone="light"
              title="Refresh live standings & points table"
            />
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer font-bold"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Systematic 3-Step Filter: Step 1 Month -> Step 2 Date -> Step 3 Lobbies on that Date */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
          {/* Step 1: Select Month + Quick Calendar Jump */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                1. Select Month
              </span>
              <div className="flex items-center gap-1.5">
                <label className="text-[10px] font-bold text-slate-500">Jump Date:</label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => handleSelectDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {availableMonths.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleSelectMonth(m)}
                  className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer ${
                    selectedMonth === m
                      ? "bg-[#0A1128] text-[#FFB800] shadow-xs"
                      : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  📅 {formatMonthLabel(m)}
                </button>
              ))}
            </div>
          </div>

          {/* Step 2: Select Date */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
              2. Select Match Date ({formatMonthLabel(selectedMonth)})
            </span>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {datesInSelectedMonth.map((dk) => {
                const count = events.filter((e) => getIstDateKey(e.starts_at) === dk).length;
                return (
                  <button
                    key={dk}
                    type="button"
                    onClick={() => handleSelectDate(dk)}
                    className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                      selectedDate === dk
                        ? "bg-[#FFB800] text-slate-950 font-black shadow-xs"
                        : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <span>{formatDateChipLabel(dk)}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-black ${
                        selectedDate === dk ? "bg-slate-950 text-[#FFB800]" : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 3: Select Lobby Played on that Date */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
              3. Lobbies on {formatDateChipLabel(selectedDate)} ({lobbiesOnSelectedDate.length})
            </span>
            {loading ? (
              <div className="h-10 rounded-xl bg-slate-200 animate-pulse" />
            ) : lobbiesOnSelectedDate.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-3.5 py-3 text-xs text-slate-500 font-semibold flex items-center justify-between gap-2 flex-wrap">
                <span>No matches were hosted on {formatDateChipLabel(selectedDate)}.</span>
                {events[0] && (
                  <button
                    type="button"
                    onClick={() => handleSelectDate(getIstDateKey(events[0].starts_at))}
                    className="rounded-lg bg-[#0A1128] text-white px-2.5 py-1 text-[11px] font-black cursor-pointer"
                  >
                    Jump to Latest Match Date →
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {lobbiesOnSelectedDate.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setSelectedEventId(ev.id);
                      setActiveTab("overall");
                    }}
                    className={`rounded-xl px-3 py-2 text-xs font-black transition-all cursor-pointer border text-left ${
                      selectedEventId === ev.id
                        ? "bg-indigo-600 border-indigo-600 text-white shadow-sm"
                        : "bg-white border-slate-200 text-slate-800 hover:border-indigo-300"
                    }`}
                  >
                    <span>{ev.title}</span>
                    <span className={`ml-1.5 text-[10px] font-mono ${selectedEventId === ev.id ? "text-indigo-100" : "text-slate-400"}`}>
                      {new Date(ev.starts_at).toLocaleTimeString("en-IN", {
                        hour: "numeric",
                        minute: "2-digit",
                        hour12: true,
                        timeZone: "Asia/Kolkata",
                      })}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sub-Tab Navigation Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("overall")}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === "overall"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              }`}
            >
              <span>🏆</span>
              <span>Overall Standings</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("match1")}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === "match1"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              }`}
            >
              <span>Match 1</span>
              {match1.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200/80 text-slate-800">
                  {match1.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("match2")}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === "match2"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              }`}
            >
              <span>Match 2</span>
              {match2.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200/80 text-slate-800">
                  {match2.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("match3")}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === "match3"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              }`}
            >
              <span>Match 3</span>
              {match3.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200/80 text-slate-800">
                  {match3.length}
                </span>
              )}
            </button>
            {selectedEvent?.final_points_table_url && (
              <button
                type="button"
                onClick={() => setActiveTab("poster")}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === "poster"
                    ? "bg-indigo-600 text-white shadow-2xs"
                    : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                }`}
              >
                <span>🖼️</span>
                <span>Official Poster</span>
              </button>
            )}
          </div>

          {/* Quick Action Share Buttons */}
          {(overallStandings.length > 0 || selectedEvent?.final_points_table_url || selectedEventId) && (
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={async () => {
                  const resUrl = selectedEventId ? `${SITE_URL}/results/${selectedEventId}` : SITE_URL;
                  const txt =
                    getShareableText() ||
                    `🏆 *${ORG_NAME} — ${selectedEvent?.title || "Official Points Table"}*\nView standings & results:\n${resUrl}`;
                  const res = await shareContent({
                    title: `${selectedEvent?.title || ORG_NAME} — Points Table`,
                    text: txt,
                    url: resUrl,
                  });
                  if (res === "copied") {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }
                }}
                className="px-2.5 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-colors flex items-center gap-1 cursor-pointer shadow-2xs"
                title="Share points table link & standings with your squad"
              >
                <span>📤</span>
                <span>Share Table</span>
              </button>
              {overallStandings.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyStandings}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors flex items-center gap-1 cursor-pointer"
                    title="Copy formatted standings to clipboard"
                  >
                    <span>{copied ? "✓" : "📋"}</span>
                    <span>{copied ? "Copied!" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleWhatsAppShare}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#20bd5a] text-black transition-colors flex items-center gap-1 cursor-pointer shadow-2xs"
                    title="Share standings to WhatsApp squad group"
                  >
                    <svg className="w-3.5 h-3.5 fill-black shrink-0" viewBox="0 0 24 24">
                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                    </svg>
                    <span>WhatsApp</span>
                  </button>
                </>
              )}
              {selectedEventId && (
                <Link
                  href={`/results/${selectedEventId}`}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors flex items-center gap-1 cursor-pointer"
                  title="Open the full, shareable results page"
                >
                  <span>🔗</span>
                  <span>Full page</span>
                </Link>
              )}
            </div>
          )}
        </div>

        {/* Search input for large tournaments */}
        {activeTab !== "poster" && overallStandings.length > 5 && (
          <div className="relative">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search squad name in standings…"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-8 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-indigo-600 transition-colors shadow-2xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear squad search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 text-[10px] font-black flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* ── VIEW 1: OVERALL STANDINGS ── */}
        {activeTab === "overall" && (
          <>
            {overallStandings.length > 0 ? (
              <div className="space-y-4">
                {/* Top 3 Podium */}
                {!search && (
                  <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center pt-1">
                    {/* 2nd Place */}
                    <div className="rounded-2xl bg-slate-100 border border-slate-200 p-3 flex flex-col items-center justify-end">
                      <span className="text-2xl mb-1">🥈</span>
                      <span className="text-[10px] font-extrabold uppercase text-slate-500">2nd Place</span>
                      <p className="font-black text-xs sm:text-sm text-slate-900 truncate max-w-full">
                        {top2?.teamName || "—"}
                      </p>
                      <p className="text-xs font-mono font-bold text-blue-700">{top2?.totalPoints ?? 0} PTS</p>
                    </div>

                    {/* 1st Place (Champion) */}
                    <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-3.5 flex flex-col items-center justify-end shadow-sm">
                      <span className="text-3xl mb-1">👑</span>
                      <span className="text-[10px] font-black uppercase text-amber-700">Champion</span>
                      <p className="font-black text-sm sm:text-base text-slate-900 truncate max-w-full">
                        {top1?.teamName || "—"}
                      </p>
                      <p className="text-sm font-mono font-black text-amber-800">{top1?.totalPoints ?? 0} PTS</p>
                      {top1?.wwcd > 0 && (
                        <span className="text-[9px] bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full font-bold mt-1">
                          🍗 {top1.wwcd} WWCD
                        </span>
                      )}
                    </div>

                    {/* 3rd Place */}
                    <div className="rounded-2xl bg-amber-50/40 border border-amber-200 p-3 flex flex-col items-center justify-end">
                      <span className="text-2xl mb-1">🥉</span>
                      <span className="text-[10px] font-extrabold uppercase text-amber-800">3rd Place</span>
                      <p className="font-black text-xs sm:text-sm text-slate-900 truncate max-w-full">
                        {top3?.teamName || "—"}
                      </p>
                      <p className="text-xs font-mono font-bold text-blue-700">{top3?.totalPoints ?? 0} PTS</p>
                    </div>
                  </div>
                )}

                {/* Standings Table */}
                <div className="rounded-2xl border border-slate-200 overflow-x-auto shadow-2xs">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-extrabold uppercase text-[10px]">
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Squad</th>
                        <th className="py-2.5 px-2 text-center">Matches</th>
                        <th className="py-2.5 px-2 text-center">WWCD 🍗</th>
                        <th className="py-2.5 px-2 text-right">Place</th>
                        <th className="py-2.5 px-2 text-right">Kills</th>
                        <th className="py-2.5 px-2 text-center">Pen/Comp</th>
                        <th className="py-2.5 px-3 text-right font-black text-indigo-700">Total Pts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                      {filteredOverall.map((s) => (
                        <tr
                          key={s.teamName}
                          className={
                            s.disqualified
                              ? "bg-red-50/70"
                              : s.rank === 1
                              ? "bg-amber-50/60 font-bold"
                              : "hover:bg-slate-50"
                          }
                        >
                          <td className="py-2.5 px-3 font-mono font-black text-slate-500">
                            {s.disqualified ? "🚫" : s.rank === 1 ? "🥇" : s.rank === 2 ? "🥈" : s.rank === 3 ? "🥉" : `#${s.rank}`}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={s.disqualified ? "line-through text-red-700" : ""}>{s.teamName}</span>
                              {s.disqualified && (
                                <span className="text-[9px] font-black bg-red-600 text-white px-1.5 py-0.5 rounded">DQ</span>
                              )}
                            </div>
                            {(s.restrictedItems.length > 0 || s.penaltyReasons.length > 0 || s.bonusReasons.length > 0) && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {s.restrictedItems.map((item) => (
                                  <span key={item} className="text-[9px] font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                                    ⛔ {item}
                                  </span>
                                ))}
                                {s.penaltyReasons.map((r, ri) => (
                                  <span key={ri} className="text-[9px] text-red-600 font-semibold">• {r}</span>
                                ))}
                                {s.bonusReasons.map((b, bi) => (
                                  <span key={bi} className="text-[9px] text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded">
                                    🛡️ {b}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-500 font-mono">{s.matchesPlayed}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-amber-600">
                            {s.wwcd > 0 ? `${s.wwcd} 🍗` : "—"}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600">{s.placementPoints}</td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600">{s.killPoints}</td>
                          <td className="py-2.5 px-2 text-center font-mono text-[10px] whitespace-nowrap">
                            {s.penaltyPoints > 0 && (
                              <span className="inline-block bg-red-100 text-red-700 font-black px-1.5 py-0.5 rounded mr-1">
                                -{s.penaltyPoints}
                              </span>
                            )}
                            {s.bonusPoints > 0 && (
                              <span className="inline-block bg-emerald-100 text-emerald-700 font-black px-1.5 py-0.5 rounded">
                                +{s.bonusPoints}
                              </span>
                            )}
                            {s.penaltyPoints === 0 && s.bonusPoints === 0 && "—"}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono font-black text-sm ${s.disqualified || s.totalPoints < 0 ? "text-red-600" : "text-indigo-700"}`}>
                            {s.totalPoints}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Rule Violations, Restricted Items & Victim Compensation Notice */}
                {overallStandings.some((s) => s.disqualified || s.penaltyPoints > 0 || s.bonusPoints > 0 || s.restrictedItems.length > 0) && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
                    <p className="text-[11px] font-black text-slate-900 uppercase tracking-wider">
                      ⚖️ Official Discipline, Restricted Items & Fair-Play Compensation
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {overallStandings
                        .filter((s) => s.disqualified || s.penaltyPoints > 0 || s.bonusPoints > 0 || s.restrictedItems.length > 0)
                        .map((s) => (
                          <div key={`pub-log-${s.teamName}`} className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-black text-slate-900">{s.teamName}</span>
                              <div className="flex items-center gap-1">
                                {s.disqualified && <span className="text-[9px] font-black bg-red-600 text-white px-1.5 py-0.5 rounded">DQ</span>}
                                {s.penaltyPoints > 0 && <span className="text-[9px] font-black bg-red-100 text-red-700 px-1.5 py-0.5 rounded">-{s.penaltyPoints} PTS</span>}
                                {s.bonusPoints > 0 && <span className="text-[9px] font-black bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">+{s.bonusPoints} COMP</span>}
                              </div>
                            </div>
                            {s.restrictedItems.length > 0 && (
                              <p className="text-[11px] font-bold text-red-700">
                                Restricted items: {s.restrictedItems.join(", ")}
                              </p>
                            )}
                            {s.penaltyReasons.length > 0 && (
                              <p className="text-[10px] text-slate-600">{s.penaltyReasons.join(" | ")}</p>
                            )}
                            {s.bonusReasons.length > 0 && (
                              <p className="text-[10px] text-emerald-700 font-semibold">{s.bonusReasons.join(" | ")}</p>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center space-y-2">
                <span className="text-3xl">⏱️</span>
                <p className="font-bold text-slate-800 text-sm">Match in Progress or Calculating</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Points table will be officially published once the host finishes tallying results for all 3 matches.
                </p>
              </div>
            )}
          </>
        )}

        {/* ── VIEW 2: INDIVIDUAL MATCH SCORES (MATCH 1, 2, or 3) ── */}
        {(activeTab === "match1" || activeTab === "match2" || activeTab === "match3") && (
          <div className="space-y-3">
            {filteredCurrentMatch.length > 0 ? (
              <div className="rounded-2xl border border-slate-200 overflow-x-auto shadow-2xs">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-extrabold uppercase text-[10px]">
                      <th className="py-2.5 px-3">Finish Rank</th>
                      <th className="py-2.5 px-3">Squad Name</th>
                      <th className="py-2.5 px-2 text-right">Place Pts</th>
                      <th className="py-2.5 px-2 text-right">Kills</th>
                      <th className="py-2.5 px-2 text-center">Pen/Comp</th>
                      <th className="py-2.5 px-3 text-right font-black text-indigo-700">Match Pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                    {filteredCurrentMatch.map((s, idx) => {
                      const isDq = Boolean(s.disqualified);
                      const placePts = isDq ? 0 : getBgmiPlacePoints(s.rank);
                      const kills = isDq ? 0 : s.kills || 0;
                      const pen = Math.max(0, Number(s.penaltyPoints) || 0);
                      const bon = Math.max(0, Number(s.bonusPoints) || 0);
                      const totalMatch = isDq ? -pen : placePts + kills - pen + bon;
                      return (
                        <tr
                          key={`${s.teamName}-${idx}`}
                          className={isDq ? "bg-red-50/70" : s.rank === 1 ? "bg-amber-50/60 font-bold" : "hover:bg-slate-50"}
                        >
                          <td className="py-2.5 px-3 font-mono font-black text-slate-600">
                            {isDq ? "🚫 DQ" : s.rank === 1 ? "🍗 Winner (#1)" : `#${s.rank}`}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            <span className={isDq ? "line-through text-red-700" : ""}>{s.teamName}</span>
                            {(s.restrictedItems?.length || s.penaltyReason || s.bonusReason) && (
                              <div className="mt-0.5 flex flex-wrap gap-1">
                                {(s.restrictedItems || []).map((ri) => (
                                  <span key={ri} className="text-[9px] font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                                    ⛔ {ri}
                                  </span>
                                ))}
                                {s.penaltyReason && <span className="text-[9px] text-red-600">• {s.penaltyReason}</span>}
                                {s.bonusReason && <span className="text-[9px] text-emerald-700 font-semibold">🛡️ {s.bonusReason}</span>}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600">{placePts}</td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600">{kills}</td>
                          <td className="py-2.5 px-2 text-center font-mono text-[10px]">
                            {pen > 0 && <span className="bg-red-100 text-red-700 font-black px-1.5 py-0.5 rounded mr-1">-{pen}</span>}
                            {bon > 0 && <span className="bg-emerald-100 text-emerald-700 font-black px-1.5 py-0.5 rounded">+{bon}</span>}
                            {pen === 0 && bon === 0 && "—"}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono font-black text-sm ${totalMatch < 0 || isDq ? "text-red-600" : "text-indigo-700"}`}>
                            {totalMatch}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                <span className="text-2xl">⏳</span>
                <p className="font-bold text-slate-800 text-xs">
                  No scores recorded yet for {activeTab.toUpperCase()}.
                </p>
                <p className="text-[11px] text-slate-500">
                  Scores will appear here once the match ends and the host submits the scoreboard.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── VIEW 3: OFFICIAL POSTER GRAPHIC ── */}
        {activeTab === "poster" && selectedEvent?.final_points_table_url && (
          <div className="space-y-3 text-center">
            <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-950 p-1 shadow-sm">
              <img
                src={selectedEvent.final_points_table_url}
                alt="Official Points Table Poster"
                className="w-full max-h-[60vh] object-contain rounded-xl mx-auto"
              />
            </div>
            <a
              href={selectedEvent.final_points_table_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-colors shadow-xs"
            >
              <span>🔍</span>
              <span>Open Full High-Resolution Poster</span>
            </a>
          </div>
        )}

        {/* Footer */}
        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span className="flex items-center gap-1.5 font-bold text-emerald-700">
            <span>🛡️</span>
            <span>Host Verified Official Results</span>
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
