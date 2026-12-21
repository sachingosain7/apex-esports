"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import { useDeviceProfile } from "@/lib/deviceCompat";
import {
  DEFAULT_PLAYER_PROFILE,
  PlayerProfileData,
  loadLocalPlayerProfile,
  loadSyncedPlayerProfile,
} from "@/lib/playerProfile";
import { PlayerNotificationBell } from "@/components/PlayerNotificationBell";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";
import { useGlobalVoice } from "@/components/GlobalVoiceProvider";
import { runBackHandlers } from "@/lib/nativeBack";
import {
  AppVersionManifest,
  fetchLatestManifest,
  getInstalledVersionCode,
  needsUpdate,
} from "@/lib/appUpdate";

declare global {
  interface Window {
    /**
     * Native Android hardware back-button hook. Called by MainActivity with the
     * WebView's back capability and must return:
     *   "handled" — the web app consumed the press (e.g. closed an overlay)
     *   "exit"    — the app should close
     *   "pass"    — let native walk back through in-app history / exit normally
     */
    __uprisingBackGuard?: (canGoBack: boolean) => "handled" | "exit" | "pass";
  }
}

const SUB_FLOW_PREFIXES = ["/register", "/admin", "/login"];

function getRouteMeta(pathname: string): { title: string; isRootTab: boolean } {
  if (pathname === "/") return { title: "Arena", isRootTab: true };
  if (pathname.startsWith("/my-tournaments")) return { title: "My Matches", isRootTab: true };
  if (pathname.startsWith("/comms")) return { title: "Voice & Chat", isRootTab: true };
  if (pathname.startsWith("/profile")) return { title: "Gamer Profile", isRootTab: true };
  if (pathname.startsWith("/register")) return { title: "Book Slot", isRootTab: false };
  if (pathname.startsWith("/admin")) return { title: "Host Admin", isRootTab: false };
  if (pathname.startsWith("/login")) return { title: "Sign In", isRootTab: false };
  if (pathname.startsWith("/how-it-works")) return { title: "How It Works", isRootTab: false };
  if (pathname.startsWith("/faq")) return { title: "FAQ & Help", isRootTab: false };
  if (pathname.startsWith("/fair-play")) return { title: "Fair Play", isRootTab: false };
  if (pathname.startsWith("/refund-policy")) return { title: "Refund & Cancellation Policy", isRootTab: false };
  if (pathname.startsWith("/contact")) return { title: "Support", isRootTab: false };
  if (pathname.startsWith("/about")) return { title: "About", isRootTab: false };
  return { title: ORG_NAME, isRootTab: false };
}

export function NativeAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const device = useDeviceProfile();
  const { isAnyCallActive } = useGlobalVoice();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showExitHint, setShowExitHint] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<PlayerProfileData>(DEFAULT_PLAYER_PROFILE);

  // ── APK in-app update gate ────────────────────────────────────────────────
  // On native builds only. Reads the installed versionCode from the WebView UA and
  // compares it to the latest manifest hosted on Vercel. When a newer build is
  // published, a non-dismissible update screen blocks the app until the user updates.
  const [updateState, setUpdateState] = useState<"checking" | "required" | "ok">(
    "checking"
  );
  const [updateManifest, setUpdateManifest] = useState<AppVersionManifest | null>(null);

  // Live values consumed by the native hardware back-button guard (kept in refs so
  // the global handler never has to be re-registered on every render).
  const drawerOpenRef = useRef(drawerOpen);
  const pathnameRef = useRef(pathname);
  const lastBackAtRef = useRef(0);
  const exitHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncUserAndProfile = useCallback(async () => {
    setProfile(loadLocalPlayerProfile());
    const synced = await loadSyncedPlayerProfile();
    setProfile(synced.profile);
    setUserEmail(synced.email);
    setIsAdmin(synced.isAdmin);
  }, []);

  useEffect(() => {
    syncUserAndProfile();
    const onProfileUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<PlayerProfileData>;
      if (custom.detail) setProfile(custom.detail);
      else setProfile(loadLocalPlayerProfile());
    };
    const { data: authSub } = supabase.auth.onAuthStateChange(() => {
      syncUserAndProfile();
    });
    window.addEventListener("uprising-profile-updated", onProfileUpdated);
    return () => {
      window.removeEventListener("uprising-profile-updated", onProfileUpdated);
      authSub.subscription.unsubscribe();
    };
  }, [syncUserAndProfile]);

  // Close drawer automatically on route change
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    drawerOpenRef.current = drawerOpen;
  }, [drawerOpen]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  // Check for a newer published APK and gate the app if a forced update is due.
  useEffect(() => {
    if (!device.isNativeApp) {
      setUpdateState("ok");
      return;
    }
    const controller = new AbortController();
    (async () => {
      const manifest = await fetchLatestManifest(controller.signal);
      if (!manifest) {
        setUpdateState("ok"); // can't reach the manifest → don't block the app
        return;
      }
      const installed = getInstalledVersionCode();
      if (needsUpdate(installed, manifest) && manifest.forceUpdate) {
        setUpdateManifest(manifest);
        setUpdateState("required");
      } else {
        setUpdateState("ok");
      }
    })();
    return () => controller.abort();
  }, [device.isNativeApp]);

  const updateRequiredRef = useRef(false);
  useEffect(() => {
    updateRequiredRef.current = updateState === "required";
  }, [updateState]);

  // Expose the Android hardware back-button guard to the native shell (MainActivity).
  useEffect(() => {
    window.__uprisingBackGuard = (canGoBack: boolean) => {
      // 0) A forced-update screen is non-dismissible — consume every back press.
      if (updateRequiredRef.current) return "handled";

      // 1) Any registered in-app overlay (AI support panel, sheet, modal) closes first.
      if (runBackHandlers()) return "handled";

      // 2) The app menu drawer is another overlay and consumes the press next.
      if (drawerOpenRef.current) {
        setDrawerOpen(false);
        return "handled";
      }

      // 3) In-app history exists — let native walk back through it.
      if (canGoBack) return "pass";

      // 4) Root tab with nowhere left to go: require a second press before exiting
      //    so users don't lose the app from a single accidental tap.
      if (!getRouteMeta(pathnameRef.current).isRootTab) return "pass";

      const now = Date.now();
      if (now - lastBackAtRef.current < 2000) return "exit";

      lastBackAtRef.current = now;
      setShowExitHint(true);
      if (exitHintTimerRef.current) clearTimeout(exitHintTimerRef.current);
      exitHintTimerRef.current = setTimeout(() => {
        exitHintTimerRef.current = null;
        setShowExitHint(false);
      }, 2000);
      return "handled";
    };

    return () => {
      delete window.__uprisingBackGuard;
      if (exitHintTimerRef.current) clearTimeout(exitHintTimerRef.current);
    };
  }, []);

  if (!device.isNativeApp || pathname.startsWith("/admin")) {
    return <>{children}</>;
  }

  const { title, isRootTab } = getRouteMeta(pathname);
  const hideBottomBar = SUB_FLOW_PREFIXES.some((p) => pathname.startsWith(p));

  const bottomTabs = [
    {
      href: "/",
      label: "Arena",
      active: pathname === "/",
      icon: (active: boolean) => (
        <svg className="w-5 h-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 1.8 : 2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 7.5l3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0021 18V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v12a2.25 2.25 0 002.25 2.25z" />
        </svg>
      ),
    },
    {
      href: "/my-tournaments",
      label: "Matches",
      active: pathname.startsWith("/my-tournaments"),
      icon: (active: boolean) => (
        <svg className="w-5 h-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 1.8 : 2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z" />
        </svg>
      ),
    },
    {
      href: "/comms",
      label: "Comms",
      active: pathname.startsWith("/comms"),
      badge: isAnyCallActive,
      icon: (active: boolean) => (
        <svg className="w-5 h-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 1.8 : 2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
        </svg>
      ),
    },
    {
      href: "/profile",
      label: "Profile",
      active: pathname.startsWith("/profile"),
      icon: (active: boolean) => (
        <svg className="w-5 h-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 1.8 : 2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
        </svg>
      ),
    },
  ];

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/");
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#060B19] text-slate-100 w-full max-w-full overflow-x-clip">
      {/* ── Dedicated Native Top App Bar (Menu Button + Screen Title + Bell + Profile Edit Button) ── */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#080E21]/95 backdrop-blur-xl safe-top w-full">
        <div className="flex items-center justify-between gap-2 px-3 h-14 min-w-0 w-full">
          {/* Left: Dedicated Menu Button + optional Back Button on sub-pages */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="w-10 h-10 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/15 active:scale-95 flex items-center justify-center text-white transition-all cursor-pointer"
              aria-label="Open App Menu"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M4 6h16M4 12h13M4 18h16" />
              </svg>
            </button>

            {!isRootTab && (
              <button
                type="button"
                onClick={handleBack}
                className="w-9 h-10 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/10 active:scale-95 flex items-center justify-center text-slate-200 transition-all cursor-pointer"
                aria-label="Go Back"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            )}
          </div>

          {/* Center: Compact Brand Emblem + Current App Screen Title */}
          <Link href="/" className="flex items-center gap-2 min-w-0 flex-1 justify-center">
            <img
              src="/uprising-logo.jpg"
              alt={ORG_NAME}
              className="w-7 h-7 rounded-lg object-cover border border-amber-400/50 shrink-0"
            />
            <div className="min-w-0 text-left">
              <p className="text-[9px] font-black uppercase tracking-widest text-[#FFB800] leading-none truncate">
                UPRISING APP
              </p>
              <p className="text-sm font-black text-white leading-tight truncate">{title}</p>
            </div>
          </Link>

          {/* Right: Notification Bell + Profile Quick-Edit Shortcut Button */}
          <div className="flex items-center gap-1.5 shrink-0">
            <PlayerNotificationBell isAdmin={isAdmin} />
            <Link
              href="/profile?edit=1"
              className="h-10 rounded-xl border border-amber-400/35 bg-amber-400/15 hover:bg-amber-400/25 active:scale-95 px-2.5 flex items-center gap-1.5 transition-all shrink-0"
              title="View & Edit Profile"
            >
              <span className="text-base leading-none">{profile.avatarEmoji || "🦅"}</span>
              <span className="text-[11px] font-black text-amber-200 max-w-[60px] truncate">
                {profile.ign || profile.displayName || "Profile"}
              </span>
            </Link>
          </div>
        </div>
      </header>

      {/* ── Main Screen Body (safe padding above Bottom Nav on tab screens) ── */}
      <div className={`flex-1 flex flex-col min-w-0 w-full ${hideBottomBar ? "pb-6" : "pb-24"}`}>
        {children}
      </div>

      {/* ── Fixed 4-Column Bottom Navigation Bar ── */}
      {!hideBottomBar && (
        <nav
          aria-label="App Navigation"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#080E21]/95 backdrop-blur-xl safe-bottom shadow-[0_-8px_30px_rgba(0,0,0,0.6)]"
        >
          <div className="grid grid-cols-4 h-16 max-w-xl mx-auto px-1">
            {bottomTabs.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                className={`relative flex flex-col items-center justify-center gap-1 min-w-0 px-1 transition-all active:scale-95 ${
                  tab.active ? "text-[#FFB800]" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {/* Active top glowing indicator bar */}
                {tab.active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-[#FFB800] shadow-[0_0_10px_#FFB800]" />
                )}

                <div className="relative flex items-center justify-center">
                  {tab.icon(tab.active)}
                  {tab.badge && (
                    <span className="absolute -top-0.5 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#080E21] animate-pulse" />
                  )}
                </div>

                <span
                  className={`text-[10px] leading-none tracking-tight truncate max-w-full ${
                    tab.active ? "font-black" : "font-semibold"
                  }`}
                >
                  {tab.label}
                </span>
              </Link>
            ))}
          </div>
        </nav>
      )}

      {/* ── Slide-Out Left App Menu Drawer ── */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
          <div
            className="relative w-[84vw] max-w-[320px] h-full bg-[#080E21] border-r border-white/10 flex flex-col justify-between overflow-y-auto no-scrollbar safe-top safe-bottom p-4 text-white shadow-2xl animate-in slide-in-from-left duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-4">
              {/* Drawer Brand Header */}
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/uprising-logo.jpg"
                    alt={ORG_NAME}
                    className="w-9 h-9 rounded-xl object-cover border border-amber-400/50 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-black text-white truncate">{ORG_NAME}</p>
                    <p className="text-[10px] font-bold text-[#FFB800] truncate">Official Android App</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <RefreshCircleButton
                    onRefresh={() => {
                      router.refresh();
                      setDrawerOpen(false);
                    }}
                    tone="dark"
                    title="Refresh screen data"
                  />
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    className="w-8 h-8 rounded-full bg-white/10 text-slate-300 hover:text-white flex items-center justify-center font-bold cursor-pointer shrink-0"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Player Identity Card + Edit Profile CTA */}
              <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/10 to-slate-900/90 p-3.5 space-y-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-[#FFB800] text-slate-950 font-black text-xl flex items-center justify-center shrink-0 shadow-md">
                    {profile.avatarEmoji || "🦅"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-black text-white truncate">
                      {profile.displayName || profile.ign || (userEmail ? userEmail.split("@")[0] : "Guest Captain")}
                    </p>
                    <p className="text-[10px] text-amber-300 font-bold truncate">
                      {profile.squadName ? `Squad: ${profile.squadName}` : "No default squad set"}
                    </p>
                    {userEmail && (
                      <p className="text-[10px] text-slate-400 truncate">{userEmail}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/profile?edit=1"
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-[11px] py-2 text-center shadow-sm"
                  >
                    ✏️ Edit Profile
                  </Link>
                  {userEmail ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await supabase.auth.signOut();
                        setDrawerOpen(false);
                        window.location.href = "/";
                      }}
                      className="rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 font-bold text-[11px] py-2 text-center cursor-pointer"
                    >
                      Sign Out
                    </button>
                  ) : (
                    <Link
                      href="/login"
                      onClick={() => setDrawerOpen(false)}
                      className="rounded-xl bg-white/10 border border-white/20 text-white font-bold text-[11px] py-2 text-center"
                    >
                      Sign In
                    </Link>
                  )}
                </div>
              </div>

              {/* Admin Command Center Quick Access */}
              {isAdmin && (
                <Link
                  href="/admin"
                  onClick={() => setDrawerOpen(false)}
                  className="flex items-center justify-between rounded-xl border border-amber-400/40 bg-amber-400/15 px-3.5 py-2.5 text-xs font-black text-amber-200"
                >
                  <span className="flex items-center gap-2">
                    <span>⚡</span>
                    <span>Host Admin Dashboard</span>
                  </span>
                  <span>→</span>
                </Link>
              )}

              {/* App Navigation Links */}
              <div className="space-y-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-2 pt-1">
                  Main App Tabs
                </p>
                {[
                  { href: "/", icon: "🎮", label: "Arena & Open Lobbies" },
                  { href: "/my-tournaments", icon: "🔑", label: "My Matches & 3-Match IDP" },
                  { href: "/profile#profile-wallet", icon: "💰", label: "App Wallet, Recharge & Withdraw" },
                  { href: "/results", icon: "📊", label: "Points Table & Match Results" },
                  { href: "/leaderboard", icon: "🏆", label: "Player & Squad Leaderboard" },
                  { href: "/comms", icon: "🎙️", label: "Discord Chat & Voice" },
                  { href: "/profile", icon: "👤", label: "Gamer Profile & Bookings" },
                ].map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                      pathname === item.href
                        ? "bg-white/15 text-[#FFB800]"
                        : "text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <span className="text-base">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </Link>
                ))}
              </div>

              {/* Rules & Help Shortcuts */}
              <div className="space-y-1 pt-1 border-t border-white/10">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-2 pt-1">
                  Info &amp; Support
                </p>
                {[
                  { href: "/how-it-works", icon: "⚡", label: "How It Works" },
                  { href: "/fair-play", icon: "🛡️", label: "Fair Play Rules" },
                  { href: "/faq", icon: "❓", label: "FAQ & Help" },
                  { href: "/refund-policy", icon: "↩️", label: "Refund & Cancellation" },
                  { href: "/contact-us", icon: "✉️", label: "Contact & About Us" },
                ].map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    className="flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-white/10 transition-colors"
                  >
                    <span className="text-sm">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </Link>
                ))}
                <a
                  href={`https://wa.me/${SUPPORT_WHATSAPP}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-bold text-emerald-300 hover:bg-emerald-500/10 transition-colors"
                >
                  <span className="text-sm">💬</span>
                  <span className="truncate">WhatsApp Host Support</span>
                </a>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-white/10 text-[10px] text-slate-500 text-center">
              Uprising Esports · Native Mobile Edition
            </div>
          </div>

          {/* Tap backdrop to close */}
          <div className="flex-1" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* ── "Press back again to exit" hint (root tabs only) ── */}
      {showExitHint && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[60] rounded-full border border-white/15 bg-black/85 px-4 py-2 text-xs font-bold text-slate-100 shadow-lg backdrop-blur-xl"
        >
          Press back again to exit
        </div>
      )}

      {/* ── Forced APK Update Screen (non-dismissible) ── */}
      {updateState === "required" && updateManifest && (
        <div className="fixed inset-0 z-[100] bg-[#060B19] flex items-center justify-center safe-top safe-bottom overflow-y-auto">
          <div className="w-full max-w-md mx-auto p-6 space-y-6 text-center">
            <div className="mx-auto w-20 h-20 rounded-3xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shadow-2xl shadow-amber-500/30">
              <svg className="w-10 h-10 text-slate-950" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 7.5L7.5 3m0 0L12 7.5M7.5 3v13.5m13.5 0L16.5 21m0 0L12 16.5m4.5 4.5V7.5" />
              </svg>
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-black text-white tracking-tight">
                Update Required
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                {updateManifest.releaseNotes}
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Installed version</span>
                <span className="font-mono font-bold text-slate-200">
                  build {getInstalledVersionCode()}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Latest version</span>
                <span className="font-mono font-bold text-amber-300">
                  build {updateManifest.latestVersionCode}
                  {updateManifest.latestVersionName ? ` · ${updateManifest.latestVersionName}` : ""}
                </span>
              </div>
            </div>

            {updateManifest.apkUrl ? (
              <a
                href={updateManifest.apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full rounded-2xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-sm py-4 shadow-lg shadow-amber-500/20 transition-all active:scale-[0.98]"
              >
                ⬇️ Update App Now
              </a>
            ) : (
              <div className="w-full rounded-2xl bg-white/10 text-slate-300 font-bold text-sm py-4">
                Update link unavailable — please contact the host.
              </div>
            )}

            <p className="text-[11px] text-slate-500 leading-relaxed">
              The new APK installs over the current one automatically — no need to
              uninstall first.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
