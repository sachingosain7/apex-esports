"use client";

// ============================================================
// Uprising Esports — Unified Notification Center (Players + Admins)
//
//  * One bell, one panel, used by every screen (web + APK WebView).
//  * Reads the server-generated feed from /api/notifications so the
//    read-state and history are shared across devices (unlike the old
//    localStorage-only bell).
//  * Players see their alerts grouped by flow (Bookings / Payments /
//    Room IDP / Wallet / Tips / Account).
//  * Admins get a TASK QUEUE divided by the exact workflow to action
//    (Payments / Lobbies / Top-ups / Payouts / Users).
//  * On the web a new alert slides in as a small toast near the bell,
//    then shrinks/moves up into the bell icon and becomes a badge —
//    tap the bell to open it and jump straight to the right page.
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { playAlertTone } from "@/lib/lobbyComms";
import {
  ADMIN_TABS,
  PLAYER_TABS,
  categoryMeta,
  type NotificationDTO,
  type NotificationFeed,
} from "@/lib/notificationTypes";

// ── Shared state across every mounted bell (a page may render more than one) ──
// The first-mounted instance owns the toast stack; every instance shares the
// "already announced" set so a new alert is toasted exactly once.
const toastHosts = new Map<number, (items: NotificationDTO[]) => void>();
let toastHostSeq = 0;
const announcedIds = new Set<string>();
let seedDone = false;

function emitToasts(items: NotificationDTO[]) {
  const host = toastHosts.values().next().value as
    | ((items: NotificationDTO[]) => void)
    | undefined;
  if (host) host(items);
}

const TONE_CLASS: Record<string, string> = {
  amber: "bg-amber-100 text-amber-700 border-amber-200",
  emerald: "bg-emerald-100 text-emerald-700 border-emerald-200",
  sky: "bg-sky-100 text-sky-700 border-sky-200",
  violet: "bg-violet-100 text-violet-700 border-violet-200",
  rose: "bg-rose-100 text-rose-700 border-rose-200",
  slate: "bg-slate-100 text-slate-700 border-slate-200",
};

/** Read the persisted sound preference (SSR-safe; defaults to on). */
function readSoundPreference(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem("apex_player_notif_sound_v1") !== "off";
  } catch {
    return true;
  }
}

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!t) return "";
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** Recover the identity a logged-out player used when booking (phone / email). */
function collectGuestIdentity(): { whatsapp: string | null; email: string | null } {
  let whatsapp: string | null = null;
  let email: string | null = null;
  if (typeof window === "undefined") return { whatsapp, email };
  try {
    const savedWa = localStorage.getItem("apex_saved_whatsapp");
    if (savedWa) whatsapp = savedWa;

    const lastQ = localStorage.getItem("apex_last_lookup_query");
    const lastMode = localStorage.getItem("apex_last_lookup_mode");
    if (lastQ) {
      const digits = lastQ.replace(/\D/g, "");
      const isUtr = lastMode === "utr" && digits.length === 12;
      if (!isUtr && digits.length >= 10) whatsapp = whatsapp || lastQ;
    }

    const activeRaw = localStorage.getItem("apex_active_booking_session");
    if (activeRaw) {
      const act = JSON.parse(activeRaw) as { whatsapp?: string; email?: string };
      if (act.whatsapp) whatsapp = whatsapp || act.whatsapp;
      if (act.email) email = act.email;
    }

    const allSubsRaw = localStorage.getItem("apex_all_submissions");
    if (allSubsRaw) {
      const subs = JSON.parse(allSubsRaw);
      if (Array.isArray(subs) && subs.length > 0) {
        const last = subs[subs.length - 1] as { whatsapp?: string; email?: string };
        if (last?.whatsapp) whatsapp = whatsapp || last.whatsapp;
        if (last?.email) email = email || last.email;
      }
    }
  } catch {}
  return { whatsapp, email };
}

// ─────────────────────────────────────────────────────────────────────────────

export function PlayerNotificationBell({ isAdmin = false }: { isAdmin?: boolean }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const onAdminConsole = isAdmin && pathname.startsWith("/admin");

  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"user" | "admin">(onAdminConsole ? "admin" : "user");
  const [activeTab, setActiveTab] = useState("all");
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(readSoundPreference);
  const [hasNewPulse, setHasNewPulse] = useState(false);
  const [toasts, setToasts] = useState<NotificationDTO[]>([]);
  const [browserNotifPerm, setBrowserNotifPerm] = useState<NotificationPermission | "unsupported">("unsupported");

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setBrowserNotifPerm(Notification.permission);
    }
  }, []);

  const requestPhoneAlerts = useCallback(async () => {
    try {
      window.UprisingNative?.requestNotificationPermission?.();
    } catch {}
    if (typeof window !== "undefined" && "Notification" in window) {
      try {
        const res = await Notification.requestPermission();
        setBrowserNotifPerm(res);
      } catch {}
    }
  }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  const soundEnabledRef = useRef(soundEnabled);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // ── Fetch the feed from the server (single source of truth) ──────────────
  const fetchFeed = useCallback(async (announce: boolean) => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token || "";
      const guest = collectGuestIdentity();
      const qs = new URLSearchParams();
      if (guest.whatsapp) qs.set("whatsapp", guest.whatsapp);
      if (guest.email) qs.set("email", guest.email);

      const res = await fetch(`/api/notifications${qs.toString() ? `?${qs}` : ""}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { feed?: NotificationFeed; deviceToken?: string | null };
      if (json.deviceToken) {
        try {
          window.UprisingNative?.setNotificationIdentity?.(json.deviceToken);
        } catch {}
      }
      const nextFeed = json.feed;
      if (!nextFeed) return;

      const wasSeeded = seedDone;
      const fresh = nextFeed.items.filter((it) => !it.read && !announcedIds.has(it.id));
      nextFeed.items.forEach((it) => announcedIds.add(it.id));
      seedDone = true;

      if (wasSeeded && announce && fresh.length > 0) {
        setHasNewPulse(true);
        if (soundEnabledRef.current) playAlertTone("join");
        emitToasts(fresh.slice(0, 3));
        window.setTimeout(() => setHasNewPulse(false), 4500);

        // Deliver alerts into the Android status bar (APK) or mobile/desktop browser tray
        fresh.slice(0, 3).forEach((item) => {
          try {
            if (window.UprisingNative?.showSystemNotification) {
              window.UprisingNative.showSystemNotification(
                item.id,
                item.title,
                item.body || "",
                item.href || "/my-tournaments",
                item.category || "idp"
              );
              return;
            }
          } catch {}

          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            try {
              const n = new Notification(item.title, {
                body: item.body || "",
                icon: "/uprising-logo.jpg",
                tag: `upr-${item.id}`,
              });
              n.onclick = () => {
                window.focus();
                if (item.href) router.push(item.href);
                n.close();
              };
            } catch {}
          }
        });
      }

      setFeed(nextFeed);
    } catch {
      // keep the last good feed on transient failures
    } finally {
      setLoading(false);
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => fetchFeed(true), 1400);
  }, [fetchFeed]);

  // ── Boot + poll + focus + realtime refresh ───────────────────────────────
  useEffect(() => {
    const boot = window.setTimeout(() => fetchFeed(false), 0);

    const interval = window.setInterval(() => fetchFeed(true), 30000);
    const onFocus = () => fetchFeed(true);
    const onVisibility = () => {
      if (document.visibilityState === "visible") fetchFeed(true);
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const onManualRefresh = () => fetchFeed(true);
    window.addEventListener("apex-notifications-refresh", onManualRefresh);

    const ch = supabase
      .channel(`notif-sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "registrations" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, scheduleRefresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "events" }, scheduleRefresh)
      .subscribe();

    return () => {
      window.clearTimeout(boot);
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("apex-notifications-refresh", onManualRefresh);
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      supabase.removeChannel(ch);
    };
  }, [fetchFeed, scheduleRefresh]);

  // ── Nowhere to click closes the panel ────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // ── Register as a toast host (first mounted instance wins) ───────────────
  const pushToasts = useCallback((items: NotificationDTO[]) => {
    setToasts((prev) => {
      const have = new Set(prev.map((p) => p.id));
      const add = items.filter((i) => !have.has(i.id));
      return [...prev, ...add].slice(-3);
    });
  }, []);

  useEffect(() => {
    const id = ++toastHostSeq;
    toastHosts.set(id, pushToasts);
    return () => {
      toastHosts.delete(id);
    };
  }, [pushToasts]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // ── Derived tab / list data ──────────────────────────────────────────────
  const scopedItems = useMemo(
    () => (feed ? feed.items.filter((i) => i.audience === scope) : []),
    [feed, scope]
  );
  const tabs = scope === "admin" ? ADMIN_TABS : PLAYER_TABS;
  const activeTabDef = useMemo(
    () => tabs.find((t) => t.id === activeTab) || tabs[0],
    [tabs, activeTab]
  );
  const visibleItems = useMemo(
    () => (activeTabDef.cats ? scopedItems.filter((i) => activeTabDef.cats!.includes(i.category)) : scopedItems),
    [scopedItems, activeTabDef]
  );

  const scopeUnread = scope === "admin" ? feed?.adminUnread || 0 : feed?.userUnread || 0;
  const actionRequired = scopedItems.filter((i) => i.requiresAction && !i.read).length;

  const tabUnread = useCallback(
    (cats: string[] | null) =>
      cats ? scopedItems.filter((i) => !i.read && cats.includes(i.category)).length : scopeUnread,
    [scopedItems, scopeUnread]
  );

  // ── Actions ──────────────────────────────────────────────────────────────
  const authHeader = useCallback(async (): Promise<HeadersInit | undefined> => {
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token || "";
    return token ? { Authorization: `Bearer ${token}` } : undefined;
  }, []);

  const postAction = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        const headers = await authHeader();
        await fetch("/api/notifications", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(headers || {}) },
          body: JSON.stringify(body),
        });
      } catch {}
    },
    [authHeader]
  );

  const optimisticRead = useCallback((id: string) => {
    setFeed((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((i) => (i.id === id ? { ...i, read: true } : i));
      const wasUnread = prev.items.find((i) => i.id === id && !i.read);
      if (!wasUnread) return { ...prev, items };
      return {
        ...prev,
        items,
        userUnread: wasUnread.audience === "user" ? Math.max(0, prev.userUnread - 1) : prev.userUnread,
        adminUnread: wasUnread.audience === "admin" ? Math.max(0, prev.adminUnread - 1) : prev.adminUnread,
        adminByCategory: wasUnread.audience === "admin"
          ? { ...prev.adminByCategory, [wasUnread.category]: Math.max(0, (prev.adminByCategory[wasUnread.category] || 1) - 1) }
          : prev.adminByCategory,
      };
    });
  }, []);

  const openItem = useCallback(
    (item: NotificationDTO) => {
      setOpen(false);
      if (!item.read) {
        optimisticRead(item.id);
        void postAction({ action: "mark_read", id: item.id });
      }
      if (item.href) router.push(item.href);
    },
    [optimisticRead, postAction, router]
  );

  const markAllRead = useCallback(() => {
    if (scopeUnread === 0) return;
    setFeed((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((i) => (i.audience === scope ? { ...i, read: true } : i));
      return {
        ...prev,
        items,
        userUnread: scope === "user" ? 0 : prev.userUnread,
        adminUnread: scope === "admin" ? 0 : prev.adminUnread,
        adminByCategory: scope === "admin" ? {} : prev.adminByCategory,
      };
    });
    setHasNewPulse(false);
    void postAction({ action: "mark_all_read", scope });
  }, [scope, scopeUnread, postAction]);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("apex_player_notif_sound_v1", next ? "on" : "off");
      } catch {}
      if (next) playAlertTone("message");
      return next;
    });
  }, []);

  const switchScope = useCallback((next: "user" | "admin") => {
    setScope(next);
    setActiveTab("all");
    fetchFeed(false);
  }, [fetchFeed]);

  // ── Render ───────────────────────────────────────────────────────────────
  // For admins, surface combined (Host Tasks + Personal Player Alerts) on the bell badge
  // so IDP drops and player updates are never hidden behind the other tab.
  const badgeCount = isAdmin
    ? (feed?.adminUnread || 0) + (feed?.userUnread || 0)
    : scopeUnread;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          setHasNewPulse(false);
          if (next) fetchFeed(false);
        }}
        className={`relative h-9 w-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
          badgeCount > 0 || hasNewPulse
            ? "bg-[#FFB800]/20 border-[#FFB800]/60 text-[#FFB800] hover:bg-[#FFB800]/30"
            : "bg-white/10 border-white/20 text-slate-200 hover:bg-white/20"
        }`}
        aria-label="Notifications"
        title={isAdmin ? "Admin task notifications" : "Slot, IDP & match notifications"}
      >
        <span className="text-base">🔔</span>
        {badgeCount > 0 && (
          <>
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-[#0A1128] shadow-sm">
              {badgeCount > 99 ? "99+" : badgeCount}
            </span>
            {hasNewPulse && (
              <span className="absolute -top-1.5 -right-1.5 w-[18px] h-[18px] rounded-full bg-rose-400 animate-ping opacity-70 pointer-events-none" />
            )}
          </>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-12 w-[calc(100vw-16px)] sm:w-[390px] bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="bg-[#0A1128] text-white px-4 py-3 border-b border-white/10">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-base">{isAdmin ? "🛠️" : "🔔"}</span>
                <div className="min-w-0">
                  <p className="text-xs font-black truncate">
                    {scope === "admin" ? "Admin Task Center" : "Notifications"}
                  </p>
                  <p className="text-[10px] text-slate-300 truncate">
                    {scopeUnread > 0
                      ? `${scopeUnread} unread${actionRequired > 0 ? ` · ${actionRequired} need action` : ""}`
                      : scope === "admin" ? "All tasks handled" : "You're all caught up"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleSound}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-slate-200 cursor-pointer"
                  title={soundEnabled ? "Sound on" : "Sound muted"}
                >
                  {soundEnabled ? "🔊" : "🔇"}
                </button>
                {browserNotifPerm === "default" && (
                  <button
                    type="button"
                    onClick={requestPhoneAlerts}
                    className="px-2 py-1 rounded-lg bg-[#23A55A] hover:bg-[#1e8e4c] text-[10px] font-black text-white cursor-pointer"
                    title="Enable phone notification bar popups"
                  >
                    📲 Phone Alerts
                  </button>
                )}
                {scopeUnread > 0 && (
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

            {/* Host / Me scope switch — keeps the two audiences un-mixed */}
            {isAdmin && (
              <div className="mt-2.5 grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
                <button
                  type="button"
                  onClick={() => switchScope("admin")}
                  className={`py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                    scope === "admin" ? "bg-[#FFB800] text-slate-950" : "text-slate-300 hover:text-white"
                  }`}
                >
                  🛠️ Host Tasks{feed?.adminUnread ? ` (${feed.adminUnread})` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => switchScope("user")}
                  className={`py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                    scope === "user" ? "bg-[#FFB800] text-slate-950" : "text-slate-300 hover:text-white"
                  }`}
                >
                  🎮 My Alerts{feed?.userUnread ? ` (${feed.userUnread})` : ""}
                </button>
              </div>
            )}
          </div>

          {/* Workflow tabs — each flow is kept separate */}
          <div className="flex items-center gap-1 px-2.5 py-2 border-b border-slate-100 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const count = tabUnread(tab.cats);
              const isActive = activeTabDef.id === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                    isActive
                      ? "bg-[#0A1128] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                  {count > 0 && (
                    <span className={`ml-1 px-1.5 rounded-full text-[9px] ${
                      isActive ? "bg-[#FFB800] text-slate-950" : "bg-rose-500 text-white"
                    }`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* List */}
          <div className="max-h-[58vh] overflow-y-auto divide-y divide-slate-100">
            {loading && !feed ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">Loading notifications…</div>
            ) : feed?.schemaMissing ? (
              <div className="p-7 text-center space-y-2">
                <span className="text-3xl block">🛠️</span>
                <p className="text-xs font-black text-slate-800">Notifications not enabled yet</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Run <span className="font-mono">supabase_notifications.sql</span> in your Supabase SQL editor to
                  switch notifications on.
                </p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="p-7 text-center space-y-2">
                <span className="text-3xl block">{scope === "admin" ? "✅" : "🎮"}</span>
                <p className="text-xs font-black text-slate-800">
                  {scope === "admin" ? "No tasks in this flow" : "No notifications here yet"}
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {scope === "admin"
                    ? "New payments, top-ups, payouts and lobby actions will appear here the moment they arrive."
                    : "Once you book a slot, your confirmations, Room IDP and match alerts will show up right here."}
                </p>
                {scope === "user" && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      router.push("/");
                    }}
                    className="mt-1 px-3.5 py-2 rounded-xl bg-[#FFB800] text-slate-950 text-xs font-black cursor-pointer"
                  >
                    Browse Live Lobbies →
                  </button>
                )}
              </div>
            ) : (
              visibleItems.map((item) => {
                const meta = categoryMeta(item.category);
                const unread = !item.read;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openItem(item)}
                    className={`w-full text-left p-3.5 transition-colors flex gap-3 cursor-pointer ${
                      unread ? "bg-amber-50/60 hover:bg-amber-50" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span className={`shrink-0 w-9 h-9 rounded-xl border flex items-center justify-center text-base ${TONE_CLASS[meta.tone] || TONE_CLASS.slate}`}>
                      {meta.icon}
                    </span>
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex items-center gap-1.5">
                        {unread && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />}
                        <span className="text-xs font-black text-slate-900 leading-snug">{item.title}</span>
                      </span>
                      {item.body && (
                        <span className="block text-[11px] text-slate-600 leading-relaxed">{item.body}</span>
                      )}
                      <span className="flex items-center gap-2 pt-0.5">
                        <span className="text-[9px] font-black uppercase tracking-wider text-slate-400">{meta.label}</span>
                        {item.requiresAction && unread && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[9px] font-black uppercase">Action</span>
                        )}
                        <span className="text-[10px] font-mono text-slate-400 ml-auto">{timeAgo(item.createdAt)}</span>
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Web toast → shrinks up into the bell */}
      {toasts.length > 0 && typeof document !== "undefined" &&
        createPortal(
          <div className="fixed top-16 right-2 sm:right-4 z-[100] flex flex-col items-end gap-2 w-[calc(100vw-16px)] sm:w-[330px] pointer-events-none">
            {toasts.map((item) => {
              const meta = categoryMeta(item.category);
              return (
                <ToastCard
                  key={item.id}
                  icon={meta.icon}
                  tone={meta.tone}
                  title={item.title}
                  body={item.body}
                  onOpen={() => {
                    dismissToast(item.id);
                    openItem(item);
                  }}
                  onDone={() => dismissToast(item.id)}
                />
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Toast card — slides in near the bell, then scales up-and-away into it.
// ─────────────────────────────────────────────────────────────────────────────

function ToastCard({
  icon,
  tone,
  title,
  body,
  onOpen,
  onDone,
}: {
  icon: string;
  tone: string;
  title: string;
  body: string;
  onOpen: () => void;
  onDone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const shrink = window.setTimeout(() => setLeaving(true), 5200);
    const remove = window.setTimeout(() => onDoneRef.current(), 5700);
    return () => {
      window.clearTimeout(shrink);
      window.clearTimeout(remove);
    };
  }, []);

  return (
    <div
      className={`pointer-events-auto w-full origin-top-right rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden transition-all ${
        leaving
          ? "duration-500 opacity-0 scale-[0.35] translate-x-10 -translate-y-12"
          : "duration-300 opacity-100 scale-100 animate-in slide-in-from-top-2 fade-in"
      }`}
    >
      <button type="button" onClick={onOpen} className="w-full text-left p-3 flex gap-2.5 cursor-pointer">
        <span className={`shrink-0 w-8 h-8 rounded-xl border flex items-center justify-center text-base ${TONE_CLASS[tone] || TONE_CLASS.slate}`}>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-black text-slate-900 leading-snug">{title}</span>
          {body && <span className="mt-0.5 block text-[10px] text-slate-500 leading-snug line-clamp-2">{body}</span>}
          <span className="mt-1 inline-block text-[10px] font-black text-[#B45309]">Tap to view →</span>
        </span>
        <span className="text-slate-300 text-xs shrink-0">🔔</span>
      </button>
    </div>
  );
}
