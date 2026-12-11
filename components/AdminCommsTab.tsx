"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { VerifiedSquadSummary } from "@/lib/lobbyComms";
import { LobbyCommsHub } from "@/components/LobbyCommsHub";
import { isCompletedLobbyRemovedAfter3Am } from "@/lib/lobbyLifecycle";

type CommsEventOption = {
  id: string;
  title: string;
  mode: string | null;
  starts_at: string;
  status: string;
  filled_slots: number;
  max_slots: number;
  slot_range_start?: number | null;
  custom_slot_assignments?: Record<string, number> | null;
};

interface AdminCommsTabProps {
  showToast: (m: string, t: "success" | "error") => void;
  initialEventId?: string | null;
  initialSubTab?: "general" | "private" | "voice";
}

export function AdminCommsTab({
  showToast,
  initialEventId = null,
  initialSubTab = "general",
}: AdminCommsTabProps) {
  const [events, setEvents] = useState<CommsEventOption[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>(initialEventId || "");
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [verifiedSquads, setVerifiedSquads] = useState<VerifiedSquadSummary[]>([]);
  const [loadingSquads, setLoadingSquads] = useState(false);

  // Respect updates to initialEventId if admin clicked a notification or lobby shortcut
  useEffect(() => {
    if (initialEventId) {
      setSelectedEventId(initialEventId);
    }
  }, [initialEventId]);

  const loadEvents = useCallback(async () => {
    setLoadingEvents(true);
    try {
      const { data, error } = await supabase
        .from("events")
        .select("id, title, mode, starts_at, status, filled_slots, max_slots, slot_range_start, custom_slot_assignments")
        .neq("status", "cancelled")
        .order("starts_at", { ascending: false })
        .limit(40);

      if (error) {
        showToast(error.message, "error");
        setLoadingEvents(false);
        return;
      }

      const list = ((data || []) as CommsEventOption[]).filter(
        (e) => !isCompletedLobbyRemovedAfter3Am(e)
      );
      // Sort live & open lobbies to the top
      const sorted = [...list].sort((a, b) => {
        const rank = (s: string) => (s === "live" ? 0 : s === "open" ? 1 : 2);
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
      });

      setEvents(sorted);
      setSelectedEventId((prev) => {
        if (prev && sorted.some((e) => e.id === prev)) return prev;
        return sorted[0]?.id || "";
      });
    } catch (e: unknown) {
      showToast((e as Error).message || "Failed to load lobbies", "error");
    } finally {
      setLoadingEvents(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const activeEvent = events.find((e) => e.id === selectedEventId) || null;

  const loadSquadsForLobby = useCallback(async () => {
    if (!activeEvent) {
      setVerifiedSquads([]);
      return;
    }
    setLoadingSquads(true);
    try {
      const { data } = await supabase
        .from("registrations")
        .select("id, team_name, whatsapp, slot_number, status, created_at")
        .eq("event_id", activeEvent.id)
        .in("status", ["confirmed", "approved", "paid"])
        .order("created_at", { ascending: true });

      const customSlots = activeEvent.custom_slot_assignments || {};
      const startSlot = activeEvent.slot_range_start ?? 5;

      const mapped: VerifiedSquadSummary[] = (data || []).map((r, idx) => ({
        registration_id: r.id,
        team_name: r.team_name,
        whatsapp: r.whatsapp,
        slot_number:
          r.slot_number ||
          customSlots[r.id] ||
          customSlots[r.team_name] ||
          startSlot + idx,
      }));

      setVerifiedSquads(mapped);
    } catch {
      setVerifiedSquads([]);
    } finally {
      setLoadingSquads(false);
    }
  }, [activeEvent]);

  useEffect(() => {
    loadSquadsForLobby();
  }, [loadSquadsForLobby]);

  if (loadingEvents) {
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center">
        <div className="w-8 h-8 border-2 border-slate-300 border-t-[#FFB800] rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs font-bold text-slate-500">Loading Match Lobbies…</p>
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center space-y-2">
        <span className="text-4xl block">🎙️</span>
        <h3 className="text-base font-black text-slate-900">No Active Match Lobbies</h3>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">
          Create or publish a lobby first to moderate its General Chat, Private Squad DMs, Photo Reports, and Discord Voice Room.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Lobby Selector Strip (Ergonomic Mobile Scroll + Select) ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
              <span>🎙️</span>
              <span>Match-Scoped Chat &amp; Discord Voice Hub</span>
            </h2>
            <p className="text-[11px] text-slate-500">
              Select a match lobby below. Chats, screenshots, and voice calls stay strictly isolated to slot buyers of that match.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              loadEvents();
              loadSquadsForLobby();
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-black bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer flex items-center gap-1"
          >
            <span>🔄</span>
            <span>Sync</span>
          </button>
        </div>

        {/* Horizontal Touch-Friendly Lobby Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {events.map((ev) => {
            const isSel = ev.id === selectedEventId;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => setSelectedEventId(ev.id)}
                className={`px-3.5 py-2.5 rounded-xl border text-left transition-all shrink-0 cursor-pointer min-w-[175px] ${
                  isSel
                    ? "bg-[#0A1128] text-white border-[#FFB800] ring-2 ring-[#FFB800]/30 shadow-sm"
                    : "bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                      ev.status === "live"
                        ? "bg-emerald-500 text-slate-950"
                        : ev.status === "open"
                        ? "bg-blue-500 text-white"
                        : "bg-slate-600 text-white"
                    }`}
                  >
                    {ev.status}
                  </span>
                  <span className="text-[10px] font-mono opacity-75">
                    {ev.filled_slots}/{ev.max_slots}
                  </span>
                </div>
                <p className="text-xs font-black truncate max-w-[190px]">{ev.title}</p>
                <p className="text-[10px] opacity-70 font-mono">
                  {new Date(ev.starts_at).toLocaleString("en-IN", {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: "Asia/Kolkata",
                  })}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Embedded Comms & Voice Hub for Selected Lobby ── */}
      {activeEvent && (
        <div className="relative">
          {loadingSquads && (
            <div className="text-[11px] font-bold text-indigo-700 mb-1.5 px-1">
              Syncing verified slot roster for {activeEvent.title}…
            </div>
          )}
          <LobbyCommsHub
            key={activeEvent.id}
            eventId={activeEvent.id}
            eventTitle={activeEvent.title}
            mode="admin"
            verifiedSquads={verifiedSquads}
            servers={events.map((ev) => ({
              id: ev.id,
              title: ev.title,
              status: ev.status,
            }))}
            onSelectServer={(id) => setSelectedEventId(id)}
            embedded={true}
            defaultTab={initialSubTab}
          />
        </div>
      )}
    </div>
  );
}
