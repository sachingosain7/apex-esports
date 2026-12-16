"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { playAlertTone } from "@/lib/lobbyComms";
import { isCompletedLobbyRemovedAfter3Am } from "@/lib/lobbyLifecycle";

export interface PlayerNotificationItem {
  id: string;
  kind: "confirmed" | "pending" | "idp_live" | "slot_list" | "rejected";
  title: string;
  subtitle: string;
  eventId: string;
  eventTitle: string;
  teamName: string;
  slotNumber: number | null;
  utr?: string;
  createdAt: string;
  hrefMyTournaments: string;
  hrefDiscord?: string;
}

const READ_STORAGE_KEY = "apex_player_read_notifs_v1";
const SOUND_PREF_KEY = "apex_player_notif_sound_v1";

function loadReadIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {}
  return new Set();
}

function saveReadIds(ids: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(Array.from(ids).slice(-80)));
  } catch {}
}

export function PlayerNotificationBell({ isAdmin = false }: { isAdmin?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlayerNotificationItem[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [hasNewPulse, setHasNewPulse] = useState(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const prevIdsRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    setReadIds(loadReadIds());
    try {
      const pref = localStorage.getItem(SOUND_PREF_KEY);
      if (pref === "off") setSoundEnabled(false);
    } catch {}
  }, []);

  const syncNotifications = useCallback(async (playChimeIfNew = true) => {
    if (typeof window === "undefined") return;
    setLoading(true);
    try {
      const utrs = new Set<string>();
      const phones = new Set<string>();

      // 1. Collect player references from active session, lookup history & auth metadata
      try {
        const lastQ = localStorage.getItem("apex_last_lookup_query");
        const lastMode = localStorage.getItem("apex_last_lookup_mode");
        if (lastQ) {
          const digits = lastQ.replace(/\D/g, "");
          if (lastMode === "utr" && digits.length === 12) utrs.add(digits);
          else if (digits.length >= 10) phones.add(digits.slice(-10));
        }

        const activeRaw = localStorage.getItem("apex_active_booking_session");
        if (activeRaw) {
          const act = JSON.parse(activeRaw);
          if (act.utr) utrs.add(String(act.utr).replace(/\D/g, ""));
          if (act.whatsapp) phones.add(String(act.whatsapp).replace(/\D/g, "").slice(-10));
        }

        const allSubsRaw = localStorage.getItem("apex_all_submissions");
        if (allSubsRaw) {
          const subs = JSON.parse(allSubsRaw);
          if (Array.isArray(subs)) {
            subs.forEach((s: { utr?: string; whatsapp?: string }) => {
              if (s.utr) utrs.add(String(s.utr).replace(/\D/g, ""));
              if (s.whatsapp) phones.add(String(s.whatsapp).replace(/\D/g, "").slice(-10));
            });
          }
        }

        const savedWa = localStorage.getItem("apex_saved_whatsapp");
        if (savedWa) phones.add(savedWa.replace(/\D/g, "").slice(-10));
      } catch {}

      try {
        const { data } = await supabase.auth.getUser();
        const metaWa = data.user?.user_metadata?.whatsapp;
        if (metaWa) phones.add(String(metaWa).replace(/\D/g, "").slice(-10));
      } catch {}

      if (utrs.size === 0 && phones.size === 0) {
        setItems([]);
        setLoading(false);
        return;
      }

      const phoneVariants: string[] = [];
      phones.forEach((p10) => {
        if (p10.length === 10) {
          phoneVariants.push(p10, `91${p10}`, `+91${p10}`);
        }
      });

      // 2. Query registrations & payments for this player
      const regMap = new Map<
        string,
        {
          id: string;
          event_id: string;
          order_id: string;
          team_name: string;
          status: string;
          slot_number: number | null;
          created_at: string;
          utr?: string;
        }
      >();

      const payStatusByOrder = new Map<string, { status: string; utr: string }>();

      if (utrs.size > 0) {
        const { data: pays } = await supabase
          .from("payments")
          .select("order_id, utr, status")
          .in("utr", Array.from(utrs));
        if (pays && pays.length > 0) {
          const ordIds = pays.map((p) => p.order_id).filter(Boolean);
          pays.forEach((p) => payStatusByOrder.set(p.order_id, { status: p.status, utr: p.utr }));
          if (ordIds.length > 0) {
            const { data: rByOrd } = await supabase
              .from("registrations")
              .select("id, event_id, order_id, team_name, status, slot_number, created_at")
              .in("order_id", ordIds);
            (rByOrd || []).forEach((r) =>
              regMap.set(r.id, { ...r, utr: payStatusByOrder.get(r.order_id)?.utr })
            );
          }
        }
      }

      if (phoneVariants.length > 0) {
        const { data: rByPhone } = await supabase
          .from("registrations")
          .select("id, event_id, order_id, team_name, status, slot_number, created_at")
          .in("whatsapp", phoneVariants)
          .order("created_at", { ascending: false })
          .limit(20);
        if (rByPhone && rByPhone.length > 0) {
          const ordIds = rByPhone.map((r) => r.order_id).filter(Boolean);
          if (ordIds.length > 0) {
            const { data: pByOrd } = await supabase
              .from("payments")
              .select("order_id, utr, status")
              .in("order_id", ordIds);
            (pByOrd || []).forEach((p) =>
              payStatusByOrder.set(p.order_id, { status: p.status, utr: p.utr })
            );
          }
          rByPhone.forEach((r) => {
            if (!regMap.has(r.id)) {
              regMap.set(r.id, { ...r, utr: payStatusByOrder.get(r.order_id)?.utr });
            }
          });
        }
      }

      const regList = Array.from(regMap.values());
      if (regList.length === 0) {
        setItems([]);
        setLoading(false);
        return;
      }

      const eventIds = Array.from(new Set(regList.map((r) => r.event_id)));
      const { data: evRows } = await supabase
        .from("events")
        .select(
          "id, title, starts_at, status, room_id, room_password, is_slot_list_published, slot_range_start, custom_slot_assignments"
        )
        .in("id", eventIds);

      const evMap = new Map(
        (evRows || []).map((e) => [e.id, e])
      );

      const built: PlayerNotificationItem[] = [];

      regList.forEach((r) => {
        const ev = evMap.get(r.event_id);
        if (!ev || isCompletedLobbyRemovedAfter3Am(ev)) return;

        const pay = payStatusByOrder.get(r.order_id);
        const payStatus = pay?.status;
        const isConfirmed = r.status === "confirmed" || payStatus === "approved";
        const isRejected = r.status === "cancelled" || payStatus === "rejected";

        const customSlots = (ev.custom_slot_assignments as Record<string, number>) || {};
        const isSlotPub = Boolean(ev.is_slot_list_published);
        const resolvedSlot =
          r.slot_number || customSlots[r.id] || customSlots[r.team_name] || null;

        const lookupParam = r.utr
          ? `?utr=${r.utr}`
          : phoneVariants[0]
          ? `?q=${phoneVariants[0].slice(-10)}`
          : "";
        const hrefMy = `/my-tournaments${lookupParam}`;
        const hrefDiscord = `/comms?event=${ev.id}`;

        if (isRejected) {
          built.push({
            id: `rej:${r.id}`,
            kind: "rejected",
            title: `❌ Slot Payment Rejected — ${ev.title}`,
            subtitle: `Team ${r.team_name} · Tap to view details or contact Host`,
            eventId: ev.id,
            eventTitle: ev.title,
            teamName: r.team_name,
            slotNumber: null,
            utr: r.utr,
            createdAt: r.created_at,
            hrefMyTournaments: hrefMy,
          });
          return;
        }

        if (!isConfirmed) {
          built.push({
            id: `pend:${r.id}`,
            kind: "pending",
            title: `⏳ Slot Reserved in ${ev.title}`,
            subtitle: `Team ${r.team_name} · Verification in progress (tap to check)`,
            eventId: ev.id,
            eventTitle: ev.title,
            teamName: r.team_name,
            slotNumber: null,
            utr: r.utr,
            createdAt: r.created_at,
            hrefMyTournaments: hrefMy,
          });
          return;
        }

        // Confirmed slot notification
        const slotText =
          isSlotPub && resolvedSlot
            ? `Official Slot #${resolvedSlot} Allotted!`
            : resolvedSlot
            ? `Slot #${resolvedSlot} Confirmed!`
            : "Slot Confirmed & Paid!";

        built.push({
          id: `conf:${r.id}:${resolvedSlot || "ok"}`,
          kind: "confirmed",
          title: `✅ ${slotText} — ${ev.title}`,
          subtitle: `Team ${r.team_name} · Tap for Room IDP or Discord Chat & Voice`,
          eventId: ev.id,
          eventTitle: ev.title,
          teamName: r.team_name,
          slotNumber: resolvedSlot,
          utr: r.utr,
          createdAt: r.created_at,
          hrefMyTournaments: hrefMy,
          hrefDiscord,
        });

        // Room ID & Password Released Notification
        if (ev.room_id && ev.room_id.trim().length > 0 && !ev.room_id.includes("PENDING")) {
          built.push({
            id: `idp:${r.id}:${ev.room_id}`,
            kind: "idp_live",
            title: `🔑 Room ID & Password LIVE — ${ev.title}`,
            subtitle: `Team ${r.team_name}${resolvedSlot ? ` · Slot #${resolvedSlot}` : ""} · Tap to copy Room ID`,
            eventId: ev.id,
            eventTitle: ev.title,
            teamName: r.team_name,
            slotNumber: resolvedSlot,
            utr: r.utr,
            createdAt: r.created_at,
            hrefMyTournaments: hrefMy,
            hrefDiscord,
          });
        }

        // Official Slot List Published Notification
        if (isSlotPub && resolvedSlot) {
          built.push({
            id: `slotlist:${r.id}:${resolvedSlot}`,
            kind: "slot_list",
            title: `🎯 Slot List Published: You are Slot #${resolvedSlot}`,
            subtitle: `${ev.title} · Join ONLY Slot #${resolvedSlot} in BGMI room`,
            eventId: ev.id,
            eventTitle: ev.title,
            teamName: r.team_name,
            slotNumber: resolvedSlot,
            utr: r.utr,
            createdAt: r.created_at,
            hrefMyTournaments: hrefMy,
            hrefDiscord,
          });
        }
      });

      built.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      // Detect newly arrived notification IDs to trigger chime + visual pulse
      if (initialLoadedRef.current && playChimeIfNew) {
        const hasNew = built.some((it) => !prevIdsRef.current.has(it.id));
        if (hasNew) {
          setHasNewPulse(true);
          if (soundEnabledRef.current) {
            playAlertTone("join");
          }
        }
      }

      prevIdsRef.current = new Set(built.map((b) => b.id));
      initialLoadedRef.current = true;
      setItems(built);
    } catch {
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    syncNotifications(false);

    const onSync = () => syncNotifications(true);
    window.addEventListener("storage", onSync);
    window.addEventListener("focus", onSync);

    const channelId = `player-bell-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ch = supabase
      .channel(channelId)
      .on("postgres_changes", { event: "*", schema: "public", table: "registrations" }, () => {
        syncNotifications(true);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, () => {
        syncNotifications(true);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "events" }, () => {
        syncNotifications(true);
      })
      .subscribe();

    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);

    return () => {
      window.removeEventListener("storage", onSync);
      window.removeEventListener("focus", onSync);
      supabase.removeChannel(ch);
      document.removeEventListener("mousedown", handleOutside);
    };
  }, [syncNotifications]);

  const unreadCount = useMemo(
    () => items.filter((it) => !readIds.has(it.id)).length,
    [items, readIds]
  );

  const markRead = (id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveReadIds(next);
      return next;
    });
  };

  const markAllRead = () => {
    const next = new Set(readIds);
    items.forEach((it) => next.add(it.id));
    setReadIds(next);
    saveReadIds(next);
    setHasNewPulse(false);
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem(SOUND_PREF_KEY, next ? "on" : "off");
    } catch {}
    if (next) playAlertTone("message");
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          setHasNewPulse(false);
          if (next) syncNotifications(false);
        }}
        className={`relative h-9 w-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
          unreadCount > 0 || hasNewPulse
            ? "bg-[#FFB800]/20 border-[#FFB800]/60 text-[#FFB800] hover:bg-[#FFB800]/30"
            : "bg-white/10 border-white/20 text-slate-200 hover:bg-white/20"
        }`}
        aria-label="Your Slot & Match Notifications"
        title="Slot, IDP & Discord Match Notifications"
      >
        <span className="text-base">🔔</span>
        {unreadCount > 0 && (
          <>
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-[#0A1128] shadow-sm">
              {unreadCount}
            </span>
            {hasNewPulse && (
              <span className="absolute -top-1.5 -right-1.5 w-[18px] h-[18px] rounded-full bg-rose-400 animate-ping opacity-70 pointer-events-none" />
            )}
          </>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-12 w-[calc(100vw-16px)] sm:w-[370px] bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="bg-[#0A1128] text-white px-4 py-3 flex items-center justify-between border-b border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-base">🔔</span>
              <div>
                <p className="text-xs font-black">Slot &amp; Match Notifications</p>
                <p className="text-[10px] text-slate-300">
                  {unreadCount > 0
                    ? `${unreadCount} unread update${unreadCount > 1 ? "s" : ""}`
                    : "Real-time slot & IDP alerts"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleSound}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-slate-200 cursor-pointer"
                title={soundEnabled ? "Notification sound ON" : "Notification sound muted"}
              >
                {soundEnabled ? "🔊 Sound" : "🔇 Muted"}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-amber-300 cursor-pointer"
                >
                  Read all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-slate-300 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Admin Quick Jump Strip inside Bell */}
          {isAdmin && (
            <div className="bg-indigo-50 border-b border-indigo-200 px-3.5 py-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-indigo-950">
                ⚡ Host Quick Access
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    router.push("/comms");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#5865F2] text-white text-[10px] font-black cursor-pointer"
                >
                  💬 Match Discord
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    router.push("/admin");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#0A1128] text-white text-[10px] font-black cursor-pointer"
                >
                  Admin →
                </button>
              </div>
            </div>
          )}

          {/* Notifications List */}
          <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">
                Checking your booked slots…
              </div>
            ) : items.length === 0 ? (
              <div className="p-7 text-center space-y-2">
                <span className="text-3xl block">🎮</span>
                <p className="text-xs font-black text-slate-800">No Slot Notifications Yet</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Once you book a slot in any scrim or tournament, your slot number, Room ID alerts, and Discord Match Chat links will appear right here!
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    router.push("/my-tournaments");
                  }}
                  className="mt-1 px-3.5 py-2 rounded-xl bg-[#FFB800] text-slate-950 text-xs font-black cursor-pointer"
                >
                  Look Up My Slot by UTR →
                </button>
              </div>
            ) : (
              items.map((item) => {
                const isUnread = !readIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 transition-colors space-y-2 ${
                      isUnread ? "bg-amber-50/60" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isUnread && (
                            <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                          )}
                          <p className="text-xs font-black text-slate-900 leading-snug">
                            {item.title}
                          </p>
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {item.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          markRead(item.id);
                          setOpen(false);
                          router.push(item.hrefMyTournaments);
                        }}
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 text-[11px] font-black cursor-pointer"
                      >
                        🔑 Slot &amp; IDP Info
                      </button>
                      {item.hrefDiscord && (
                        <button
                          type="button"
                          onClick={() => {
                            markRead(item.id);
                            setOpen(false);
                            router.push(item.hrefDiscord!);
                          }}
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-white text-[11px] font-black cursor-pointer"
                        >
                          💬 Discord Chat &amp; Voice
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
