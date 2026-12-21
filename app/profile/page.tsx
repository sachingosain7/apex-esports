"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import { MatchIDPSection } from "@/components/MatchIDPSection";
import { AppWalletPanel } from "@/components/AppWalletPanel";
import { ReferEarnPanel } from "@/components/ReferEarnPanel";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { formatPlayerId, formatPlayerUsername } from "@/lib/playerId";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";
import {
  formatDateChipLabel,
  formatMonthLabel,
  getIstDateKey,
  getIstMonthKey,
  getTodayIstDateKey,
  getTodayIstMonthKey,
} from "@/lib/dateFilter";
import {
  AVATAR_EMOJIS,
  DEFAULT_PLAYER_PROFILE,
  PLAYER_ROLES,
  PlayerProfileData,
  PlayerRole,
  loadLocalPlayerProfile,
  loadSyncedPlayerProfile,
  saveSyncedPlayerProfile,
} from "@/lib/playerProfile";
import Link from "next/link";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type RegStatus = "pending_payment" | "pending_verification" | "confirmed" | "cancelled";

type MyRegistration = {
  id: string;
  team_name: string;
  whatsapp: string;
  amount_paise: number;
  status: RegStatus;
  created_at: string;
  event_id: string;
  order_id: string;
  // joined from events
  event_title: string;
  event_kind: string;
  event_starts_at: string;
  event_room_id: string | null;
  event_room_password: string | null;
  event_whatsapp_group_link: string | null;
  event_idp_times: string | null;
  event_start_times: string | null;
  // joined from orders
  order_expires_at: string | null;
  order_status: string;
  // joined from payments
  utr: string | null;
  slot_number?: number;
  is_slot_list_published?: boolean;
};

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const rupees = (p: number) =>
  "₹" + Math.round(p / 100).toLocaleString("en-IN");

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

const STATUS_CONFIG: Record<
  string,
  { label: string; cls: string }
> = {
  confirmed: {
    label: "CONFIRMED",
    cls: "text-emerald-800 bg-emerald-100 border-emerald-300",
  },
  pending_verification: {
    label: "PENDING APPROVAL",
    cls: "text-amber-800 bg-amber-100 border-amber-300",
  },
  pending_payment: {
    label: "PENDING PAYMENT",
    cls: "text-amber-800 bg-amber-100 border-amber-300",
  },
  cancelled: {
    label: "CANCELLED",
    cls: "text-red-800 bg-red-100 border-red-300",
  },
};

const KIND_CONFIG: Record<string, string> = {
  scrim: "text-blue-700 bg-blue-50 border-blue-200",
  tournament: "text-purple-700 bg-purple-50 border-purple-200",
  league: "text-amber-800 bg-amber-50 border-amber-200",
};

// ─────────────────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex justify-between items-start">
        <div className="space-y-2 flex-1">
          <div className="h-5 w-2/3 rounded-lg skeleton" />
          <div className="h-3 w-1/3 rounded skeleton" />
        </div>
        <div className="h-6 w-20 rounded-full skeleton" />
      </div>
      <div className="h-16 rounded-xl skeleton" />
      <div className="h-12 rounded-xl skeleton" />
    </div>
  );
}

function RegistrationCard({
  reg,
  nowMs,
  onCancel,
  cancelling,
}: {
  reg: MyRegistration;
  nowMs: number;
  onCancel: (id: string) => void;
  cancelling: boolean;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copy = (text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    });
  };

  const sc = STATUS_CONFIG[reg.status] ?? {
    label: reg.status.toUpperCase(),
    cls: "text-slate-600 bg-slate-100 border-slate-200",
  };

  const isConfirmed = reg.status === "confirmed";
  const isPending = reg.status === "pending_payment";
  const orderExpired =
    nowMs > 0 &&
    reg.order_expires_at != null &&
    new Date(reg.order_expires_at).getTime() < nowMs;

  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm text-slate-900">
      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
            {isConfirmed &&
              (reg.is_slot_list_published && reg.slot_number ? (
                <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-black text-indigo-900 font-mono shadow-2xs">
                  🎯 Official Slot #{reg.slot_number}
                </span>
              ) : (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-black text-emerald-800">
                  ✓ Slot Assigned &amp; Paid (Slot # releases before match)
                </span>
              ))}
            {reg.event_kind && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-black tracking-wider uppercase ${
                  KIND_CONFIG[reg.event_kind] ?? "text-slate-600 bg-slate-100 border-slate-200"
                }`}
              >
                {reg.event_kind}
              </span>
            )}
          </div>
          <h3 className="font-black text-base sm:text-lg text-slate-900 leading-snug">
            {reg.event_title}
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            {when(reg.event_starts_at)} IST
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-black tracking-wider ${sc.cls}`}
        >
          {sc.label}
        </span>
      </div>

      {/* ── Team / Amount ── */}
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
        <div>
          <p className="text-[10px] text-slate-500 uppercase font-extrabold tracking-wider mb-0.5">
            Team
          </p>
          <p className="font-bold text-sm text-slate-900 truncate">{reg.team_name}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500 uppercase font-extrabold tracking-wider mb-0.5">
            Amount Paid
          </p>
          <p className="font-black text-sm text-blue-700 font-mono">
            {reg.amount_paise === 0 ? "Free" : rupees(reg.amount_paise)}
          </p>
        </div>
      </div>

      {/* ── Pending payment warning ── */}
      {isPending && !orderExpired && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <span className="text-base -mt-0.5">⏳</span>
          <div>
            <p className="font-bold">Payment pending</p>
            <p className="text-amber-800 mt-0.5">
              Your slot is temporarily held.{" "}
              {reg.order_id && (
                <a
                  href={`/register?resume=${reg.order_id}`}
                  className="underline font-bold text-amber-950 hover:text-black"
                >
                  Complete payment →
                </a>
              )}
            </p>
          </div>
        </div>
      )}

      {/* ── Pending verification notice ── */}
      {reg.status === "pending_verification" && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <span className="text-base -mt-0.5">⏳</span>
          <div>
            <p className="font-bold">Payment verification pending</p>
            <p className="text-amber-800 mt-0.5">
              Your 12-digit UTR is awaiting approval from the Admin or Owner. Room credentials and the official WhatsApp group link will unlock automatically once approved.
            </p>
          </div>
        </div>
      )}

      {/* ── UTR ── */}
      {reg.utr && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
          <div>
            <p className="text-[9px] text-slate-400 uppercase font-black tracking-wider mb-0.5">
              UTR Reference
            </p>
            <p className="font-mono font-bold text-xs sm:text-sm text-slate-900 tracking-wider">
              {reg.utr}
            </p>
          </div>
          <button
            onClick={() => copy(reg.utr!, `utr-${reg.id}`)}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
              copiedKey === `utr-${reg.id}`
                ? "bg-emerald-600 text-white"
                : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
            }`}
          >
            {copiedKey === `utr-${reg.id}` ? "Copied ✓" : "Copy"}
          </button>
        </div>
      )}

      {/* ── 3-Match IDP & Individual Lobby WhatsApp Group Section ── */}
      <MatchIDPSection
        eventId={reg.event_id}
        title={reg.event_title}
        roomId={reg.event_room_id}
        roomPassword={reg.event_room_password}
        whatsappGroupLink={reg.event_whatsapp_group_link}
        idpTimes={reg.event_idp_times}
        startTimes={reg.event_start_times}
        isConfirmed={isConfirmed}
        teamName={reg.team_name}
        whatsapp={reg.whatsapp}
      />

      <p className="text-[11px] text-slate-400 mt-auto">
        Booked on {new Date(reg.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Page Component
// ─────────────────────────────────────────────────────────────────────────────

type TabFilter = "all" | "upcoming" | "past" | "pending";

export default function ProfilePage() {
  const device = useDeviceProfile();
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [regs, setRegs] = useState<MyRegistration[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<TabFilter>("all");
  const [dateFilterMode, setDateFilterMode] = useState<"date" | "all">("date");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayIstMonthKey());
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIstDateKey());
  const [nowMs, setNowMs] = useState(0);

  // Editable Esports Gamer Profile state
  const [profile, setProfile] = useState<PlayerProfileData>(DEFAULT_PLAYER_PROFILE);
  const [draftProfile, setDraftProfile] = useState<PlayerProfileData>(DEFAULT_PLAYER_PROFILE);
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedIdTag, setCopiedIdTag] = useState<"id" | "username" | null>(null);

  // Account deletion (Play Store requirement)
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const playerCode = useMemo(
    () => formatPlayerId({ userId: authUserId, whatsapp: profile.whatsapp, email: userEmail }),
    [authUserId, profile.whatsapp, userEmail]
  );
  const playerUsername = useMemo(
    () =>
      formatPlayerUsername({
        ign: profile.ign,
        displayName: profile.displayName,
        email: userEmail,
        squadName: profile.squadName,
      }),
    [profile.ign, profile.displayName, userEmail, profile.squadName]
  );

  const copyIdentity = (val: string, which: "id" | "username") => {
    try {
      navigator.clipboard?.writeText(val);
      setCopiedIdTag(which);
      setTimeout(() => setCopiedIdTag((prev) => (prev === which ? null : prev)), 2000);
    } catch {}
  };

  const loadRegistrations = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let regData: any[] = [];
    let loadFailed = false;
    setErr(null);
    try {
      const { data, error } = await supabase
        .from("registrations")
        .select(`
          id,
          team_name,
          whatsapp,
          amount_paise,
          status,
          slot_number,
          created_at,
          event_id,
          order_id,
          events:event_id (
            title,
            kind,
            starts_at,
            room_id,
            room_password,
            whatsapp_group_link,
            idp_times,
            start_times,
            is_slot_list_published,
            slot_range_start,
            custom_slot_assignments
          ),
          orders:order_id (
            status,
            expires_at
          )
        `)
        .order("created_at", { ascending: false });

      if (!error && Array.isArray(data)) {
        regData = data;
      } else {
        // Fallback: direct simple query without relational joins
        loadFailed = Boolean(error);
        const { data: simpleData, error: simpleErr } = await supabase
          .from("registrations")
          .select("id, team_name, whatsapp, amount_paise, status, slot_number, created_at, event_id, order_id")
          .order("created_at", { ascending: false });
        if (simpleData) {
          regData = simpleData;
          loadFailed = false;
        } else if (simpleErr) {
          loadFailed = true;
        }
      }

      // Guest lookup fallback by stored phone number
      if (regData.length === 0 && typeof window !== "undefined") {
        const savedWa = localStorage.getItem("apex_reg_whatsapp") || localStorage.getItem("apex_whatsapp");
        if (savedWa) {
          const rawPhone = savedWa.replace(/\D/g, "");
          const last10 = rawPhone.slice(-10);
          const phoneVariants = [rawPhone, `+${rawPhone}`, `+91${last10}`, `91${last10}`, last10];
          const { data: phoneRegs } = await supabase
            .from("registrations")
            .select(`
              id, team_name, whatsapp, amount_paise, status, slot_number, created_at, event_id, order_id,
              events:event_id (
                title, kind, starts_at, room_id, room_password, whatsapp_group_link, idp_times, start_times,
                is_slot_list_published, slot_range_start, custom_slot_assignments
              ),
              orders:order_id (status, expires_at)
            `)
            .in("whatsapp", phoneVariants);
          if (phoneRegs && phoneRegs.length > 0) {
            regData = phoneRegs;
          }
        }
      }
    } catch {
      // Non-blocking: continue to local hydration
      loadFailed = true;
    }

    if (loadFailed && regData.length === 0) {
      setErr("We couldn't load your bookings. Check your connection and tap Retry.");
    }

    const orderIds = (regData ?? [])
      .map((r) => (r as unknown as { order_id: string }).order_id)
      .filter(Boolean);

    const utrMap: Record<string, string> = {};
    const payStatusMap: Record<string, string> = {};
    if (orderIds.length > 0) {
      const { data: payData } = await supabase
        .from("payments")
        .select("order_id, utr, status")
        .in("order_id", orderIds);
      (payData ?? []).forEach((p) => {
        utrMap[p.order_id] = p.utr;
        payStatusMap[p.order_id] = p.status;
      });
    }

    const flat: MyRegistration[] = (regData ?? [])
      .filter((r) => {
        if (r.status === "cancelled" || r.status === "rejected") return false;
        if (r.status === "pending_payment" && !payStatusMap[r.order_id]) {
          const ord = (r as unknown as { orders?: Record<string, unknown> }).orders ?? {};
          const expiry = ord.expires_at ? new Date(ord.expires_at as string).getTime() : 0;
          if (expiry > 0 && expiry < Date.now()) return false;
        }
        return true;
      })
      .map((r, i) => {
      const ev = (r as unknown as { events: Record<string, unknown> }).events ?? {};
      const ord = (r as unknown as { orders: Record<string, unknown> }).orders ?? {};
      const payStatus = payStatusMap[r.order_id];
      let effectiveStatus = r.status as RegStatus;
      if (payStatus === "pending_verification") {
        effectiveStatus = "pending_verification";
      } else if (payStatus === "rejected") {
        effectiveStatus = "cancelled";
      }

      const isPublished = Boolean(ev.is_slot_list_published);
      const customSlots = (ev.custom_slot_assignments as Record<string, number>) || {};
      const startSlot = (ev.slot_range_start as number) || 5;
      const computedSlot = isPublished ? (r.slot_number || customSlots[r.id] || customSlots[r.team_name] || (startSlot + i)) : null;

      return {
        id: r.id,
        team_name: r.team_name,
        whatsapp: r.whatsapp,
        amount_paise: r.amount_paise,
        status: effectiveStatus,
        created_at: r.created_at,
        event_id: r.event_id,
        order_id: r.order_id,
        slot_number: computedSlot,
        is_slot_list_published: isPublished,
        event_title: (ev.title as string) ?? "Tournament",
        event_kind: (ev.kind as string) ?? "scrim",
        event_starts_at: (ev.starts_at as string) ?? new Date().toISOString(),
        event_room_id: (ev.room_id as string) ?? null,
        event_room_password: (ev.room_password as string) ?? null,
        event_whatsapp_group_link: (ev.whatsapp_group_link as string) ?? null,
        event_idp_times: (ev.idp_times as string) ?? null,
        event_start_times: (ev.start_times as string) ?? null,
        order_expires_at: (ord.expires_at as string) ?? null,
        order_status: (ord.status as string) ?? "pending",
        utr: utrMap[r.order_id] ?? null,
      };
    });

    // Direct Supabase records are the single source of truth

    setRegs(flat);
  }, []);

  useEffect(() => {
    setNowMs(Date.now());
    const localInit = loadLocalPlayerProfile();
    setProfile(localInit);
    setDraftProfile(localInit);

    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("edit") === "1") {
        setEditingProfile(true);
      }
    }

    supabase.auth.getUser().then(({ data }) => {
      if (data?.user?.id) setAuthUserId(data.user.id);
    }).catch(() => {});

    loadSyncedPlayerProfile().then((synced) => {
      setUserEmail(synced.email);
      setIsAdmin(synced.isAdmin);
      setProfile(synced.profile);
      setDraftProfile(synced.profile);
    });
    loadRegistrations();

    const handleSync = () => {
      loadRegistrations();
    };
    window.addEventListener("storage", handleSync);
    window.addEventListener("focus", handleSync);

    return () => {
      window.removeEventListener("storage", handleSync);
      window.removeEventListener("focus", handleSync);
    };
  }, [loadRegistrations]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileFeedback(null);

    const res = await saveSyncedPlayerProfile(draftProfile);
    const updated = loadLocalPlayerProfile();
    setProfile(updated);
    setDraftProfile(updated);
    setSavingProfile(false);

    if (res.error) {
      setProfileFeedback({
        ok: true,
        text: `Saved on this device (${res.error}). Auto-fill ready for next registration!`,
      });
    } else {
      setProfileFeedback({
        ok: true,
        text: res.savedToCloud
          ? "Profile updated & synced to your account! Checkout will auto-fill your Squad & WhatsApp."
          : "Profile saved on this device! Sign in anytime to sync across devices.",
      });
    }
    setEditingProfile(false);
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE") return;
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        setDeleteError("Session expired. Please sign in again and retry.");
        setDeletingAccount(false);
        return;
      }
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setDeleteError(json?.message || "Could not delete account. Please try again or contact support.");
        setDeletingAccount(false);
        return;
      }
      await supabase.auth.signOut();
      try {
        localStorage.removeItem("apex_reg_whatsapp");
        localStorage.removeItem("apex_whatsapp");
      } catch {}
      window.location.href = "/";
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Network error. Please try again.");
      setDeletingAccount(false);
    }
  };

  const tabMatchedRegs = useMemo(() => {
    return (regs ?? []).filter((r) => {
      const isPast = nowMs > 0 && new Date(r.event_starts_at).getTime() < nowMs;
      if (tab === "upcoming") return !isPast;
      if (tab === "past") return isPast;
      if (tab === "pending") return r.status === "pending_payment" || r.status === "pending_verification";
      return true;
    });
  }, [regs, tab, nowMs]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([getTodayIstMonthKey()]);
    tabMatchedRegs.forEach((r) => {
      const mk = getIstMonthKey(r.event_starts_at);
      if (mk) set.add(mk);
    });
    if (selectedMonth) set.add(selectedMonth);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [tabMatchedRegs, selectedMonth]);

  const availableDatesInMonth = useMemo(() => {
    const set = new Set<string>();
    const todayD = getTodayIstDateKey();
    if (todayD.startsWith(selectedMonth)) set.add(todayD);
    tabMatchedRegs.forEach((r) => {
      const dk = getIstDateKey(r.event_starts_at);
      if (dk && dk.startsWith(selectedMonth)) set.add(dk);
    });
    if (selectedDate && selectedDate.startsWith(selectedMonth)) {
      set.add(selectedDate);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [tabMatchedRegs, selectedMonth, selectedDate]);

  const filtered = useMemo(() => {
    if (dateFilterMode === "all") return tabMatchedRegs;
    return tabMatchedRegs.filter((r) => getIstDateKey(r.event_starts_at) === selectedDate);
  }, [tabMatchedRegs, dateFilterMode, selectedDate]);

  const tabCounts = useMemo(() => {
    const allList = regs ?? [];
    return {
      all: allList.length,
      upcoming: allList.filter((r) => !(nowMs > 0 && new Date(r.event_starts_at).getTime() < nowMs)).length,
      past: allList.filter((r) => nowMs > 0 && new Date(r.event_starts_at).getTime() < nowMs).length,
      pending: allList.filter((r) => r.status === "pending_payment" || r.status === "pending_verification").length,
    };
  }, [regs, nowMs]);

  const TABS: { key: TabFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: tabCounts.all },
    { key: "upcoming", label: "Upcoming", count: tabCounts.upcoming },
    { key: "past", label: "History / Past", count: tabCounts.past },
    { key: "pending", label: "Pending", count: tabCounts.pending },
  ];

  return (
    <div
      className={`min-h-screen flex flex-col pb-24 ${
        device.isNativeApp ? "bg-[#060B19] text-slate-100" : "bg-[#F4F6FB] text-slate-900"
      }`}
    >
      {/* ── Navbar (Web Only; Native App uses NativeAppShell Header) ── */}
      <header className="upr-web-only sticky top-0 z-30 border-b border-white/10 upr-glass-nav text-white safe-top">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 sm:px-6 py-3 min-w-0">
          <Link href="/" className="upr-logo-wrap flex items-center gap-2 font-black text-base sm:text-lg min-w-0 shrink">
            <img
              src="/uprising-logo.jpg"
              alt={`${ORG_NAME} Logo`}
              className="upr-logo-motion w-7 h-7 rounded-lg object-cover border border-amber-400/40 shrink-0"
            />
            <span className="upr-logo-brand truncate">{ORG_NAME}</span>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-4 text-[11px] sm:text-sm font-semibold shrink-0">
            <Link href="/" className="text-slate-300 hover:text-white transition-colors whitespace-nowrap">
              Lobbies
            </Link>
            <Link href="/my-tournaments" className="text-slate-300 hover:text-white transition-colors whitespace-nowrap">
              Find Room
            </Link>
            {isAdmin && (
              <Link href="/admin" className="text-amber-300 font-bold hover:underline whitespace-nowrap">
                ⚡ Admin
              </Link>
            )}
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = "/";
              }}
              className="text-xs text-slate-400 hover:text-white transition-colors"
            >
              Sign out
            </button>
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-10 space-y-5">
        {/* ── 1-Tap Section Quick-Jump Bar ── */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { id: "profile-identity", label: "🪪 Identity" },
            { id: "profile-wallet", label: "💰 App Wallet" },
            ...(userEmail ? [{ id: "profile-refer", label: "🤝 Refer & Earn" }] : []),
            { id: "profile-bookings", label: "🎟️ Bookings & IDPs" },
          ].map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() =>
                document.getElementById(sec.id)?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-black transition-all active:scale-95 cursor-pointer ${
                device.isNativeApp
                  ? "border-white/15 bg-white/[0.06] hover:bg-white/15 text-slate-100"
                  : "border-slate-300 bg-white hover:bg-slate-100 text-slate-800 shadow-2xs"
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>

        {/* ── Gamer Identity Card & Inline Profile Editor ── */}
        <section id="profile-identity" className="scroll-mt-20 rounded-3xl border border-amber-400/30 bg-gradient-to-br from-[#0F1B3B] via-[#0B142C] to-[#080E21] text-white p-4 sm:p-6 shadow-xl space-y-4">
          <div className="flex items-center gap-3.5 min-w-0 w-full">
            <div className="w-14 h-14 rounded-2xl bg-[#FFB800] text-slate-950 text-3xl flex items-center justify-center shadow-lg shrink-0">
              {profile.avatarEmoji || "🦅"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-black text-white truncate max-w-full">
                  {profile.displayName || profile.ign || (userEmail ? userEmail.split("@")[0] : "Uprising Captain")}
                </h1>
                <span className="rounded-full bg-amber-400/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-black text-[#FFB800] shrink-0">
                  {profile.role}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-semibold truncate mt-0.5">
                {profile.ign ? `BGMI IGN: ${profile.ign}` : "Tap Edit Profile to add your BGMI IGN & UID"}
                {profile.bgmiUid ? ` · UID ${profile.bgmiUid}` : ""}
              </p>
              {profile.squadName && (
                <p className="text-[11px] text-emerald-300 font-bold truncate mt-0.5">
                  🛡️ Default Squad: {profile.squadName}
                </p>
              )}

              {/* Copyable Unique Player ID & Username (For Admin Wallet Search & Support) */}
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <button
                  type="button"
                  onClick={() => copyIdentity(playerCode, "id")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-amber-400/40 px-2.5 py-1 text-[11px] font-mono font-black text-[#FFB800] cursor-pointer transition-colors"
                  title="Tap to copy your Player ID"
                >
                  <span>ID: {playerCode}</span>
                  <span className="text-[10px] text-white/80 font-sans">
                    {copiedIdTag === "id" ? "✓ Copied" : "📋 Copy"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => copyIdentity(playerUsername, "username")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 px-2.5 py-1 text-[11px] font-mono font-bold text-slate-200 cursor-pointer transition-colors max-w-full"
                  title="Tap to copy your Username"
                >
                  <span className="truncate max-w-[160px]">{playerUsername}</span>
                  <span className="text-[10px] text-amber-300 font-sans shrink-0">
                    {copiedIdTag === "username" ? "✓ Copied" : "📋 Copy"}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Dedicated Zero-Overlap Button Grid */}
          <div className={`grid gap-2 w-full ${isAdmin ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
            <button
              type="button"
              onClick={() => {
                setDraftProfile(profile);
                setEditingProfile((v) => !v);
                setProfileFeedback(null);
              }}
              className="min-h-[40px] rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-3 py-2 text-xs shadow-md transition-all active:scale-95 cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5"
            >
              <span>{editingProfile ? "Cancel Edit" : "✏️ Edit Profile"}</span>
            </button>

            {isAdmin && (
              <Link
                href="/admin"
                className="min-h-[40px] rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-black px-3 py-2 text-xs whitespace-nowrap flex items-center justify-center gap-1.5"
              >
                <span>⚡ Admin Panel</span>
              </Link>
            )}

            {!userEmail ? (
              <Link
                href="/login?next=/profile"
                className={`min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold px-3 py-2 text-xs whitespace-nowrap flex items-center justify-center ${
                  isAdmin ? "col-span-2 sm:col-span-1" : ""
                }`}
              >
                Sign In / Create Account
              </Link>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await supabase.auth.signOut();
                  window.location.href = "/";
                }}
                className={`min-h-[40px] rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-bold px-3 py-2 text-xs cursor-pointer whitespace-nowrap flex items-center justify-center ${
                  isAdmin ? "col-span-2 sm:col-span-1" : ""
                }`}
              >
                Sign Out
              </button>
            )}
          </div>

          {profileFeedback && (
            <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-bold text-emerald-200">
              ✓ {profileFeedback.text}
            </div>
          )}

          {editingProfile && (
            <form onSubmit={handleSaveProfile} className="pt-3 border-t border-white/10 space-y-3.5">
              {/* Avatar Emoji Picker */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                  Choose Player Emblem
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {AVATAR_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setDraftProfile((p) => ({ ...p, avatarEmoji: em }))}
                      className={`w-10 h-10 rounded-xl text-xl flex items-center justify-center border transition-all cursor-pointer ${
                        draftProfile.avatarEmoji === em
                          ? "bg-[#FFB800] border-[#FFB800] scale-105 shadow-md"
                          : "bg-white/5 border-white/15 hover:bg-white/10"
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">Display Name</label>
                  <input
                    type="text"
                    value={draftProfile.displayName}
                    onChange={(e) => setDraftProfile((p) => ({ ...p, displayName: e.target.value }))}
                    placeholder="e.g. Sachin"
                    maxLength={40}
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">BGMI In-Game Name (IGN)</label>
                  <input
                    type="text"
                    value={draftProfile.ign}
                    onChange={(e) => setDraftProfile((p) => ({ ...p, ign: e.target.value }))}
                    placeholder="e.g. UPRxSHADOW"
                    maxLength={32}
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">BGMI Character UID</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draftProfile.bgmiUid}
                    onChange={(e) =>
                      setDraftProfile((p) => ({
                        ...p,
                        bgmiUid: e.target.value.replace(/\D/g, "").slice(0, 14),
                      }))
                    }
                    placeholder="e.g. 5123456789"
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">
                    Default Squad / Clan Name (Auto-fills booking)
                  </label>
                  <input
                    type="text"
                    value={draftProfile.squadName}
                    onChange={(e) => setDraftProfile((p) => ({ ...p, squadName: e.target.value }))}
                    placeholder="e.g. Uprising Originals"
                    maxLength={40}
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">Primary Squad Role</label>
                  <select
                    value={draftProfile.role}
                    onChange={(e) =>
                      setDraftProfile((p) => ({ ...p, role: e.target.value as PlayerRole }))
                    }
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-[#FFB800]"
                  >
                    {PLAYER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-300">WhatsApp Number (10 digits)</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={draftProfile.whatsapp}
                    onChange={(e) =>
                      setDraftProfile((p) => ({
                        ...p,
                        whatsapp: e.target.value.replace(/\D/g, "").slice(0, 10),
                      }))
                    }
                    placeholder="e.g. 9876543210"
                    maxLength={10}
                    className="w-full rounded-xl border border-white/15 bg-[#060B19] px-3 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#FFB800]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-lg cursor-pointer disabled:opacity-50"
              >
                {savingProfile ? "Saving Profile…" : "💾 Save Profile Details"}
              </button>
            </form>
          )}
        </section>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2
              className={`text-xl sm:text-2xl font-black ${
                device.isNativeApp ? "text-white" : "text-slate-900"
              }`}
            >
              My Bookings &amp; IDP
            </h2>
            <p className={`text-xs sm:text-sm mt-0.5 ${device.isNativeApp ? "text-slate-400" : "text-slate-500"}`}>
              Manage your registered squads, 3-match custom rooms, and official lobby groups.
            </p>
          </div>
          <Link
            href="/my-tournaments"
            className="rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400 px-3 py-1.5 text-xs font-black"
          >
            🔍 Search by UTR
          </Link>
        </div>

        {/* ── Live App Wallet, Cashfree Recharge, Refunds & Partial Withdrawals ── */}
        <div id="profile-wallet" className="scroll-mt-20">
          <AppWalletPanel
            userId={authUserId}
            email={userEmail}
            whatsapp={profile.whatsapp}
            teamName={profile.squadName}
            isDark={device.isNativeApp}
          />
        </div>

        {/* ── Refer & Earn: invite link + non-withdrawable bonus credit ── */}
        {userEmail && (
          <div id="profile-refer" className="scroll-mt-20">
            <ReferEarnPanel />
          </div>
        )}

        <div id="profile-bookings" className="scroll-mt-20" />

        {err && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-600 font-bold flex items-center justify-between gap-3">
            <span>⚠️ {err}</span>
            <button
              type="button"
              onClick={() => {
                setRegs(null);
                loadRegistrations();
              }}
              className="shrink-0 rounded-lg bg-red-600 hover:bg-red-500 px-3 py-1.5 font-black text-white cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Tab Filters + Refresh */}
        <div className="flex items-center gap-2">
          <div
            className={`flex-1 flex gap-1.5 p-1 rounded-2xl overflow-x-auto no-scrollbar ${
              device.isNativeApp ? "bg-[#0E1730] border border-white/10" : "bg-slate-200/80"
            }`}
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`shrink-0 flex-1 min-w-[76px] rounded-xl px-2.5 py-2 text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                  tab === t.key
                    ? device.isNativeApp
                      ? "bg-[#FFB800] text-slate-950 font-black shadow-sm"
                      : "bg-white text-slate-950 font-black shadow-sm"
                    : device.isNativeApp
                    ? "text-slate-300 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-black ${
                    tab === t.key
                      ? "bg-slate-950 text-[#FFB800]"
                    : device.isNativeApp
                    ? "bg-white/10 text-slate-300"
                    : "bg-slate-300/80 text-slate-700"
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
          </div>
          <RefreshCircleButton
            onRefresh={loadRegistrations}
            tone={device.isNativeApp ? "dark" : "light"}
            size="md"
            title="Refresh my bookings, slots & IDPs"
          />
        </div>

        {/* Systematic Month & Date Filter Bar (Defaults to Today IST; lets user pick ANY date like 12th) */}
        <div
          className={`rounded-2xl border p-3.5 space-y-3 ${
            device.isNativeApp
              ? "border-white/10 bg-[#0E1730] text-white"
              : "border-slate-200 bg-white text-slate-900 shadow-xs"
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-black uppercase tracking-wider text-amber-500">
              📅 Browse by Date {dateFilterMode === "date" ? `· ${formatDateChipLabel(selectedDate)}` : "· All Dates"}
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const todayD = getTodayIstDateKey();
                  setSelectedDate(todayD);
                  setSelectedMonth(todayD.slice(0, 7));
                  setDateFilterMode("date");
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-black cursor-pointer transition-colors ${
                  dateFilterMode === "date" && selectedDate === getTodayIstDateKey()
                    ? "bg-[#FFB800] text-slate-950"
                    : device.isNativeApp
                    ? "bg-white/10 text-slate-300 hover:bg-white/15"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDateFilterMode("all")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-black cursor-pointer transition-colors ${
                  dateFilterMode === "all"
                    ? "bg-indigo-600 text-white"
                    : device.isNativeApp
                    ? "bg-white/10 text-slate-300 hover:bg-white/15"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                All Dates ({tabMatchedRegs.length})
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setSelectedDate(e.target.value);
                  setSelectedMonth(e.target.value.slice(0, 7));
                  setDateFilterMode("date");
                }}
                aria-label="Pick specific booking date"
                className={`rounded-lg border px-2 py-1 text-[11px] font-bold outline-none ${
                  device.isNativeApp
                    ? "border-white/20 bg-[#060B19] text-white"
                    : "border-slate-300 bg-slate-50 text-slate-900"
                }`}
              />
            </div>
          </div>

          {/* Month Selector */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {availableMonths.map((mk) => (
              <button
                key={mk}
                type="button"
                onClick={() => {
                  setSelectedMonth(mk);
                  const datesInM = Array.from(
                    new Set(
                      tabMatchedRegs
                        .map((r) => getIstDateKey(r.event_starts_at))
                        .filter((dk) => dk && dk.startsWith(mk))
                    )
                  ).sort((a, b) => b.localeCompare(a));
                  const todayD = getTodayIstDateKey();
                  setSelectedDate(datesInM.includes(todayD) ? todayD : datesInM[0] || `${mk}-01`);
                  setDateFilterMode("date");
                }}
                className={`shrink-0 rounded-xl px-3 py-1 text-[11px] font-black cursor-pointer transition-all ${
                  selectedMonth === mk && dateFilterMode === "date"
                    ? "bg-white text-slate-950"
                    : device.isNativeApp
                    ? "bg-white/[0.06] text-slate-300 hover:bg-white/10"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {formatMonthLabel(mk)}
              </button>
            ))}
          </div>

          {/* Dates in Selected Month */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {availableDatesInMonth.map((dk) => {
              const count = tabMatchedRegs.filter((r) => getIstDateKey(r.event_starts_at) === dk).length;
              const isSelected = dateFilterMode === "date" && selectedDate === dk;
              return (
                <button
                  key={dk}
                  type="button"
                  onClick={() => {
                    setSelectedDate(dk);
                    setSelectedMonth(dk.slice(0, 7));
                    setDateFilterMode("date");
                  }}
                  className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer flex items-center gap-1.5 transition-all ${
                    isSelected
                      ? "bg-[#FFB800] text-slate-950 font-black shadow-xs"
                      : device.isNativeApp
                      ? "bg-[#060B19] border border-white/15 text-slate-200"
                      : "bg-slate-50 border border-slate-200 text-slate-700"
                  }`}
                >
                  <span>{formatDateChipLabel(dk)}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-black ${
                      isSelected
                        ? "bg-slate-950 text-[#FFB800]"
                        : device.isNativeApp
                        ? "bg-white/15 text-slate-200"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* List of Bookings */}
        {regs === null ? (
          <div className="space-y-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : filtered.length === 0 ? (
          <div
            className={`rounded-3xl border p-8 sm:p-10 text-center space-y-3 shadow-sm ${
              device.isNativeApp
                ? "border-white/10 bg-[#0E1730] text-white"
                : "border-slate-200 bg-white text-slate-900"
            }`}
          >
            <span className="text-4xl">📅</span>
            <h3 className={`text-base font-black ${device.isNativeApp ? "text-white" : "text-slate-900"}`}>
              {dateFilterMode === "date"
                ? `No bookings on ${formatDateChipLabel(selectedDate)}`
                : "No bookings in this tab"}
            </h3>
            <p className={`text-xs max-w-sm mx-auto ${device.isNativeApp ? "text-slate-400" : "text-slate-500"}`}>
              {dateFilterMode === "date" && tabMatchedRegs.length > 0
                ? `You have ${tabMatchedRegs.length} booking${tabMatchedRegs.length === 1 ? "" : "s"} on other dates. Pick a highlighted date above or view all dates.`
                : "Pick an open tournament from Arena to register your squad."}
            </p>
            <div className="pt-2 flex items-center justify-center gap-2 flex-wrap">
              {dateFilterMode === "date" && tabMatchedRegs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDateFilterMode("all")}
                  className="rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black px-5 py-2.5 text-xs shadow-md cursor-pointer"
                >
                  Show All {tabMatchedRegs.length} Bookings
                </button>
              )}
              <Link
                href="/"
                className="inline-block rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-5 py-2.5 text-xs shadow-md"
              >
                Browse Lobbies →
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {filtered.map((reg) => (
              <RegistrationCard
                key={reg.id}
                reg={reg}
                nowMs={nowMs}
                onCancel={() => {}}
                cancelling={false}
              />
            ))}
          </div>
        )}

        {/* ── Account Deletion (Play Store data-deletion path) ── */}
        {userEmail && (
          <section className="mt-2 rounded-2xl border border-rose-300/60 bg-rose-50/60 p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h3 className="text-sm font-black text-rose-900">Danger Zone</h3>
                <p className="text-[11px] text-rose-700/90 mt-0.5">
                  Permanently delete your account, profile and wallet data. This cannot be undone.
                </p>
              </div>
              {!showDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDelete(true);
                    setDeleteConfirmText("");
                    setDeleteError(null);
                  }}
                  className="shrink-0 rounded-xl border border-rose-400 bg-white text-rose-700 hover:bg-rose-100 font-black px-3.5 py-2 text-xs cursor-pointer"
                >
                  Delete My Account
                </button>
              )}
            </div>

            {showDelete && (
              <div className="rounded-xl border border-rose-300 bg-white p-3.5 space-y-3">
                <ul className="text-[11px] text-rose-800 space-y-1 list-disc pl-4">
                  <li>Your login, profile and wallet balance will be removed.</li>
                  <li>Payment / order records are kept for accounting &amp; fraud prevention (unlinked from you).</li>
                  <li>This action is permanent and cannot be reversed.</li>
                </ul>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-black text-rose-900">
                    Type <span className="font-mono">DELETE</span> to confirm
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE"
                    autoComplete="off"
                    className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2.5 text-sm font-mono text-rose-900 outline-none focus:border-rose-500"
                  />
                </div>

                {deleteError && (
                  <p className="rounded-lg border border-rose-300 bg-rose-100 px-3 py-2 text-[11px] font-bold text-rose-800">
                    ⚠️ {deleteError}
                  </p>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== "DELETE"}
                    onClick={handleDeleteAccount}
                    className="rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black px-4 py-2 text-xs cursor-pointer"
                  >
                    {deletingAccount ? "Deleting…" : "Permanently Delete Account"}
                  </button>
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => {
                      setShowDelete(false);
                      setDeleteConfirmText("");
                      setDeleteError(null);
                    }}
                    className="rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-bold px-4 py-2 text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
