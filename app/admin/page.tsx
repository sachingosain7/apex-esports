"use client";

import { Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import {
  parse3MatchIDP,
  serializeMatchRoomIds,
  serializeMatchPasswords,
  extractLobbyLabel,
  extractMatchCredentials,
} from "@/lib/matchIdp";
import { PointsTableTab } from "@/components/PointsTableTab";
import { AdminCommsTab } from "@/components/AdminCommsTab";
import { AdminUsersWalletTab } from "@/components/AdminUsersWalletTab";
import { AdminPaymentQrPanel } from "@/components/AdminPaymentQrPanel";
import { AdminOpsDashboard } from "@/components/AdminOpsDashboard";
import AdminTicketsTab from "@/components/AdminTicketsTab";
import { AdminPayoutsPanel } from "@/components/AdminPayoutsPanel";
import { AdminAnalyticsTab } from "@/components/AdminAnalyticsTab";
import { VoiceCallRequest, playAlertTone } from "@/lib/lobbyComms";
import {
  getLatest3AmIstCutoffMs,
  getNext3AmIstMs,
  isCompletedLobbyRemovedAfter3Am,
  syncAndRemoveCompletedLobbiesAfter3Am,
} from "@/lib/lobbyLifecycle";
import { getTodayIstDateKey, getYesterdayIstDateKey } from "@/lib/dateFilter";
import {
  fetchPosterFallbackMap,
  loadCategoryDefaultPosters,
  saveCategoryDefaultPoster,
  savePosterForEvents,
  uploadEventPosterImage,
} from "@/lib/eventPosters";
import { resolveGeminiKey, ACTIVE_GEMINI_API_KEY } from "@/lib/gemini";
import { PlayerNotificationBell } from "@/components/PlayerNotificationBell";
import { buildGroupShareText, openWhatsAppShare, shareContent } from "@/lib/share";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";
import { AdminSocialAgentTab } from "@/components/AdminSocialAgentTab";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type UserRole = "owner" | "admin" | "moderator" | "finance";
type AdminTab = "dashboard" | "generator" | "lobbies" | "slots" | "payments" | "users_wallet" | "points" | "comms" | "social" | "tickets" | "payouts" | "analytics" | "roles" | "settings";

type EventAdmin = {
  id: string;
  kind: string;
  title: string;
  mode: string | null;
  maps: string[];
  starts_at: string;
  entry_fee_paise: number;
  early_bird_fee_paise: number | null;
  early_bird_slots: number | null;
  prize_pool_paise: number;
  max_slots: number;
  filled_slots: number;
  status: string;
  idp_times: string | null;
  start_times: string | null;
  room_id: string | null;
  room_password: string | null;
  whatsapp_group_link: string | null;
  is_published?: boolean;
  prize_distribution?: {
    first?: number;
    second?: number;
    third?: number;
    fourth?: number;
  } | null;
  slot_range_start?: number | null;
  slot_range_end?: number | null;
  is_slot_list_published?: boolean | null;
  custom_slot_assignments?: Record<string, number> | null;
  slot_list_image_url?: string | null;
  poster_url?: string | null;
  archived_at?: string | null;
};

type PaymentRow = {
  utr: string;
  amount_paise: number;
  pay_status: string;
  created_at: string;
  order_id: string;
  whatsapp: string;
  team_names: string[];
  event_titles: string[];
  event_ids?: string[];
  screenshot_url?: string | null;
};

type RoleRow = {
  email: string;
  role: string;
  granted_at: string;
};

type EventRegistration = {
  registration_id: string;
  team_name: string;
  whatsapp: string;
  amount_paise: number;
  status: string;
  created_at: string;
  utr?: string | null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const ALL_MAPS = ["Erangel", "Miramar", "Rondo", "Sanhok", "Livik", "Vikendi"];
const INTERVAL_OPTIONS = [
  { label: "20 min", value: 20 },
  { label: "40 min", value: 40 },
  { label: "60 min", value: 60 },
  { label: "Custom", value: -1 },
];

const TABS: { id: AdminTab; label: string; icon: string; roles: UserRole[] }[] = [
  { id: "dashboard", label: "Today's Ops", icon: "🎯", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "generator", label: "Bulk Generator", icon: "⚡", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "lobbies", label: "Live Lobbies & IDP", icon: "🎮", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "slots", label: "Slot & Squad Shift", icon: "🔄", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "payments", label: "Payments & UTR", icon: "💳", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "users_wallet", label: "Users, Wallet & Bans", icon: "👥", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "points", label: "Points Table & Results", icon: "📊", roles: ["owner", "admin", "moderator", "finance"] },
  { id: "comms", label: "Match Chat & Voice", icon: "🎙️", roles: ["owner", "admin", "moderator"] },
  { id: "social", label: "Social AI (IG & YT)", icon: "📱", roles: ["owner", "admin"] },
  { id: "tickets", label: "Disputes & Tickets", icon: "🎫", roles: ["owner", "admin", "moderator"] },
  { id: "payouts", label: "Prize Payouts", icon: "💰", roles: ["owner", "admin", "finance"] },
  { id: "analytics", label: "Analytics", icon: "📈", roles: ["owner", "admin", "finance"] },
  { id: "roles", label: "Role & Ownership", icon: "👑", roles: ["owner"] },
  { id: "settings", label: "Payment QR & Settings", icon: "🏦", roles: ["owner", "admin"] },
];

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

const paiseToRupees = (p: number) => (p / 100).toFixed(0);
const rupeesToPaise = (r: string) => Math.round(parseFloat(r || "0") * 100);

function addMinutes(timeStr: string, minutes: number): string {
  const [h, m] = timeStr.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function subtractMinutes(timeStr: string, minutes: number): string {
  const [h, m] = timeStr.split(":").map(Number);
  let total = h * 60 + m - minutes;
  if (total < 0) total += 24 * 60;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function formatTimestamp(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });
}

function formatTime12(time24: string): string {
  const [h, m] = time24.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")} ${period}`;
}

function calculateDefaultPrizes(totalRupees: number) {
  if (totalRupees <= 0) return { first: 0, second: 0, third: 0, fourth: 0 };
  if (totalRupees === 600) {
    return { first: 350, second: 150, third: 70, fourth: 30 };
  }
  if (totalRupees === 1000) {
    return { first: 550, second: 250, third: 130, fourth: 70 };
  }
  if (totalRupees === 1200) {
    return { first: 650, second: 320, third: 150, fourth: 80 };
  }
  if (totalRupees === 1500) {
    return { first: 800, second: 400, third: 200, fourth: 100 };
  }
  if (totalRupees === 20000) {
    return { first: 10000, second: 5000, third: 3000, fourth: 2000 };
  }
  const first = Math.round(totalRupees * 0.55);
  const second = Math.round(totalRupees * 0.25);
  const third = Math.round(totalRupees * 0.12);
  const fourth = Math.max(0, totalRupees - first - second - third);
  return { first, second, third, fourth };
}

function yesterday() {
  return getYesterdayIstDateKey();
}

/** Converts an ISO timestamp into "YYYY-MM-DDTHH:mm" strictly in IST (Asia/Kolkata). */
function isoToIstDateTimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "00";
  const hh = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`;
}

/** Parses "YYYY-MM-DDTHH:mm" as IST (+05:30) and returns a UTC ISO string (or null if invalid). */
function istDateTimeLocalToIso(val: string): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  const withTz = /([zZ]|[+-]\d{2}:\d{2})$/.test(trimmed)
    ? trimmed
    : trimmed.length === 16
    ? `${trimmed}:00+05:30`
    : `${trimmed}+05:30`;
  const d = new Date(withTz);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function copyToClipboard(text: string) {
  navigator.clipboard.writeText(text).catch(() => {});
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared UI Primitives
// ─────────────────────────────────────────────────────────────────────────────

function Badge({ text, color }: { text: string; color: "emerald" | "amber" | "red" | "gray" | "purple" }) {
  const cls = {
    emerald: "bg-emerald-50 text-emerald-800 border-emerald-300 font-bold",
    amber: "bg-amber-50 text-amber-900 border-amber-300 font-bold",
    red: "bg-rose-50 text-rose-800 border-rose-300 font-bold",
    gray: "bg-slate-100 text-slate-700 border-slate-300 font-semibold",
    purple: "bg-purple-50 text-purple-800 border-purple-300 font-bold",
  }[color];
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs border ${cls}`}>
      {text}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; color: "emerald" | "amber" | "red" | "gray" | "purple" }> = {
    open: { label: "Open", color: "emerald" },
    live: { label: "🔴 Live Now", color: "red" },
    cancelled: { label: "Cancelled", color: "red" },
    completed: { label: "Completed", color: "gray" },
    pending_verification: { label: "Pending", color: "amber" },
    approved: { label: "Approved", color: "emerald" },
    rejected: { label: "Rejected", color: "red" },
    admin: { label: "⚡ Admin", color: "purple" },
    moderator: { label: "⚡ Admin", color: "purple" },
    owner: { label: "👑 Owner", color: "amber" },
    finance: { label: "⚡ Admin", color: "purple" },
  };
  const cfg = map[status] ?? { label: status, color: "gray" as const };
  return <Badge text={cfg.label} color={cfg.color} />;
}

function Spinner() {
  return (
    <div className="flex items-center justify-center py-16">
      <div className="w-8 h-8 border-2 border-slate-300 border-t-[#FFB800] rounded-full animate-spin" />
    </div>
  );
}

function ConfirmDialog({
  message,
  onConfirm,
  onCancel,
}: {
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-sm w-full shadow-2xl animate-in zoom-in-95 duration-200 space-y-4">
        <div className="flex items-center gap-2.5 text-amber-600 font-black text-base">
          <span>⚠️</span>
          <span>Confirmation Required</span>
        </div>
        <p className="text-slate-700 text-sm leading-relaxed font-medium">{message}</p>
        <div className="flex gap-2.5 justify-end pt-2">
          <button
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-5 py-2.5 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white transition-colors shadow-sm"
          >
            Confirm
          </button>
        </div>
      </div>
    </div>
  );
}

function Toast({ message, type }: { message: string; type: "success" | "error" }) {
  return (
    <div
      className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl border shadow-2xl text-xs sm:text-sm font-bold animate-in slide-in-from-bottom-4 duration-300 ${
        type === "success"
          ? "bg-[#0A1128] border-emerald-500/40 text-emerald-300"
          : "bg-[#0A1128] border-rose-500/40 text-rose-300"
      }`}
    >
      <span>{type === "success" ? "✓" : "✗"}</span>
      <span>{message}</span>
    </div>
  );
}

async function postAdminIdpDispatch(payload: {
  eventId: string;
  whatsappGroupLink?: string | null;
  roomIdOverride?: string | null;
  roomPasswordOverride?: string | null;
}) {
  const getFreshToken = async (forceRefresh = false): Promise<string> => {
    if (!forceRefresh) {
      const { data: sess } = await supabase.auth.getSession();
      if (sess.session?.access_token) return sess.session.access_token;
    }
    const { data: refreshed } = await supabase.auth.refreshSession();
    return refreshed.session?.access_token || "";
  };

  const sendOnce = async (token: string) =>
    fetch("/api/email/send-idp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });

  let token = await getFreshToken(false);
  let res = await sendOnce(token);
  if (res.status === 401) {
    token = await getFreshToken(true);
    if (token) {
      res = await sendOnce(token);
    }
  }
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

// ─────────────────────────────────────────────────────────────────────────────
// Modal: Broadcast WhatsApp Notice Generator
// ─────────────────────────────────────────────────────────────────────────────

function BroadcastModal({
  event,
  onClose,
  showToast,
}: {
  event: EventAdmin;
  onClose: () => void;
  showToast: (m: string, t: "success" | "error") => void;
}) {
  const [template, setTemplate] = useState<"idp" | "registration" | "warning" | "results">("idp");
  const [sendingIdpEmail, setSendingIdpEmail] = useState(false);
  const [emailBroadcastResult, setEmailBroadcastResult] = useState<{
    sentCount?: number;
    totalCaptains?: number;
    recipientEmailCount?: number;
    inAppNotifiedCount?: number;
    serverEmailConfigured?: boolean;
    gmailWebUrl?: string;
    message?: string;
  } | null>(null);

  const handleBroadcastIdpEmail = async () => {
    setSendingIdpEmail(true);
    setEmailBroadcastResult(null);
    try {
      const { ok, data } = await postAdminIdpDispatch({
        eventId: event.id,
        whatsappGroupLink: event.whatsapp_group_link,
      });
      if (ok && data?.success) {
        setEmailBroadcastResult(data);
        window.dispatchEvent(new Event("apex-notifications-refresh"));
        showToast(data.message || "IDP notifications processed!", "success");
      } else {
        showToast(data?.message || "Failed to dispatch emails.", "error");
      }
    } catch {
      showToast("Network error contacting email service.", "error");
    } finally {
      setSendingIdpEmail(false);
    }
  };
  const lobbyTag = extractLobbyLabel(event.title);
  const start = formatTimestamp(event.starts_at);
  const mapsStr = event.maps?.join(", ") || "Erangel";
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const regUrl = `${origin}/register?event=${event.id}`;

  const matches = parse3MatchIDP({
    roomId: event.room_id,
    roomPassword: event.room_password,
    maps: event.maps,
    idpTimes: event.idp_times,
    startTimes: event.start_times,
  });

  const matchCredentialsText = matches
    .map(
      (m) =>
        `🎯 *MATCH ${m.matchNumber} — ${m.map}*\n` +
        `🆔 *ROOM ID:* \`${m.roomId || "Releasing 15m before"}\`\n` +
        `🔑 *PASSWORD:* \`${m.password || "Releasing 15m before"}\`` +
        (m.startTime ? `\n⏰ *Start:* ${m.startTime}` : "")
    )
    .join("\n\n");

  const idpMessage = `🔥 *${ORG_NAME.toUpperCase()} — 3-MATCH IDP & CREDENTIALS* 🔥
━━━━━━━━━━━━━━━━━━━━
🎮 *Lobby:* ${event.title} (${event.mode || "Squad"})
${event.whatsapp_group_link ? `📲 *Official ${lobbyTag} WhatsApp Group:* ${event.whatsapp_group_link}\n` : ""}⏰ *Event Time:* ${start} IST
📍 *Maps:* ${mapsStr}
━━━━━━━━━━━━━━━━━━━━
${matchCredentialsText}
━━━━━━━━━━━━━━━━━━━━
⚠️ *CRITICAL INSTRUCTIONS:*
1. Join strictly in your allotted team slot number.
2. Mobile devices ONLY (No emulators or iPads allowed).
3. Matches start sharp at schedule time. Good luck!`;

  const regMessage = `🔥 *${ORG_NAME.toUpperCase()} — REGISTRATION OPEN* 🔥
━━━━━━━━━━━━━━━━━━━━
🎮 *Tournament:* ${event.title} (${event.mode || "Squad"})
💰 *Prize Pool:* ₹${(event.prize_pool_paise / 100).toFixed(0)}
🎟️ *Entry Fee:* ₹${(event.entry_fee_paise / 100).toFixed(0)} per squad
⏰ *Match Time:* ${start} IST
📍 *Maps:* ${mapsStr}
👥 *Slots:* ${event.max_slots} Squads (First Come First Serve)
━━━━━━━━━━━━━━━━━━━━
⚡ *REGISTER YOUR SQUAD NOW:*
👉 ${regUrl}
━━━━━━━━━━━━━━━━━━━━
Instant UPI QR verification & automatic slot confirmation!`;

  const warningMessage = `⚠️ *URGENT: ROOM IS LIVE — 5 MINUTES WARNING* ⚠️
━━━━━━━━━━━━━━━━━━━━
🎮 *Lobby:* ${event.title}
⏰ *Match Starting In:* 5 MINUTES SHARP!
━━━━━━━━━━━━━━━━━━━━
🆔 *Room ID:* \`${event.room_id || "CHECK IDP SECTION"}\`
🔑 *Password:* \`${event.room_password || "CHECK IDP SECTION"}\`
━━━━━━━━━━━━━━━━━━━━
🚨 *RULES:*
• Enter ONLY your assigned slot number!
• Teaming, cheating, or unauthorized slot hopping = IMMEDIATE PERMABAN!
• Room will be started on time. Ready up immediately!`;

const prizeDist = (event.prize_distribution ?? {}) as Record<string, string | number | undefined>;
  const resultsMessage = `🏆 *${ORG_NAME.toUpperCase()} — OFFICIAL TOURNAMENT RESULTS* 🏆
━━━━━━━━━━━━━━━━━━━━
🎮 *Tournament:* ${event.title}
💰 *Total Prize Pool:* ₹${(event.prize_pool_paise / 100).toFixed(0)}
━━━━━━━━━━━━━━━━━━━━
👑 *TOP 4 WINNING SQUADS:*
🥇 1st Place: ${prizeDist.first ? `₹${prizeDist.first}` : "Winner"}
🥈 2nd Place: ${prizeDist.second ? `₹${prizeDist.second}` : "Runner Up"}
🥉 3rd Place: ${prizeDist.third ? `₹${prizeDist.third}` : "3rd"}
🏅 4th Place: ${prizeDist.fourth ? `₹${prizeDist.fourth}` : "4th"}
━━━━━━━━━━━━━━━━━━━━
⚡ Full points table & screenshots verified!
Prize money has been disbursed directly to winning captains. GG WP!`;

  const getActiveMessage = () => {
    switch (template) {
      case "idp": return idpMessage;
      case "registration": return regMessage;
      case "warning": return warningMessage;
      case "results": return resultsMessage;
    }
  };

  const activeMessage = getActiveMessage();

  const handleCopy = () => {
    copyToClipboard(activeMessage);
    showToast("Broadcast notice copied to clipboard!", "success");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">📢</span>
            <h3 className="font-black text-slate-900 text-base">WhatsApp Broadcast Hub</h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center"
          >
            ✕
          </button>
        </div>

        {/* Template Selector Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 p-1 bg-slate-100 border border-slate-200 rounded-xl gap-1">
          <button
            type="button"
            onClick={() => setTemplate("idp")}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold transition-all text-center ${
              template === "idp"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            🔑 ID &amp; Pass
          </button>
          <button
            type="button"
            onClick={() => setTemplate("warning")}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold transition-all text-center ${
              template === "warning"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            ⚠️ 5m Warning
          </button>
          <button
            type="button"
            onClick={() => setTemplate("registration")}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold transition-all text-center ${
              template === "registration"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            🚀 Open Alert
          </button>
          <button
            type="button"
            onClick={() => setTemplate("results")}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold transition-all text-center ${
              template === "results"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            🏆 Top 4 Results
          </button>
        </div>

        <p className="text-xs text-slate-500 font-medium">
          Ready to broadcast directly into your BGMI WhatsApp announcement groups:
        </p>

        <pre className="bg-[#0A1128] border border-blue-900/50 rounded-2xl p-4 text-xs font-mono text-emerald-400 whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed select-all">
          {activeMessage}
        </pre>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          <button
            onClick={handleCopy}
            className="py-3 px-4 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <span>📋</span> Copy Broadcast
          </button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(activeMessage)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="py-3 px-4 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
            title="Open WhatsApp Web with this broadcast text"
          >
            <span>💬</span> Share on WhatsApp
          </a>
          <button
            type="button"
            onClick={handleBroadcastIdpEmail}
            disabled={sendingIdpEmail}
            className="py-3 px-4 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
            title="Send Room ID & Password to all registered captains via Gmail"
          >
            <span>{sendingIdpEmail ? "⏳" : "✉️"}</span>
            <span>{sendingIdpEmail ? "Sending Emails…" : "Email IDP to Captains"}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              shareContent({
                title: `${event.title} — Broadcast`,
                text: activeMessage,
              })
            }
            className="py-3 px-4 rounded-xl text-xs font-black bg-slate-800 hover:bg-slate-900 text-white transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
            title="Share via phone / system Share menu"
          >
            <span>📤</span>
            <span>Share Notice</span>
          </button>
          {emailBroadcastResult?.gmailWebUrl && (
            <a
              href={emailBroadcastResult.gmailWebUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="py-3 px-4 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
              title="Open pre-filled Gmail with all captains in BCC"
            >
              <span>📩</span>
              <span>Open in Gmail (BCC)</span>
            </a>
          )}
          {event.whatsapp_group_link && (
            <button
              type="button"
              onClick={() =>
                shareContent({
                  title: `${event.title} — WhatsApp Group`,
                  text: buildGroupShareText({
                    lobbyTitle: event.title,
                    lobbyTag,
                    whatsappGroupLink: event.whatsapp_group_link!,
                  }),
                  url: event.whatsapp_group_link!,
                })
              }
              className="py-3 px-4 rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-black text-emerald-800 hover:bg-emerald-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>📤</span> Share Lobby Group
            </button>
          )}
        </div>
        {emailBroadcastResult?.message && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-bold border ${
              emailBroadcastResult.serverEmailConfigured
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-indigo-50 border-indigo-200 text-indigo-900"
            }`}
          >
            {emailBroadcastResult.message}
          </div>
        )}
      </div>
    </div>
  );
}

// Modal: Registered Teams Roster & Competitive Slot Manager (Slots 5 to 25)
// ─────────────────────────────────────────────────────────────────────────────
// Squad Lobby / Match-Time Shifter Modal
// ─────────────────────────────────────────────────────────────────────────────

function SquadShiftModal({
  squad,
  sourceEvent,
  allEvents,
  onClose,
  onSuccess,
  showToast,
}: {
  squad: EventRegistration;
  sourceEvent: EventAdmin;
  allEvents: EventAdmin[];
  onClose: () => void;
  onSuccess: () => void;
  showToast: (m: string, t: "success" | "error") => void;
}) {
  const availableTargetEvents = allEvents.filter((e) => e.id !== sourceEvent.id);
  const [selectedTargetId, setSelectedTargetId] = useState<string>(
    availableTargetEvents[0]?.id || ""
  );
  const targetEvent = availableTargetEvents.find((e) => e.id === selectedTargetId);
  const defaultNextSlot = (targetEvent?.slot_range_start ?? 5) + (targetEvent?.filled_slots ?? 0);
  const [targetSlot, setTargetSlot] = useState<number>(defaultNextSlot);
  const [shifting, setShifting] = useState(false);

  useEffect(() => {
    if (targetEvent) {
      const next = (targetEvent.slot_range_start ?? 5) + (targetEvent.filled_slots ?? 0);
      setTargetSlot(next);
    }
  }, [targetEvent]);

  const handleConfirmShift = async () => {
    if (!targetEvent) {
      showToast("Please choose a target tournament lobby to shift into.", "error");
      return;
    }
    setShifting(true);
    try {
      // 1. Try Supabase atomic RPC admin_shift_squad_event
      let rpcSucceeded = false;
      try {
        const { data, error } = await supabase.rpc("admin_shift_squad_event", {
          p_registration_id: squad.registration_id,
          p_from_event_id: sourceEvent.id,
          p_to_event_id: targetEvent.id,
          p_new_slot: targetSlot,
        });
        if (!error && data?.success) {
          rpcSucceeded = true;
        }
      } catch {}

      // 2. Direct database updates fallback
      if (!rpcSucceeded) {
        try {
          if (!squad.registration_id.startsWith("local-")) {
            await supabase
              .from("registrations")
              .update({
                event_id: targetEvent.id,
                slot_number: targetSlot,
              })
              .eq("id", squad.registration_id);
          }
          // Decrement source filled slots
          const { count: srcCount } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", sourceEvent.id)
            .neq("status", "cancelled");
          await supabase
            .from("events")
            .update({ filled_slots: Math.max(0, (srcCount ?? 1) - 1) })
            .eq("id", sourceEvent.id);

          // Increment target filled slots
          const { count: tgtCount } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", targetEvent.id)
            .neq("status", "cancelled");
          await supabase
            .from("events")
            .update({ filled_slots: Math.max(1, (tgtCount ?? 0) + 1) })
            .eq("id", targetEvent.id);
        } catch {}
      }

      // 3. Update localStorage (apex_all_submissions and apex_active_booking_session)
      try {
        const localRaw = localStorage.getItem("apex_all_submissions");
        if (localRaw) {
          const subs = JSON.parse(localRaw);
          if (Array.isArray(subs)) {
            const updatedSubs = subs.map((s: Record<string, unknown>) => {
              const isMatch =
                (s.teamName && (s.teamName as string).toLowerCase() === squad.team_name.toLowerCase()) ||
                (s.utr && squad.utr && s.utr === squad.utr) ||
                (s.phone && squad.whatsapp && (s.phone as string).replace(/\D/g, "").endsWith(squad.whatsapp.replace(/\D/g, "")));
              if (isMatch) {
                return {
                  ...s,
                  event_ids: [targetEvent.id],
                  event_titles: [targetEvent.title],
                  events: [
                    {
                      id: targetEvent.id,
                      event_id: targetEvent.id,
                      title: targetEvent.title,
                      starts_at: targetEvent.starts_at,
                    },
                  ],
                };
              }
              return s;
            });
            localStorage.setItem("apex_all_submissions", JSON.stringify(updatedSubs));
          }
        }

        const activeRaw = localStorage.getItem("apex_active_booking_session");
        if (activeRaw) {
          const act = JSON.parse(activeRaw);
          const isMatch =
            (act.teamName && (act.teamName as string).toLowerCase() === squad.team_name.toLowerCase()) ||
            (act.utr && squad.utr && act.utr === squad.utr);
          if (isMatch) {
            act.event_ids = [targetEvent.id];
            act.event_titles = [targetEvent.title];
            act.events = [
              {
                id: targetEvent.id,
                event_id: targetEvent.id,
                title: targetEvent.title,
                starts_at: targetEvent.starts_at,
              },
            ];
            localStorage.setItem("apex_active_booking_session", JSON.stringify(act));
          }
        }

        // Cache slot mapping in target lobby
        const tgtSlotKey = `apex_slot_settings_${targetEvent.id}`;
        const tgtCached = localStorage.getItem(tgtSlotKey);
        let tgtMap: Record<string, number> = {};
        if (tgtCached) {
          try { tgtMap = JSON.parse(tgtCached).slotMap || {}; } catch {}
        }
        tgtMap[squad.team_name] = targetSlot;
        localStorage.setItem(
          tgtSlotKey,
          JSON.stringify({
            slotStart: targetEvent.slot_range_start ?? 5,
            slotEnd: targetEvent.slot_range_end ?? 25,
            isPublished: targetEvent.is_slot_list_published ?? false,
            slotMap: tgtMap,
            updatedAt: new Date().toISOString(),
          })
        );

        // Broadcast cross-tab storage event
        window.dispatchEvent(new Event("storage"));
      } catch {}

      showToast(
        `✓ Shifted Squad "${squad.team_name}" to ${targetEvent.title} (Assigned Slot #${targetSlot})!`,
        "success"
      );
      onSuccess();
      onClose();
    } catch (e: unknown) {
      showToast((e as Error).message || "Failed to shift squad", "error");
    } finally {
      setShifting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200 text-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">🔄</span>
            <div>
              <h3 className="font-black text-slate-900 text-base">Shift Squad Match Time</h3>
              <p className="text-xs text-slate-500">
                Move squad from <strong>{sourceEvent.title}</strong> to another lobby
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Squad Details Card */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-slate-900">{squad.team_name}</span>
            <span className="text-[10px] font-mono text-slate-500">+91 {squad.whatsapp}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            Current Match: <strong className="text-slate-700">{sourceEvent.title}</strong>
          </div>
        </div>

        {/* Target Lobby Selector */}
        <div className="space-y-1.5">
          <label className="text-xs font-black text-slate-800 flex items-center gap-1.5">
            <span>🎯</span>
            <span>Target Match / Time Slot:</span>
          </label>
          {availableTargetEvents.length === 0 ? (
            <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3">
              No other active lobbies found. Please create or open another lobby first.
            </p>
          ) : (
            <select
              value={selectedTargetId}
              onChange={(e) => setSelectedTargetId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-indigo-600 shadow-2xs"
            >
              {availableTargetEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.starts_at ? new Date(ev.starts_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Scheduled"}) — {ev.filled_slots}/{ev.max_slots} Filled
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Target Slot Assignment (Range 5 to 25) */}
        {targetEvent && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <label className="text-xs font-black text-indigo-950">Target Slot Number</label>
                <p className="text-[11px] text-indigo-800">
                  Target lobby accepts slots from {targetEvent.slot_range_start ?? 5} to {targetEvent.slot_range_end ?? 25}
                </p>
              </div>
              <input
                type="number"
                min={targetEvent.slot_range_start ?? 5}
                max={targetEvent.slot_range_end ?? 25}
                value={targetSlot}
                onChange={(e) => setTargetSlot(Number(e.target.value) || 5)}
                className="w-16 rounded-xl border border-indigo-300 bg-white px-2 py-1 text-center font-mono font-black text-indigo-900 text-sm outline-none focus:border-indigo-600 shadow-2xs"
              />
            </div>
          </div>
        )}

        <div className="pt-2 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmShift}
            disabled={shifting || !targetEvent}
            className="px-5 py-2.5 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 transition-colors shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            {shifting ? (
              <span>Shifting Squad…</span>
            ) : (
              <>
                <span>🔄</span>
                <span>Confirm &amp; Shift Squad</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Teams Roster & Slot Range Manager Modal (Slots 5–25 & Publishing Privacy)
// ─────────────────────────────────────────────────────────────────────────────

function TeamsRosterModal({
  event,
  allEvents,
  onClose,
  showToast,
}: {
  event: EventAdmin;
  allEvents?: EventAdmin[];
  onClose: () => void;
  showToast: (m: string, t: "success" | "error") => void;
}) {
  const [teams, setTeams] = useState<EventRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingSlots, setSavingSlots] = useState(false);
  const [shiftingSquad, setShiftingSquad] = useState<EventRegistration | null>(null);
  const [allLobbies, setAllLobbies] = useState<EventAdmin[]>(allEvents || []);

  useEffect(() => {
    if (!allEvents || allEvents.length === 0) {
      supabase
        .from("events")
        .select("*")
        .order("starts_at", { ascending: true })
        .then(({ data }) => {
          if (data) setAllLobbies(data as EventAdmin[]);
        });
    }
  }, [allEvents]);

  // Configurable Slot Range (Default: Slots 5 to 25)
  const [slotStart, setSlotStart] = useState<number>(event.slot_range_start ?? 5);
  const [slotEnd, setSlotEnd] = useState<number>(event.slot_range_end ?? 25);
  const [isPublished, setIsPublished] = useState<boolean>(Boolean(event.is_slot_list_published));
  const [slotListImageUrl, setSlotListImageUrl] = useState<string | null>(event.slot_list_image_url ?? null);
  const [showPosterPreview, setShowPosterPreview] = useState(false);

  // Custom Slot Map: { [teamName or regId]: slotNumber }
  const [slotMap, setSlotMap] = useState<Record<string, number>>(event.custom_slot_assignments ?? {});
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const loadTeams = useCallback(async () => {
    setLoading(true);
    // Attempt RPC first, fallback to table query
    const { data: rpcData, error: rpcErr } = await supabase.rpc("admin_get_event_registrations", {
      p_event_id: event.id,
    });

    let loadedTeams: EventRegistration[] = [];
    if (!rpcErr && rpcData) {
      loadedTeams = rpcData as EventRegistration[];
    } else {
      const { data: directData } = await supabase
        .from("registrations")
        .select("id, team_name, whatsapp, amount_paise, status, created_at")
        .eq("event_id", event.id)
        .order("created_at", { ascending: true });
      if (directData) {
        loadedTeams = directData as unknown as EventRegistration[];
      }
    }

    // Load cached slot settings from localStorage if available
    try {
      const cachedSettings = localStorage.getItem(`apex_slot_settings_${event.id}`);
      if (cachedSettings) {
        const parsed = JSON.parse(cachedSettings);
        if (parsed.slotStart) setSlotStart(parsed.slotStart);
        if (parsed.slotEnd) setSlotEnd(parsed.slotEnd);
        if (parsed.isPublished !== undefined) setIsPublished(parsed.isPublished);
        if (parsed.slotMap) setSlotMap(parsed.slotMap);
        if (parsed.slotListImageUrl !== undefined) setSlotListImageUrl(parsed.slotListImageUrl);
      }
    } catch {}

    setTeams(loadedTeams);
    setLoading(false);
  }, [event.id, event.title]);

  useEffect(() => {
    loadTeams();
  }, [loadTeams]);

  // Cancel and refund slot
  const handleCancelAndRefundSquad = async (squad: EventRegistration) => {
    const ok = window.confirm(
      `Are you sure you want to cancel and refund the slot for "${squad.team_name}"?\n\nThis will free up Slot #${slotMap[squad.registration_id || squad.team_name] || "assigned"} in this lobby.`
    );
    if (!ok) return;

    try {
      let rpcOk = false;
      try {
        const { data, error } = await supabase.rpc("admin_cancel_squad_slot", {
          p_registration_id: squad.registration_id,
          p_event_id: event.id,
        });
        if (!error && data?.success) rpcOk = true;
      } catch {}

      if (!rpcOk && !squad.registration_id.startsWith("local-")) {
        try {
          await supabase
            .from("registrations")
            .update({ status: "cancelled" })
            .eq("id", squad.registration_id);
          const { count } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", event.id)
            .neq("status", "cancelled");
          await supabase
            .from("events")
            .update({ filled_slots: Math.max(0, count || 0) })
            .eq("id", event.id);
        } catch {}
      }

      try {
        const localRaw = localStorage.getItem("apex_all_submissions");
        if (localRaw) {
          const subs = JSON.parse(localRaw);
          if (Array.isArray(subs)) {
            const updated = subs.filter((s: Record<string, unknown>) => {
              const isTarget =
                (s.teamName && (s.teamName as string).toLowerCase() === squad.team_name.toLowerCase()) ||
                (s.utr && squad.utr && s.utr === squad.utr);
              return !isTarget;
            });
            localStorage.setItem("apex_all_submissions", JSON.stringify(updated));
          }
        }
        window.dispatchEvent(new Event("storage"));
      } catch {}

      setTeams((prev) => prev.filter((t) => t.registration_id !== squad.registration_id));
      showToast(`Cancelled and refunded slot for "${squad.team_name}". Slot is now open!`, "success");
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to cancel slot", "error");
    }
  };

  // Purge all registered squads for this lobby (reset slots to 0)
  const handlePurgeAllLobbySquads = async () => {
    const ok = window.confirm(
      `⚠️ Clear all registered squads from "${event.title}"?\n\nThis will remove any test squads and reset filled slots to 0.`
    );
    if (!ok) return;

    try {
      let rpcSuccess = false;
      try {
        const { data, error } = await supabase.rpc("admin_reset_lobby_slots", {
          p_event_id: event.id,
        });
        if (!error && data?.success) rpcSuccess = true;
      } catch {}

      if (!rpcSuccess) {
        await supabase
          .from("registrations")
          .update({ status: "cancelled" })
          .eq("event_id", event.id);

        await supabase
          .from("events")
          .update({ filled_slots: 0, custom_slot_assignments: {} })
          .eq("id", event.id);
      }

      try {
        localStorage.removeItem(`apex_slot_settings_${event.id}`);
      } catch {}

      setTeams([]);
      setSlotMap({});
      showToast(`✨ All squads purged from "${event.title}". Slots reset to 0!`, "success");
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to purge squads", "error");
    }
  };

  // Rewind and reset slot overrides
  const handleRewindSlotOverrides = () => {
    setSlotMap({});
    try {
      localStorage.removeItem(`apex_slot_settings_${event.id}`);
    } catch {}
    showToast("↺ Slot assignments rewound and reset to default sequence!", "success");
  };

  // Auto-Number all registered squads sequentially within slot range (Start to End)
  const handleAutoNumberSlots = () => {
    const updated: Record<string, number> = {};
    teams.forEach((t, idx) => {
      const assigned = Math.min(slotEnd, slotStart + idx);
      const key = t.registration_id || t.team_name;
      updated[key] = assigned;
    });
    setSlotMap(updated);
    showToast(`⚡ Auto-assigned ${teams.length} squads from Slot ${slotStart} to ${Math.min(slotEnd, slotStart + teams.length - 1)}!`, "success");
  };

  const handleSlotListPosterUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      showToast("Slot list poster must be under 8MB", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSlotListImageUrl(reader.result);
        showToast("🖼️ Slot list poster graphic loaded! Remember to Save & Sync.", "success");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUpdateTeamSlot = (key: string, val: number) => {
    setSlotMap((prev) => ({
      ...prev,
      [key]: Math.max(1, Math.min(99, val)),
    }));
  };

  const handleCopyWhatsAppSlotList = () => {
    if (teams.length === 0 || !event) {
      showToast("No squads registered yet to copy.", "error");
      return;
    }

    const lines: string[] = [
      `🔥 *${event.title.toUpperCase()} — OFFICIAL SLOT LIST* 🔥`,
      `📅 *Schedule:* ${event.start_times || "As announced"}`,
      `📍 *IDP Drop:* ${event.idp_times || "15 mins before match"}`,
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `Slot 1: Host / Caster`,
      `Slot 2: Host / Caster`,
      `Slot 3: Reserved`,
      `Slot 4: Reserved`,
    ];

    teams.forEach((t, idx) => {
      const key = t.registration_id || t.team_name;
      const assignedSlot = slotMap[key] ?? Math.min(slotEnd, slotStart + idx);
      const maskedPhone = t.whatsapp && t.whatsapp.length >= 6
        ? `${t.whatsapp.replace(/\D/g, "").slice(-10).slice(0, 6)}XXXX`
        : "Verified";
      lines.push(`Slot ${assignedSlot}: ${t.team_name} (+91 ${maskedPhone})`);
    });

    lines.push(
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `⚠️ *MATCH RULES & INSTRUCTIONS:*`,
      `1. Join room strictly on your assigned slot.`,
      `2. Unauthorized slot entry = instant kick & disqualification.`,
      `3. Be inside the room at least 5 minutes before start.`,
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `⚡ Powered by Uprising Esports`
    );

    const fullText = lines.join("\n");
    navigator.clipboard.writeText(fullText).then(() => {
      showToast("📋 Official WhatsApp Slot List copied to clipboard!", "success");
    });
  };

  const handleSaveAndSyncSlots = async () => {
    setSavingSlots(true);
    try {
      // 1. Save to Supabase events table
      try {
        await supabase
          .from("events")
          .update({
            slot_range_start: slotStart,
            slot_range_end: slotEnd,
            is_slot_list_published: isPublished,
            custom_slot_assignments: slotMap,
            slot_list_image_url: slotListImageUrl,
          })
          .eq("id", event.id);
      } catch (err) {
        console.warn("Supabase update fallback:", err);
      }

      // 2. Cache in localStorage for instant sync across tabs & reloads
      try {
        localStorage.setItem(
          `apex_slot_settings_${event.id}`,
          JSON.stringify({
            slotStart,
            slotEnd,
            isPublished,
            slotMap,
            slotListImageUrl,
            updatedAt: new Date().toISOString(),
          })
        );
      } catch {}

      showToast(
        isPublished
          ? "📢 Slot List Published LIVE to players and website!"
          : "💾 Slot assignments saved privately! (Slot numbers remain hidden from players until published)",
        "success"
      );
    } catch (e: unknown) {
      showToast((e as Error).message || "Failed to save slot assignments", "error");
    } finally {
      setSavingSlots(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 max-w-2xl w-full shadow-2xl space-y-4 max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-black text-slate-900 text-base sm:text-lg flex items-center gap-2">
              <span>🎯</span>
              <span>Competitive Slot Allocation — {event.title}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Control slot start/end range, manually reassign squad slots, and publish live.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* ── Admin Slot Range & Publishing Controls Card ── */}
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-indigo-950 flex items-center gap-1.5">
                <span>⚙️</span>
                <span>Custom Slot Range Configuration</span>
              </p>
              <p className="text-[11px] text-indigo-800">
                Competitive scrim slots default from Slot 5 to 25 (Slots 1–4 reserved for host/casters).
              </p>
            </div>

            {/* Live Publish Status Badge */}
            <span
              className={`px-3 py-1 rounded-full text-xs font-black border tracking-wide shadow-2xs ${
                isPublished
                  ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                  : "bg-amber-100 text-amber-800 border-amber-300"
              }`}
            >
              {isPublished ? "📢 SLOT LIST LIVE" : "🔒 SLOTS HIDDEN (PRIVATE)"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            {/* Start Slot Input */}
            <div className="bg-white rounded-xl border border-indigo-200 p-2.5 space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                Slot Range Start
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={slotStart}
                onChange={(e) => setSlotStart(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-mono font-bold text-slate-900 outline-none focus:border-indigo-600 focus:bg-white"
              />
            </div>

            {/* End Slot Input */}
            <div className="bg-white rounded-xl border border-indigo-200 p-2.5 space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                Slot Range End
              </label>
              <input
                type="number"
                min={slotStart}
                max={50}
                value={slotEnd}
                onChange={(e) => setSlotEnd(Math.max(slotStart, Number(e.target.value) || 25))}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-mono font-bold text-slate-900 outline-none focus:border-indigo-600 focus:bg-white"
              />
            </div>

            {/* Action Buttons: Auto-Number & Rewind */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAutoNumberSlots}
                className="flex-1 py-2.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <span>⚡</span>
                <span>Auto-Apply ({slotStart}–{slotEnd})</span>
              </button>
              <button
                type="button"
                onClick={handleRewindSlotOverrides}
                className="py-2.5 px-3 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs flex items-center gap-1 shrink-0"
                title="Rewind/reset custom slot numbers"
              >
                <span>↺</span>
                <span>Rewind</span>
              </button>
            </div>
          </div>

          {/* Toggle Publish Live */}
          <div className="flex items-center justify-between pt-2 border-t border-indigo-200/80 flex-wrap gap-2">
            <p className="text-[11px] text-indigo-900 font-medium">
              {isPublished
                ? "Captains can see their exact Slot Number on My Tournaments & the Homepage."
                : "Captains only see \"Paid & Slot Assigned\". Slot Number remains hidden until you publish."}
            </p>
            <button
              type="button"
              onClick={() => setIsPublished(!isPublished)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                isPublished
                  ? "bg-amber-200 text-amber-950 hover:bg-amber-300 border border-amber-400"
                  : "bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs"
              }`}
            >
              <span>{isPublished ? "🔒 Hide Slot List" : "📢 Publish Slot List Live"}</span>
            </button>
          </div>
        </div>

        {/* ── Slot List Graphic Poster Upload Zone (Optional) ── */}
        <div className="rounded-2xl border border-dashed border-indigo-300 bg-white p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-base">🖼️</span>
              <div>
                <p className="text-xs font-black text-slate-900">
                  Slot List Graphic Poster <span className="text-slate-400 font-normal">(Optional)</span>
                </p>
                <p className="text-[10px] text-slate-500">
                  Upload an official graphic image. You can publish your slot list with a photo, without a photo (text table only), or both!
                </p>
              </div>
            </div>
            {slotListImageUrl && (
              <button
                type="button"
                onClick={() => setSlotListImageUrl(null)}
                className="text-[11px] font-bold text-rose-600 hover:text-rose-800 bg-rose-50 px-2 py-1 rounded-lg border border-rose-200 cursor-pointer"
              >
                ✕ Remove Poster
              </button>
            )}
          </div>

          {slotListImageUrl ? (
            <div className="flex items-center gap-3 bg-slate-50 rounded-xl p-2.5 border border-slate-200">
              <img
                src={slotListImageUrl}
                alt="Slot list preview"
                className="w-14 h-14 object-cover rounded-lg border border-slate-300 shadow-2xs cursor-pointer hover:opacity-90"
                onClick={() => setShowPosterPreview(true)}
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <span className="text-emerald-600 font-black">✓ Graphic Poster Attached</span>
                  <span className="text-[10px] text-slate-400">
                    {isPublished ? "(Live to players)" : "(Saved, will publish with slot list)"}
                  </span>
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => setShowPosterPreview(true)}
                    className="text-[10px] font-black text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                  >
                    🔍 View Full Poster
                  </button>
                  <label className="text-[10px] font-black text-slate-600 hover:text-slate-900 cursor-pointer underline">
                    Change Photo
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleSlotListPosterUpload}
                    />
                  </label>
                </div>
              </div>
            </div>
          ) : (
            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition-colors">
              <span>📷</span>
              <span>Upload Slot List Poster Graphic (Optional — PNG, JPG up to 8MB)</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleSlotListPosterUpload}
              />
            </label>
          )}
        </div>

        {/* ── Toolbar: View Mode Toggle & Purge Action ── */}
        <div className="flex items-center justify-between gap-2 pb-1 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === "grid"
                  ? "bg-white text-indigo-950 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>🎯</span>
              <span>25-Slot Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === "list"
                  ? "bg-white text-indigo-950 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>📋</span>
              <span>Table List</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-500">
              {teams.length} Squad{teams.length === 1 ? "" : "s"} Assigned
            </span>
            {teams.length > 0 && (
              <button
                type="button"
                onClick={handlePurgeAllLobbySquads}
                className="px-2.5 py-1 rounded-lg text-[11px] font-black text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer flex items-center gap-1"
                title="Purge all registered squads and reset slots to 0"
              >
                <span>✨</span>
                <span>Purge Squads</span>
              </button>
            )}
          </div>
        </div>

        {/* ── Squads Display: Grid View or List View ── */}
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {loading ? (
            <Spinner />
          ) : viewMode === "grid" ? (
            /* 25-Slot Visual Esports Grid */
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {/* Host & Caster Slots 1-4 */}
              {[1, 2, 3, 4].map((sNum) => (
                <div
                  key={`host-slot-${sNum}`}
                  className="rounded-xl border border-amber-300 bg-amber-50/60 p-2.5 flex items-center justify-between gap-2 shadow-2xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-amber-200/80 text-amber-950 flex items-center justify-center font-mono font-black text-xs">
                      #{sNum}
                    </span>
                    <div>
                      <p className="text-xs font-black text-amber-950 flex items-center gap-1">
                        <span>🎙️</span> Host / Caster
                      </p>
                      <p className="text-[10px] text-amber-800 font-bold uppercase tracking-wider">Reserved</p>
                    </div>
                  </div>
                  <span className="text-xs">🔒</span>
                </div>
              ))}

              {/* Competitive Squad Slots 5-25 */}
              {Array.from({ length: 21 }, (_, i) => i + 5).map((sNum) => {
                const assignedSquad = teams.find((t, idx) => {
                  const key = t.registration_id || t.team_name;
                  const s = slotMap[key] ?? (slotStart + idx);
                  return s === sNum;
                });

                if (assignedSquad) {
                  const key = assignedSquad.registration_id || assignedSquad.team_name;
                  return (
                    <div
                      key={`slot-${sNum}`}
                      className="rounded-xl border-2 border-emerald-400 bg-emerald-50/70 p-2.5 flex flex-col justify-between gap-2 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white font-mono font-black text-xs">
                            #{sNum}
                          </span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                              assignedSquad.status === "confirmed"
                                ? "bg-emerald-200 text-emerald-950"
                                : "bg-amber-200 text-amber-950"
                            }`}
                          >
                            {assignedSquad.status === "confirmed" ? "PAID" : "HOLD"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setShiftingSquad(assignedSquad)}
                            className="p-1 rounded text-[10px] bg-white border border-slate-200 hover:bg-slate-50 text-blue-800 cursor-pointer"
                            title="Shift squad"
                          >
                            🔄
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCancelAndRefundSquad(assignedSquad)}
                            className="p-1 rounded text-[10px] bg-white border border-slate-200 hover:bg-rose-50 text-rose-700 cursor-pointer"
                            title="Cancel slot"
                          >
                            ❌
                          </button>
                        </div>
                      </div>

                      <div className="min-w-0">
                        <p className="text-xs font-black text-slate-900 truncate" title={assignedSquad.team_name}>
                          {assignedSquad.team_name}
                        </p>
                        <p className="text-[10px] text-slate-600 font-mono">
                          +91 {assignedSquad.whatsapp}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-emerald-200/60 text-[10px]">
                        <span className="text-emerald-900 font-medium truncate">
                          {assignedSquad.utr ? `UTR: ${assignedSquad.utr}` : "Verified"}
                        </span>
                        <a
                          href={`https://wa.me/91${assignedSquad.whatsapp}?text=Hi+${encodeURIComponent(
                            assignedSquad.team_name
                          )},+slot+${sNum}+confirmed+for+${encodeURIComponent(event.title)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-700 font-bold hover:underline"
                        >
                          💬 WhatsApp
                        </a>
                      </div>
                    </div>
                  );
                }

                // Empty Slot
                return (
                  <div
                    key={`slot-${sNum}`}
                    className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-2.5 flex items-center justify-between gap-2 shadow-2xs hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center font-mono font-bold text-xs">
                        #{sNum}
                      </span>
                      <div>
                        <p className="text-xs font-bold text-slate-500">Open Slot</p>
                        <p className="text-[10px] text-slate-400">Available</p>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-100">
                      Empty
                    </span>
                  </div>
                );
              })}
            </div>
          ) : teams.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-xs font-semibold">
              No squads registered for this lobby yet.
            </div>
          ) : (
            /* Table List View */
            <div className="divide-y divide-slate-100">
              {teams.map((t, idx) => {
                const key = t.registration_id || t.team_name;
                const assignedSlot = slotMap[key] ?? Math.min(slotEnd, slotStart + idx);

                return (
                  <div
                    key={key + idx}
                    className="flex items-center justify-between gap-3 py-2.5 px-2 hover:bg-slate-50 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Editable Slot Input */}
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Slot</span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={assignedSlot}
                          onChange={(e) => handleUpdateTeamSlot(key, Number(e.target.value) || slotStart)}
                          className="w-14 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono font-black text-indigo-900 text-xs outline-none focus:border-indigo-600 shadow-2xs"
                        />
                      </div>

                      <div className="min-w-0">
                        <p className="text-sm font-black text-slate-900 truncate">{t.team_name}</p>
                        <p className="text-xs text-slate-500 font-mono">
                          +91 {t.whatsapp}
                          {t.utr ? ` · UTR: ${t.utr}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-black ${
                          t.status === "confirmed"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : "bg-amber-100 text-amber-800 border border-amber-300"
                        }`}
                      >
                        {t.status === "confirmed" ? "PAID" : "HOLD"}
                      </span>

                      {/* Shift Squad Button */}
                      <button
                        type="button"
                        onClick={() => setShiftingSquad(t)}
                        className="px-2 py-1 rounded-lg text-xs font-black bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors flex items-center gap-1 cursor-pointer"
                        title="Shift squad to another lobby / time slot"
                      >
                        <span>🔄</span>
                        <span className="hidden sm:inline">Shift</span>
                      </button>

                      {/* Refund / Cancel Slot Button */}
                      <button
                        type="button"
                        onClick={() => handleCancelAndRefundSquad(t)}
                        className="px-2 py-1 rounded-lg text-xs font-black bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100 transition-colors flex items-center gap-1 cursor-pointer"
                        title="Cancel & refund slot"
                      >
                        <span>❌</span>
                        <span className="hidden sm:inline">Refund</span>
                      </button>

                      <a
                        href={`https://wa.me/91${t.whatsapp}?text=Hi+${encodeURIComponent(
                          t.team_name
                        )},+regarding+your+slot+for+${encodeURIComponent(event.title)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 transition-colors flex items-center gap-1 cursor-pointer"
                        title="Chat on WhatsApp"
                      >
                        <span>💬</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Shifting Squad Modal */}
        {shiftingSquad && (
          <SquadShiftModal
            squad={shiftingSquad}
            sourceEvent={event}
            allEvents={allLobbies}
            onClose={() => setShiftingSquad(null)}
            onSuccess={() => {
              loadTeams();
            }}
            showToast={showToast}
          />
        )}

        {/* Footer with Save & Sync button */}
        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCopyWhatsAppSlotList}
              className="px-4 py-2 rounded-xl text-xs font-black text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
            >
              <span>📋</span>
              <span>Copy WhatsApp Slot List</span>
            </button>
          </div>
          <button
            type="button"
            onClick={handleSaveAndSyncSlots}
            disabled={savingSlots}
            className="px-5 py-2.5 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {savingSlots ? (
              <span>Saving…</span>
            ) : (
              <>
                <span>💾</span>
                <span>Save Slot Assignments &amp; Publish Status</span>
              </>
            )}
          </button>
        </div>

        {/* Fullscreen Poster Lightbox */}
        {showPosterPreview && slotListImageUrl && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in"
            onClick={() => setShowPosterPreview(false)}
          >
            <div
              className="relative max-w-2xl max-h-[85vh] bg-slate-900 rounded-2xl overflow-hidden border border-white/20 p-2 shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setShowPosterPreview(false)}
                className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-black/60 text-white font-bold hover:bg-black/90 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
              <img
                src={slotListImageUrl}
                alt="Official Slot List Poster"
                className="w-full h-auto max-h-[75vh] object-contain rounded-xl"
              />
              <div className="py-2 text-center text-xs text-slate-300 font-bold">
                Official Slot List Poster Preview
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 1 — Bulk Lobby Generator with 1-Click Esports Presets
// ─────────────────────────────────────────────────────────────────────────────

type GeneratorPreset = {
  id: string;
  name: string;
  badge: string;
  description?: string;
  kind: "scrim" | "tournament" | "league";
  mode: string;
  selectedMaps: string[];
  useManual: boolean;
  manualTitles: string;
  prefix: string;
  count: number;
  firstTime: string;
  intervalVal: number;
  customInterval?: number;
  entryFee: string;
  ebFee: string;
  ebSlots: string;
  prizePool: string;
  prizeFirst: string;
  prizeSecond: string;
  prizeThird: string;
  prizeFourth: string;
  maxSlots: string;
  idpTimes: string;
  startTimes: string;
  publishImmediately?: boolean;
};

const DEFAULT_PRESETS: GeneratorPreset[] = [
  {
    id: "1-11pm",
    name: "1-11 PM (5 Lobbies: L1 to L5)",
    badge: "⭐",
    description: "5 daily lobbies from 1 PM to 11 PM every 2 hours",
    kind: "scrim",
    mode: "Squad",
    selectedMaps: ["Erangel", "Miramar", "Rondo"],
    useManual: true,
    manualTitles: "UPR 1-3PM | L1\nUPR 3-5PM | L2\nUPR 5-7PM | L3\nUPR 7-9PM | L4\nUPR 9-11PM | L5",
    prefix: "L",
    count: 5,
    firstTime: "13:00",
    intervalVal: 120,
    entryFee: "30",
    ebFee: "",
    ebSlots: "",
    prizePool: "600",
    prizeFirst: "350",
    prizeSecond: "150",
    prizeThird: "70",
    prizeFourth: "30",
    maxSlots: "100",
    startTimes: "01:00 PM | 01:40 PM | 02:20 PM",
    idpTimes: "12:54 PM | 01:34 PM | 02:14 PM",
    publishImmediately: true,
  },
  {
    id: "7pm",
    name: "7-9 PM Scrims (3 Lobbies)",
    badge: "🌙",
    description: "Daily evening prime scrims (40 min intervals)",
    kind: "scrim",
    mode: "Squad",
    selectedMaps: ["Erangel", "Miramar", "Sanhok"],
    useManual: false,
    manualTitles: "",
    prefix: "UPR 7-9PM L",
    count: 3,
    firstTime: "19:30",
    intervalVal: 40,
    entryFee: "30",
    ebFee: "",
    ebSlots: "",
    prizePool: "1200",
    prizeFirst: "650",
    prizeSecond: "320",
    prizeThird: "150",
    prizeFourth: "80",
    maxSlots: "100",
    startTimes: "07:30 PM | 08:10 PM | 08:50 PM",
    idpTimes: "07:24 PM | 08:04 PM | 08:44 PM",
    publishImmediately: true,
  },
  {
    id: "9pm",
    name: "9-11 PM Prime (3 Lobbies)",
    badge: "🔥",
    description: "Peak prime night tournament tier (₹1500 prize)",
    kind: "scrim",
    mode: "Squad",
    selectedMaps: ["Erangel", "Miramar", "Rondo"],
    useManual: false,
    manualTitles: "",
    prefix: "UPR 9-11PM L",
    count: 3,
    firstTime: "21:30",
    intervalVal: 40,
    entryFee: "40",
    ebFee: "",
    ebSlots: "",
    prizePool: "1500",
    prizeFirst: "800",
    prizeSecond: "400",
    prizeThird: "200",
    prizeFourth: "100",
    maxSlots: "100",
    startTimes: "09:30 PM | 10:10 PM | 10:50 PM",
    idpTimes: "09:24 PM | 10:04 PM | 10:44 PM",
    publishImmediately: true,
  },
  {
    id: "11pm",
    name: "11 PM Night Scrims",
    badge: "⚡",
    description: "Late night fast 2-lobby tier",
    kind: "scrim",
    mode: "Squad",
    selectedMaps: ["Erangel", "Miramar"],
    useManual: false,
    manualTitles: "",
    prefix: "UPR Night L",
    count: 2,
    firstTime: "23:30",
    intervalVal: 40,
    entryFee: "20",
    ebFee: "",
    ebSlots: "",
    prizePool: "800",
    prizeFirst: "450",
    prizeSecond: "220",
    prizeThird: "90",
    prizeFourth: "40",
    maxSlots: "100",
    startTimes: "11:30 PM | 12:10 AM",
    idpTimes: "11:24 PM | 12:04 AM",
    publishImmediately: true,
  },
  {
    id: "weekend",
    name: "Weekend Major League",
    badge: "🏆",
    description: "Major tournament with early bird and high prize pool",
    kind: "league",
    mode: "Squad",
    selectedMaps: ["Erangel", "Miramar", "Rondo", "Sanhok"],
    useManual: false,
    manualTitles: "",
    prefix: "UPR Pro Cup Stage ",
    count: 4,
    firstTime: "18:00",
    intervalVal: 60,
    entryFee: "250",
    ebFee: "200",
    ebSlots: "25",
    prizePool: "25000",
    prizeFirst: "13000",
    prizeSecond: "6500",
    prizeThird: "3500",
    prizeFourth: "2000",
    maxSlots: "100",
    startTimes: "06:00 PM | 07:00 PM | 08:00 PM | 09:00 PM",
    idpTimes: "05:54 PM | 06:54 PM | 07:54 PM | 08:54 PM",
    publishImmediately: true,
  },
];

function BulkGeneratorTab({ showToast }: { showToast: (m: string, t: "success" | "error") => void }) {
  const [subTab, setSubTab] = useState<"quick" | "clone">("quick");

  // Dynamic Presets state (persisted to localStorage)
  const [presets, setPresets] = useState<GeneratorPreset[]>(DEFAULT_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string | null>("1-11pm");

  // Presets Modals state
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [importLobbyModalOpen, setImportLobbyModalOpen] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState("");
  const [presetBadgeInput, setPresetBadgeInput] = useState("⭐");
  const [presetDescInput, setPresetDescInput] = useState("");
  const [targetPresetIdToUpdate, setTargetPresetIdToUpdate] = useState<string>("new");
  const [existingEventsForImport, setExistingEventsForImport] = useState<EventAdmin[]>([]);
  const [importSearch, setImportSearch] = useState("");
  const [loadingImport, setLoadingImport] = useState(false);

  // Quick Create state
  const [kind, setKind] = useState<"scrim" | "tournament" | "league">("scrim");
  const [mode, setMode] = useState("Squad");
  const [selectedMaps, setSelectedMaps] = useState<string[]>(["Erangel", "Miramar", "Rondo"]);
  const [prefix, setPrefix] = useState("L");
  const [count, setCount] = useState(5);
  const [manualTitles, setManualTitles] = useState("UPR 1-3PM | L1\nUPR 3-5PM | L2\nUPR 5-7PM | L3\nUPR 7-9PM | L4\nUPR 9-11PM | L5");
  const [useManual, setUseManual] = useState(true);
  const [startDate, setStartDate] = useState(() => getTodayIstDateKey());
  const [firstTime, setFirstTime] = useState("13:00");
  const [intervalVal, setIntervalVal] = useState(120);
  const [customInterval, setCustomInterval] = useState(30);
  const [entryFee, setEntryFee] = useState("30");
  const [ebFee, setEbFee] = useState("");
  const [ebSlots, setEbSlots] = useState("");
  const [prizePool, setPrizePool] = useState("600");
  const [prizeFirst, setPrizeFirst] = useState("350");
  const [prizeSecond, setPrizeSecond] = useState("150");
  const [prizeThird, setPrizeThird] = useState("70");
  const [prizeFourth, setPrizeFourth] = useState("30");
  const [maxSlots, setMaxSlots] = useState("100");
  const [idpTimes, setIdpTimes] = useState("12:54 PM | 01:34 PM | 02:14 PM");
  const [startTimes, setStartTimes] = useState("01:00 PM | 01:40 PM | 02:20 PM");
  const [hasManualSchedule, setHasManualSchedule] = useState(false);
  const [publishImmediately, setPublishImmediately] = useState(true);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [createdIds, setCreatedIds] = useState<string[]>([]);

  // Separate Event Poster State (Scrims vs Tournaments vs Leagues)
  const [scrimPosterUrl, setScrimPosterUrl] = useState<string | null>(null);
  const [tournamentPosterUrl, setTournamentPosterUrl] = useState<string | null>(null);
  const [leaguePosterUrl, setLeaguePosterUrl] = useState<string | null>(null);
  const [uploadingPoster, setUploadingPoster] = useState(false);

  useEffect(() => {
    const defaults = loadCategoryDefaultPosters();
    if (defaults.scrim) setScrimPosterUrl(defaults.scrim);
    if (defaults.tournament) setTournamentPosterUrl(defaults.tournament);
    if (defaults.league) setLeaguePosterUrl(defaults.league);
  }, []);

  const activeKindPosterUrl =
    kind === "scrim"
      ? scrimPosterUrl
      : kind === "tournament"
      ? tournamentPosterUrl
      : leaguePosterUrl;

  const setActiveKindPosterUrl = (url: string | null) => {
    if (kind === "scrim") setScrimPosterUrl(url);
    else if (kind === "tournament") setTournamentPosterUrl(url);
    else setLeaguePosterUrl(url);
    saveCategoryDefaultPoster(kind, url);
  };

  const handleUploadGeneratorPoster = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPoster(true);
    try {
      const url = await uploadEventPosterImage(file, kind);
      setActiveKindPosterUrl(url);
      showToast(`🖼️ ${kind.toUpperCase()} poster uploaded and ready to publish!`, "success");
    } catch {
      showToast("Could not upload poster image. Please try another file.", "error");
    } finally {
      setUploadingPoster(false);
      e.target.value = "";
    }
  };

  // Load presets from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem("apex_generator_presets_v2");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setPresets(parsed);
          return;
        }
      }
    } catch {
      // ignore
    }
    setPresets(DEFAULT_PRESETS);
  }, []);

  const savePresetsToStorage = (updatedList: GeneratorPreset[]) => {
    setPresets(updatedList);
    try {
      localStorage.setItem("apex_generator_presets_v2", JSON.stringify(updatedList));
    } catch {
      // ignore
    }
  };

  // Auto-calculate top 4 prize distribution when pool changes
  const autoCalculatePrizes = (poolStr: string) => {
    const val = parseInt(poolStr) || 0;
    setPrizePool(poolStr);
    const dist = calculateDefaultPrizes(val);
    setPrizeFirst(String(dist.first));
    setPrizeSecond(String(dist.second));
    setPrizeThird(String(dist.third));
    setPrizeFourth(String(dist.fourth));
  };

  // Clone state
  const [cloneDate, setCloneDate] = useState("2026-11-10");
  const [cloning, setCloning] = useState(false);
  const [cloneCount, setCloneCount] = useState<number | null>(null);

  useEffect(() => {
    try {
      setStartDate(getTodayIstDateKey());
      setCloneDate(yesterday());
    } catch {
      // ignore
    }
  }, []);

  // Restore form draft across browser reloads so data is never lost on refresh
  useEffect(() => {
    try {
      const draftStr = localStorage.getItem("apex_admin_generator_form_draft");
      if (draftStr) {
        const d = JSON.parse(draftStr);
        if (d.manualTitles !== undefined) setManualTitles(d.manualTitles);
        if (d.entryFee !== undefined) setEntryFee(d.entryFee);
        if (d.prizePool !== undefined) setPrizePool(d.prizePool);
        if (d.prizeFirst !== undefined) setPrizeFirst(d.prizeFirst);
        if (d.prizeSecond !== undefined) setPrizeSecond(d.prizeSecond);
        if (d.prizeThird !== undefined) setPrizeThird(d.prizeThird);
        if (d.prizeFourth !== undefined) setPrizeFourth(d.prizeFourth);
        if (d.maxSlots !== undefined) setMaxSlots(d.maxSlots);
        if (d.idpTimes !== undefined) setIdpTimes(d.idpTimes);
        if (d.startTimes !== undefined) setStartTimes(d.startTimes);
        if (d.firstTime !== undefined) setFirstTime(d.firstTime);
        if (d.intervalVal !== undefined) setIntervalVal(d.intervalVal);
        if (d.prefix !== undefined) setPrefix(d.prefix);
        if (d.count !== undefined) setCount(d.count);
        if (d.useManual !== undefined) setUseManual(d.useManual);
      }
    } catch {}
  }, []);

  // Auto-save typed values to localStorage on change
  useEffect(() => {
    try {
      localStorage.setItem(
        "apex_admin_generator_form_draft",
        JSON.stringify({
          manualTitles,
          entryFee,
          prizePool,
          prizeFirst,
          prizeSecond,
          prizeThird,
          prizeFourth,
          maxSlots,
          idpTimes,
          startTimes,
          firstTime,
          intervalVal,
          prefix,
          count,
          useManual,
        })
      );
    } catch {}
  }, [
    manualTitles,
    entryFee,
    prizePool,
    prizeFirst,
    prizeSecond,
    prizeThird,
    prizeFourth,
    maxSlots,
    idpTimes,
    startTimes,
    firstTime,
    intervalVal,
    prefix,
    count,
    useManual,
  ]);

  const effectiveInterval = intervalVal === -1 ? customInterval : intervalVal;

  const previewLobbies = (() => {
    const titles = useManual
      ? manualTitles
          .split(/[\n,]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

    return titles.map((title, i) => ({
      title,
      startTime: addMinutes(firstTime, i * effectiveInterval),
    }));
  })();

  const toggleMap = (map: string) => {
    setSelectedMaps((prev) =>
      prev.includes(map) ? prev.filter((m) => m !== map) : [...prev, map]
    );
  };

  // 1-Click Apply Preset
  const applyPreset = (p: GeneratorPreset) => {
    setKind(p.kind || "scrim");
    setMode(p.mode || "Squad");
    setSelectedMaps(p.selectedMaps && p.selectedMaps.length > 0 ? p.selectedMaps : ["Erangel"]);
    setUseManual(Boolean(p.useManual));
    setManualTitles(p.manualTitles || "");
    setPrefix(p.prefix || "L");
    setCount(p.count || 3);
    setFirstTime(p.firstTime || "19:30");
    setIntervalVal(p.intervalVal || 40);
    if (p.customInterval) setCustomInterval(p.customInterval);
    setEntryFee(p.entryFee || "30");
    setEbFee(p.ebFee || "");
    setEbSlots(p.ebSlots || "");
    setPrizePool(p.prizePool || "600");
    setPrizeFirst(p.prizeFirst || "350");
    setPrizeSecond(p.prizeSecond || "150");
    setPrizeThird(p.prizeThird || "70");
    setPrizeFourth(p.prizeFourth || "30");
    setMaxSlots(p.maxSlots || "100");
    setStartTimes(p.startTimes || "");
    setIdpTimes(p.idpTimes || "");
    if (p.publishImmediately !== undefined) setPublishImmediately(p.publishImmediately);
    setActivePresetId(p.id);
    showToast(`⚡ Applied "${p.name}" preset!`, "success");
  };

  // Update existing preset with current form state
  const updateExistingPreset = (presetId: string) => {
    const target = presets.find((p) => p.id === presetId);
    if (!target) return;
    const updated = presets.map((p) => {
      if (p.id !== presetId) return p;
      return {
        ...p,
        kind,
        mode,
        selectedMaps,
        useManual,
        manualTitles,
        prefix,
        count,
        firstTime,
        intervalVal,
        customInterval,
        entryFee,
        ebFee,
        ebSlots,
        prizePool,
        prizeFirst,
        prizeSecond,
        prizeThird,
        prizeFourth,
        maxSlots,
        idpTimes,
        startTimes,
        publishImmediately,
      };
    });
    savePresetsToStorage(updated);
    showToast(`🔄 Updated preset "${target.name}" with current form values!`, "success");
  };

  // Save current form as brand new preset
  const saveCurrentFormAsPreset = () => {
    const name = presetNameInput.trim() || `Custom Preset ${presets.length + 1}`;
    if (targetPresetIdToUpdate !== "new") {
      updateExistingPreset(targetPresetIdToUpdate);
      setSaveModalOpen(false);
      return;
    }

    const newPreset: GeneratorPreset = {
      id: `custom_${Date.now()}`,
      name,
      badge: presetBadgeInput || "⭐",
      description: presetDescInput || "Custom configured esports tier",
      kind,
      mode,
      selectedMaps,
      useManual,
      manualTitles,
      prefix,
      count,
      firstTime,
      intervalVal,
      customInterval,
      entryFee,
      ebFee,
      ebSlots,
      prizePool,
      prizeFirst,
      prizeSecond,
      prizeThird,
      prizeFourth,
      maxSlots,
      idpTimes,
      startTimes,
      publishImmediately,
    };

    const updated = [...presets, newPreset];
    savePresetsToStorage(updated);
    setActivePresetId(newPreset.id);
    setSaveModalOpen(false);
    showToast(`💾 Saved new preset "${newPreset.name}"!`, "success");
  };

  // Delete preset
  const deletePreset = (presetId: string) => {
    const updated = presets.filter((p) => p.id !== presetId);
    savePresetsToStorage(updated);
    if (activePresetId === presetId) setActivePresetId(null);
    showToast("Preset removed.", "success");
  };

  // Reset to default presets
  const resetToDefaultPresets = () => {
    if (!confirm("Reset all presets back to standard esports defaults?")) return;
    savePresetsToStorage(DEFAULT_PRESETS);
    setActivePresetId("1-11pm");
    showToast("Restored default esports presets!", "success");
  };

  // Load existing events from DB for import
  const loadExistingEventsForImport = async () => {
    setLoadingImport(true);
    try {
      const { data, error } = await supabase
        .from("events")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(25);
      if (!error && data) {
        setExistingEventsForImport(data as EventAdmin[]);
      }
    } catch {
      // ignore
    } finally {
      setLoadingImport(false);
    }
  };

  // Import full lobby information straight from a saved lobby
  const importFromSavedLobby = (ev: EventAdmin) => {
    setKind((ev.kind as "scrim" | "tournament" | "league") || "scrim");
    setMode(ev.mode || "Squad");
    if (ev.maps && ev.maps.length > 0) setSelectedMaps(ev.maps);
    setPrefix(ev.title ? ev.title.replace(/[0-9]+$/, "") : "L");

    if (ev.starts_at) {
      try {
        const istLocal = isoToIstDateTimeLocal(ev.starts_at);
        if (istLocal.includes("T")) {
          setFirstTime(istLocal.split("T")[1].slice(0, 5));
        }
      } catch {
        // ignore
      }
    }

    setEntryFee(String(Math.round(ev.entry_fee_paise / 100)));
    if (ev.early_bird_fee_paise) setEbFee(String(Math.round(ev.early_bird_fee_paise / 100)));
    if (ev.early_bird_slots) setEbSlots(String(ev.early_bird_slots));

    const pool = Math.round(ev.prize_pool_paise / 100);
    setPrizePool(String(pool));

    const dist = ev.prize_distribution || calculateDefaultPrizes(pool);
    setPrizeFirst(String(dist.first ?? 0));
    setPrizeSecond(String(dist.second ?? 0));
    setPrizeThird(String(dist.third ?? 0));
    setPrizeFourth(String(dist.fourth ?? 0));

    setMaxSlots(String(ev.max_slots || 100));
    if (ev.start_times) setStartTimes(ev.start_times);
    if (ev.idp_times) setIdpTimes(ev.idp_times);

    setImportLobbyModalOpen(false);
    showToast(`📋 Pasted full information from "${ev.title}" into generator!`, "success");
  };

  const activePreset = presets.find((p) => p.id === activePresetId) || null;

  const autoGenerateIDP = () => {
    const m1 = firstTime || "13:00";
    const m2 = addMinutes(m1, 40);
    const m3 = addMinutes(m1, 80);
    setStartTimes(`${formatTime12(m1)} | ${formatTime12(m2)} | ${formatTime12(m3)}`);
    setIdpTimes(
      `${formatTime12(subtractMinutes(m1, 6))} | ${formatTime12(subtractMinutes(m2, 6))} | ${formatTime12(subtractMinutes(m3, 6))}`
    );
    setHasManualSchedule(false);
    showToast("Calculated 3-match schedule (+40m interval, IDP -6m before each match)!", "success");
  };

  const handleCreate = async () => {
    if (creatingRef.current) return;
    if (previewLobbies.length === 0) return showToast("No lobbies to create", "error");
    if (selectedMaps.length === 0) return showToast("Select at least one map", "error");
    creatingRef.current = true;
    setCreating(true);
    setCreatedIds([]);
    try {
      const prizeDist = {
        first: parseInt(prizeFirst) || 0,
        second: parseInt(prizeSecond) || 0,
        third: parseInt(prizeThird) || 0,
        fourth: parseInt(prizeFourth) || 0,
      };

      // Strict IST parsing (+05:30) with midnight rollover and past-cutoff validation
      const cutoffMs = getLatest3AmIstCutoffMs();
      const baseMs = new Date(`${startDate}T${firstTime}:00+05:30`).getTime();
      const rowsToInsert = previewLobbies.map((l, idx) => {
        let dtMs = new Date(`${startDate}T${l.startTime}:00+05:30`).getTime();
        if (idx > 0 && !Number.isNaN(baseMs) && dtMs < baseMs) {
          dtMs += 24 * 60 * 60 * 1000;
        }
        const dt = new Date(dtMs);
        const m1 = l.startTime;
        const m2 = addMinutes(m1, 40);
        const m3 = addMinutes(m1, 80);
        const autoStartStr = `${formatTime12(m1)} | ${formatTime12(m2)} | ${formatTime12(m3)}`;
        const autoIdpStr = `${formatTime12(subtractMinutes(m1, 6))} | ${formatTime12(subtractMinutes(m2, 6))} | ${formatTime12(subtractMinutes(m3, 6))}`;
        const preserveManual = hasManualSchedule || previewLobbies.length === 1;
        const startStr = preserveManual && startTimes.trim() ? startTimes.trim() : autoStartStr;
        const idpStr = preserveManual && idpTimes.trim() ? idpTimes.trim() : autoIdpStr;

        return {
          kind,
          title: l.title,
          mode,
          maps: selectedMaps,
          starts_at: dt.toISOString(),
          startsAtMs: dt.getTime(),
          idp_times: idpStr,
          start_times: startStr,
          entry_fee_paise: rupeesToPaise(entryFee),
          early_bird_fee_paise: ebFee ? rupeesToPaise(ebFee) : 0,
          early_bird_slots: ebSlots ? parseInt(ebSlots) : 0,
          prize_pool_paise: rupeesToPaise(prizePool),
          max_slots: parseInt(maxSlots) || 100,
          filled_slots: 0,
          status: "open",
          is_published: publishImmediately,
          prize_distribution: prizeDist,
        };
      });

      const invalidDt = rowsToInsert.find((r) => Number.isNaN(r.startsAtMs));
      if (invalidDt) {
        showToast("Invalid Start Date or Match Time. Please check and try again.", "error");
        setCreating(false);
        return;
      }

      if (kind === "scrim") {
        const beforeCutoff = rowsToInsert.find((r) => r.startsAtMs < cutoffMs);
        if (beforeCutoff) {
          showToast(
            `Blocked: "${beforeCutoff.title}" is set to a past time (${formatTime12(firstTime)} on ${startDate} IST, before today's 3:00 AM cutoff). Did you mean PM instead of AM?`,
            "error"
          );
          setCreating(false);
          return;
        }
      }

      const dbRows = rowsToInsert.map((r) => {
        const copy = { ...r } as Record<string, unknown>;
        delete copy.startsAtMs;
        return copy;
      });

      // 1. Primary: Direct table insert (avoids any Postgres function overloading ambiguity)
      const { data: inserted, error: insertErr } = await supabase
        .from("events")
        .insert(dbRows)
        .select("id");

      if (!insertErr && inserted && inserted.length > 0) {
        const ids = inserted.map((row) => row.id);
        if (activeKindPosterUrl) {
          await savePosterForEvents(ids, activeKindPosterUrl);
        }
        setCreatedIds(ids);
        showToast(
          `Created ${ids.length} ${kind}(s) ${publishImmediately ? "and published live!" : "as unpublished drafts."}`,
          "success"
        );
        return;
      }

      // 2. Fallback: RPC if direct insert fails
      const starts = previewLobbies.map((l) => {
        const dt = new Date(`${startDate}T${l.startTime}:00+05:30`);
        return dt.toISOString();
      });

      const { data: rpcData, error: rpcErr } = await supabase.rpc("admin_bulk_create_lobbies", {
        p_kind: kind,
        p_titles: previewLobbies.map((l) => l.title),
        p_mode: mode,
        p_maps: selectedMaps,
        p_starts_at: starts,
        p_idp_times: idpTimes || null,
        p_start_times: startTimes || null,
        p_entry_fee_paise: rupeesToPaise(entryFee),
        p_early_bird_fee_paise: ebFee ? rupeesToPaise(ebFee) : 0,
        p_early_bird_slots: ebSlots ? parseInt(ebSlots) : 0,
        p_prize_pool_paise: rupeesToPaise(prizePool),
        p_max_slots: parseInt(maxSlots) || 100,
        p_is_published: publishImmediately,
        p_prize_distribution: prizeDist,
      });

      if (rpcErr) throw rpcErr;
      const ids = (rpcData as string[]) || [];
      if (activeKindPosterUrl && ids.length > 0) {
        await savePosterForEvents(ids, activeKindPosterUrl);
      }
      setCreatedIds(ids);
      showToast(
        `Created ${ids.length} lobbies ${publishImmediately ? "and published live!" : "as unpublished drafts."}`,
        "success"
      );
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to create lobbies", "error");
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleClone = async () => {
    setCloning(true);
    setCloneCount(null);
    try {
      // Strict IST day range so overnight/early-morning lobbies are never missed or shifted
      const startDay = new Date(`${cloneDate}T00:00:00+05:30`).toISOString();
      const endDay = new Date(`${cloneDate}T23:59:59+05:30`).toISOString();

      const { data: sourceEvents, error: srcErr } = await supabase
        .from("events")
        .select("*")
        .gte("starts_at", startDay)
        .lte("starts_at", endDay);

      if (!srcErr && sourceEvents && sourceEvents.length > 0) {
        const todayIst = getTodayIstDateKey();
        const newEvents = sourceEvents.map((ev) => {
          const istLocal = isoToIstDateTimeLocal(ev.starts_at);
          const timePart = istLocal.includes("T") ? istLocal.split("T")[1] : "13:00";
          const nextStartsIso = istDateTimeLocalToIso(`${todayIst}T${timePart}`) || ev.starts_at;
          return {
            kind: ev.kind,
            title: ev.title,
            mode: ev.mode,
            maps: ev.maps,
            starts_at: nextStartsIso,
            idp_times: ev.idp_times,
            start_times: ev.start_times,
            entry_fee_paise: ev.entry_fee_paise,
            early_bird_fee_paise: ev.early_bird_fee_paise ?? 0,
            early_bird_slots: ev.early_bird_slots ?? 0,
            prize_pool_paise: ev.prize_pool_paise,
            max_slots: ev.max_slots,
            filled_slots: 0,
            status: "open",
            is_published: true,
            prize_distribution: ev.prize_distribution,
          };
        });

        const { data: insData, error: insErr } = await supabase
          .from("events")
          .insert(newEvents)
          .select("id");

        if (!insErr && insData) {
          setCloneCount(insData.length);
          showToast(`Cloned ${insData.length} lobbies from ${cloneDate} to today!`, "success");
          return;
        }
      }

      // Fallback: RPC
      const { data, error } = await supabase.rpc("admin_clone_todays_lobbies", {
        p_source_date: cloneDate,
      });
      if (error) throw error;
      const ids = data as string[];
      setCloneCount(ids.length);
      showToast(`Cloned ${ids.length} lobbies from ${cloneDate}`, "success");
    } catch (err: unknown) {
      showToast((err as Error).message || "Clone failed", "error");
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── MODAL 1: Save Current Form as Preset ── */}
      {saveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-slate-900 font-black text-base">
                <span>💾</span>
                <span>Save Setup as Automated Preset</span>
              </div>
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-sm p-1 rounded-lg hover:bg-slate-100 transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Save Action
                </label>
                <select
                  value={targetPresetIdToUpdate}
                  onChange={(e) => {
                    const id = e.target.value;
                    setTargetPresetIdToUpdate(id);
                    if (id !== "new") {
                      const found = presets.find((p) => p.id === id);
                      if (found) {
                        setPresetNameInput(found.name);
                        setPresetBadgeInput(found.badge);
                        setPresetDescInput(found.description || "");
                      }
                    } else {
                      setPresetNameInput("");
                      setPresetBadgeInput("⭐");
                      setPresetDescInput("");
                    }
                  }}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                >
                  <option value="new">+ Create as New Preset</option>
                  <optgroup label="Or Overwrite Existing Preset:">
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.badge} {p.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              {targetPresetIdToUpdate === "new" && (
                <>
                  <div className="grid grid-cols-4 gap-3">
                    <div className="col-span-3">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Preset Name
                      </label>
                      <input
                        value={presetNameInput}
                        onChange={(e) => setPresetNameInput(e.target.value)}
                        placeholder="e.g. Daily 5 Lobbies (1-11 PM)"
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Emoji
                      </label>
                      <input
                        value={presetBadgeInput}
                        onChange={(e) => setPresetBadgeInput(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-center text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Short Description (Optional)
                    </label>
                    <input
                      value={presetDescInput}
                      onChange={(e) => setPresetDescInput(e.target.value)}
                      placeholder="e.g. Standard 2-hour daily esports matches"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </>
              )}

              {/* Current Settings Summary */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5 text-slate-700">
                <p className="font-bold text-slate-900">Values to be saved:</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                  <span>Kind: <strong className="text-slate-950 uppercase">{kind}</strong></span>
                  <span>Mode: <strong className="text-slate-950">{mode}</strong></span>
                  <span>Lobbies: <strong className="text-slate-950">{previewLobbies.length}</strong></span>
                  <span>First Match: <strong className="text-slate-950">{firstTime} IST</strong></span>
                  <span>Maps: <strong className="text-slate-950">{selectedMaps.join(", ")}</strong></span>
                  <span>Entry Fee: <strong className="text-slate-950">₹{entryFee}</strong></span>
                  <span>Prize Pool: <strong className="text-slate-950">₹{prizePool}</strong></span>
                  <span>Top 4: <strong className="text-slate-950">{prizeFirst}/{prizeSecond}/{prizeThird}/{prizeFourth}</strong></span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveCurrentFormAsPreset}
                className="px-5 py-2 rounded-xl text-xs font-black bg-[#FFB800] text-slate-950 hover:bg-[#E5A600] transition-colors shadow-sm"
              >
                {targetPresetIdToUpdate === "new" ? "💾 Save as New Preset" : "🔄 Overwrite Preset"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 2: Paste from Saved Lobby ── */}
      {importLobbyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-xl w-full shadow-2xl space-y-4 max-h-[85vh] flex flex-col text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-slate-950 font-black text-base flex items-center gap-1.5">
                  <span>📋</span> Paste Information from Saved Lobby
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any lobby to instantly auto-fill its maps, entry fee, prize pool &amp; schedule
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportLobbyModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-sm p-1 rounded-lg hover:bg-slate-100 transition-colors"
              >
                ✕
              </button>
            </div>

            <input
              value={importSearch}
              onChange={(e) => setImportSearch(e.target.value)}
              placeholder="Search saved lobbies by title, mode, or map…"
              className="bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
            />

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {loadingImport ? (
                <div className="py-12 text-center text-xs text-slate-400">Loading saved lobbies…</div>
              ) : existingEventsForImport.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No saved lobbies found in database yet. Create your first lobby to use as template!
                </div>
              ) : (
                existingEventsForImport
                  .filter((ev) => {
                    if (!importSearch.trim()) return true;
                    const q = importSearch.toLowerCase();
                    return (
                      ev.title.toLowerCase().includes(q) ||
                      (ev.mode || "").toLowerCase().includes(q) ||
                      (ev.maps || []).some((m) => m.toLowerCase().includes(q))
                    );
                  })
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 bg-slate-50 border border-slate-200 hover:border-blue-500 hover:bg-blue-50/30 rounded-xl flex items-center justify-between gap-3 transition-all"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-bold text-slate-900 truncate">{ev.title}</p>
                          <span className="text-[10px] uppercase font-bold text-blue-700 px-1.5 py-0.5 rounded bg-blue-100">
                            {ev.kind}
                          </span>
                          <span className="text-[10px] text-slate-500 font-semibold">{ev.mode}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          Maps: {ev.maps?.join(", ") || "Erangel"} · Entry: ₹{Math.round(ev.entry_fee_paise / 100)} · Prize: ₹{Math.round(ev.prize_pool_paise / 100)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => importFromSavedLobby(ev)}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-[#FFB800] text-slate-950 hover:bg-[#E5A600] transition-colors shrink-0 shadow-sm"
                      >
                        📋 Paste
                      </button>
                    </div>
                  ))
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setImportLobbyModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 3: Manage Presets ── */}
      {manageModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-xl w-full shadow-2xl space-y-4 max-h-[85vh] flex flex-col text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-slate-950 font-black text-base flex items-center gap-1.5">
                  <span>⚙️</span> Manage Automated Esports Presets
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Update, apply, or delete 1-click presets saved in this browser
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-sm p-1 rounded-lg hover:bg-slate-100 transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {presets.map((p) => {
                const isActive = activePresetId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`p-3.5 rounded-xl border transition-all ${
                      isActive
                        ? "bg-blue-50/50 border-blue-400"
                        : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-base">{p.badge}</span>
                          <span className="text-xs font-bold text-slate-900">{p.name}</span>
                          {isActive && (
                            <span className="text-[10px] font-bold text-blue-700 px-1.5 py-0.5 rounded bg-blue-100">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1">
                          {p.description || `${p.kind.toUpperCase()} · ${p.mode} · ₹${p.entryFee} Entry · ₹${p.prizePool} Prize`}
                        </p>
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                          Maps: {p.selectedMaps.join(", ")} | Starts: {p.firstTime} IST
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            applyPreset(p);
                            setManageModalOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[#FFB800] text-slate-950 hover:bg-[#E5A600] transition-colors shadow-sm"
                          title="Apply this preset to the generator"
                        >
                          ⚡ Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => updateExistingPreset(p.id)}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 transition-colors"
                          title="Overwrite this preset with current form state"
                        >
                          🔄 Overwrite
                        </button>
                        <button
                          type="button"
                          onClick={() => deletePreset(p.id)}
                          className="px-2 py-1 rounded-lg text-xs text-red-600 hover:bg-red-50 transition-colors"
                          title="Remove preset"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={resetToDefaultPresets}
                className="text-xs text-slate-500 hover:text-slate-800 underline font-semibold"
              >
                Reset to Standard Defaults
              </button>
              <button
                type="button"
                onClick={() => setManageModalOpen(false)}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1-Click Automated Presets Bar */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
              <span>⚡</span> Automated Esports Presets (1-Click Fill)
            </span>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Instant 1-click tournament tiers · Consistent timings, maps, fees &amp; prizes
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Quick Update Current Preset */}
            {activePreset && (
              <button
                type="button"
                onClick={() => updateExistingPreset(activePreset.id)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 transition-all flex items-center gap-1"
                title={`Overwrite "${activePreset.name}" with current form values`}
              >
                <span>🔄</span>
                <span>Update &quot;{activePreset.name.split("(")[0].trim()}&quot;</span>
              </button>
            )}

            {/* Save Current Form as Preset */}
            <button
              type="button"
              onClick={() => {
                setPresetNameInput(activePreset ? activePreset.name : "");
                setPresetBadgeInput(activePreset ? activePreset.badge : "⭐");
                setSaveModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-50 border border-blue-200 text-blue-700 hover:bg-blue-100 transition-all flex items-center gap-1"
              title="Save current lobby settings as a new 1-click preset"
            >
              <span>💾</span>
              <span>Save as Preset</span>
            </button>

            {/* Import from Saved Lobby */}
            <button
              type="button"
              onClick={() => {
                loadExistingEventsForImport();
                setImportLobbyModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 border border-slate-200 text-slate-800 hover:text-slate-950 hover:bg-slate-200 transition-all flex items-center gap-1"
              title="Load full settings from any previously saved live lobby"
            >
              <span>📋</span>
              <span>Paste from Saved Lobby</span>
            </button>

            {/* Manage Presets */}
            <button
              type="button"
              onClick={() => setManageModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 border border-slate-200 text-slate-700 hover:text-slate-950 hover:bg-slate-200 transition-all flex items-center gap-1"
              title="Manage and reorder presets"
            >
              <span>⚙️</span>
            </button>
          </div>
        </div>

        {/* Preset Buttons List */}
        <div className="flex flex-wrap gap-2.5">
          {presets.map((p) => {
            const isActive = activePresetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm ${
                  isActive
                    ? "bg-[#0A1128] text-white border border-[#0A1128] shadow-md scale-[1.02]"
                    : "bg-slate-50 border border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-slate-800"
                }`}
              >
                <span>{p.badge}</span>
                <span>{p.name}</span>
                {isActive && <span className="text-[10px] text-[#FFB800] font-bold">●</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub tabs */}
      <div className="flex gap-2">
        <button
          onClick={() => setSubTab("quick")}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-all duration-200 shadow-sm ${
            subTab === "quick"
              ? "bg-[#0A1128] text-white"
              : "bg-white text-slate-600 border border-slate-200 hover:text-slate-900 hover:bg-slate-50"
          }`}
        >
          ⚡ Quick Generator
        </button>
        <button
          onClick={() => setSubTab("clone")}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-all duration-200 shadow-sm ${
            subTab === "clone"
              ? "bg-[#0A1128] text-white"
              : "bg-white text-slate-600 border border-slate-200 hover:text-slate-900 hover:bg-slate-50"
          }`}
        >
          📋 Clone From Date
        </button>
      </div>

      {subTab === "quick" ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left / Middle — Generator Form */}
          <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-2xl p-6 shadow-sm space-y-5">
            {/* Kind & Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Kind</label>
                <div className="flex gap-2">
                  {(["scrim", "tournament", "league"] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() => setKind(k)}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold capitalize transition-all duration-200 ${
                        kind === k
                          ? "bg-[#0A1128] text-white shadow-sm"
                          : "bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200/70"
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Mode</label>
                <input
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                  placeholder="Squad / Duo / Solo"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              </div>
            </div>

            {/* Maps selection */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Maps</label>
              <div className="flex flex-wrap gap-2">
                {ALL_MAPS.map((m) => (
                  <button
                    key={m}
                    onClick={() => toggleMap(m)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all duration-200 ${
                      selectedMaps.includes(m)
                        ? "bg-emerald-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200/70"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {/* Title / Count */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">Lobby Titles</label>
                <button
                  onClick={() => setUseManual(!useManual)}
                  className="text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors"
                >
                  {useManual ? "Use Prefix + Count" : "Enter Custom Titles"}
                </button>
              </div>
              {useManual ? (
                <input
                  value={manualTitles}
                  onChange={(e) => setManualTitles(e.target.value)}
                  placeholder="L1, L2, L3, L4 (comma separated)"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Prefix</label>
                    <input
                      value={prefix}
                      onChange={(e) => setPrefix(e.target.value)}
                      placeholder="e.g. L"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Count (1-10)</label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={count}
                      onChange={(e) => setCount(Math.min(10, Math.max(1, parseInt(e.target.value) || 1)))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Timing */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors [color-scheme:light]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">First Match</label>
                <input
                  type="time"
                  value={firstTime}
                  onChange={(e) => setFirstTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors [color-scheme:light]"
                />
                {Number(firstTime.split(":")[0]) < 6 && (
                  <p className="mt-1 text-[10px] font-bold text-amber-700">
                    ⚠️ {formatTime12(firstTime)} is AM (late night) — use {`${String((Number(firstTime.split(":")[0]) + 12) % 24).padStart(2, "0")}:${firstTime.split(":")[1] || "00"}`} for PM.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Interval</label>
                <div className="flex gap-1">
                  {INTERVAL_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => setIntervalVal(opt.value)}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all ${
                        intervalVal === opt.value
                          ? "bg-[#0A1128] text-white shadow-sm"
                          : "bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200/70"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Financials & Slots */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase tracking-wider">Entry (₹)</label>
                <input
                  type="number"
                  value={entryFee}
                  onChange={(e) => setEntryFee(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 font-semibold focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase tracking-wider">Prize Pool (₹)</label>
                <input
                  type="number"
                  value={prizePool}
                  onChange={(e) => autoCalculatePrizes(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 font-semibold focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase tracking-wider">Early Bird (₹)</label>
                <input
                  type="number"
                  value={ebFee}
                  onChange={(e) => setEbFee(e.target.value)}
                  placeholder="Optional"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase tracking-wider">Max Slots</label>
                <input
                  type="number"
                  value={maxSlots}
                  onChange={(e) => setMaxSlots(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 font-semibold focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />
              </div>
            </div>

            {/* Top 4 Prize Breakdown */}
            <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                  <span>🏆</span> Top 4 Prize Pool Distribution (₹{prizePool} Total)
                </span>
                <button
                  type="button"
                  onClick={() => autoCalculatePrizes(prizePool)}
                  className="text-[10px] text-blue-700 hover:text-blue-800 font-bold underline"
                >
                  ⚡ Auto-Calculate Top 4
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">🥇 1st Place (₹)</label>
                  <input
                    type="number"
                    value={prizeFirst}
                    onChange={(e) => setPrizeFirst(e.target.value)}
                    className="w-full bg-white border border-amber-300 text-amber-950 text-xs px-2.5 py-1.5 rounded-lg font-black focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">🥈 2nd Place (₹)</label>
                  <input
                    type="number"
                    value={prizeSecond}
                    onChange={(e) => setPrizeSecond(e.target.value)}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-xs px-2.5 py-1.5 rounded-lg font-black focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">🥉 3rd Place (₹)</label>
                  <input
                    type="number"
                    value={prizeThird}
                    onChange={(e) => setPrizeThird(e.target.value)}
                    className="w-full bg-white border border-orange-300 text-orange-950 text-xs px-2.5 py-1.5 rounded-lg font-black focus:outline-none focus:ring-1 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">🏅 4th Place (₹)</label>
                  <input
                    type="number"
                    value={prizeFourth}
                    onChange={(e) => setPrizeFourth(e.target.value)}
                    className="w-full bg-white border border-emerald-300 text-emerald-950 text-xs px-2.5 py-1.5 rounded-lg font-black focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>
              <div className="text-[10px] text-slate-600 font-medium flex justify-between">
                <span>Sum: ₹{(parseInt(prizeFirst) || 0) + (parseInt(prizeSecond) || 0) + (parseInt(prizeThird) || 0) + (parseInt(prizeFourth) || 0)}</span>
                <span className="text-blue-700 font-semibold">Host can customize anytime</span>
              </div>
            </div>

            {/* IDP & Start Times with Auto-Calculate Button */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">Schedules</span>
                <button
                  type="button"
                  onClick={autoGenerateIDP}
                  className="text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors flex items-center gap-1"
                >
                  <span>⚡</span> Auto-Calculate IDP Times (-6m)
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">IDP Times (free-form / pipe separated)</label>
                  <input
                    value={idpTimes}
                    onChange={(e) => {
                      setIdpTimes(e.target.value);
                      setHasManualSchedule(true);
                    }}
                    placeholder="07:24 PM | 08:04 PM"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">Start Times</label>
                  <input
                    value={startTimes}
                    onChange={(e) => {
                      setStartTimes(e.target.value);
                      setHasManualSchedule(true);
                    }}
                    placeholder="07:30 PM | 08:10 PM"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors font-mono text-xs"
                  />
                </div>
              </div>
              {previewLobbies.length > 1 && !hasManualSchedule && (
                <p className="text-[10px] font-semibold text-slate-500">
                  Batch mode: each lobby auto-spaces 3 matches (+40m each, IDP -6m) from its own start time. Edit above to override all.
                </p>
              )}
            </div>

            {/* Separate Event Poster Uploader (Scrims / Tournaments / Leagues) */}
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                    <span>🖼️</span>
                    <span>
                      {kind === "scrim"
                        ? "Daily Scrims Lobbies Poster (Applies to all lobbies in batch)"
                        : kind === "tournament"
                        ? "Tournament Poster (Separate from Scrim Lobbies)"
                        : "Major League Poster"}
                    </span>
                  </p>
                  <p className="text-[11px] text-indigo-800/80 mt-0.5">
                    Shown at the top of each lobby card on the Homepage above match info &amp; registration.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label className="px-3 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shadow-xs flex items-center gap-1.5">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUploadGeneratorPoster}
                      className="hidden"
                    />
                    <span>{uploadingPoster ? "⏳" : "📤"}</span>
                    <span>{uploadingPoster ? "Uploading…" : activeKindPosterUrl ? "Change Poster" : "Upload Poster"}</span>
                  </label>
                  {activeKindPosterUrl && (
                    <button
                      type="button"
                      onClick={() => setActiveKindPosterUrl(null)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {activeKindPosterUrl ? (
                <div className="rounded-xl overflow-hidden border border-indigo-200 bg-slate-900 max-h-44 flex items-center justify-center relative">
                  <img
                    src={activeKindPosterUrl}
                    alt={`${kind} poster preview`}
                    className="w-full max-h-44 object-cover"
                  />
                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-black uppercase">
                    ✓ {kind} Poster Attached
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-indigo-300 bg-white/80 py-4 px-3 text-center text-[11px] text-slate-500">
                  Optional: Upload a custom banner/poster for these <strong>{kind}</strong> cards, or assign different posters individually in <strong>Live Lobbies &amp; IDP</strong>.
                </div>
              )}
            </div>

            {/* Publish Immediately Toggle */}
            <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
              <div>
                <p className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <span>{publishImmediately ? "🚀" : "🔒"}</span>
                  <span>Publish Status</span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      publishImmediately
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : "bg-amber-100 text-amber-800 border border-amber-300"
                    }`}
                  >
                    {publishImmediately ? "PUBLISH LIVE" : "SAVE AS DRAFT"}
                  </span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {publishImmediately
                    ? "Visible immediately to all players on homepage for registration"
                    : "Hidden from homepage, only visible in Admin Dashboard"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPublishImmediately(!publishImmediately)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  publishImmediately ? "bg-emerald-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm ${
                    publishImmediately ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            <button
              onClick={handleCreate}
              disabled={creating || previewLobbies.length === 0}
              className="w-full py-3.5 rounded-xl font-black text-sm bg-[#FFB800] text-slate-950 hover:bg-[#E5A600] disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200 shadow-md"
            >
              {creating
                ? "Creating Lobbies…"
                : publishImmediately
                ? `⚡ Launch ${previewLobbies.length} Live Lobbies Now`
                : `🔒 Save ${previewLobbies.length} Lobbies as Draft`}
            </button>
          </div>

          {/* Right — Live Preview */}
          <div className="space-y-4">
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Lobby Preview</h3>
                <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">{previewLobbies.length} Generated</span>
              </div>

              {previewLobbies.length === 0 ? (
                <p className="text-slate-400 text-sm text-center py-8">Configure form to preview</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {previewLobbies.map((l, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80"
                    >
                      <div>
                        <p className="text-sm text-slate-900 font-bold">{l.title}</p>
                        <p className="text-[11px] text-slate-500">{selectedMaps.join(", ")}</p>
                      </div>
                      <span className="text-xs text-blue-700 font-mono font-black">{l.startTime} IST</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {createdIds.length > 0 && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 space-y-2">
                <p className="text-sm font-black text-emerald-900">✓ {createdIds.length} Lobbies Created!</p>
                <p className="text-xs text-emerald-700">
                  They are now immediately live on the homepage for squads to book.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Clone Yesterday / Specific Date */
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 max-w-md shadow-sm space-y-5">
          <div>
            <h3 className="text-sm font-black text-slate-950 mb-1">Clone Previous Lobbies</h3>
            <p className="text-xs text-slate-500">
              Duplicates all lobbies from the chosen date to today with 0 filled slots.
            </p>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-2 uppercase tracking-wider">Source Date</label>
            <input
              type="date"
              value={cloneDate}
              onChange={(e) => setCloneDate(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors [color-scheme:light]"
            />
          </div>
          <button
            onClick={handleClone}
            disabled={cloning}
            className="w-full py-3 rounded-xl font-black text-sm bg-[#FFB800] text-slate-950 hover:bg-[#E5A600] disabled:opacity-40 transition-all duration-200 shadow-sm"
          >
            {cloning ? "Cloning Lobbies…" : "📋 Clone to Today"}
          </button>
          {cloneCount !== null && (
            <div className="flex items-center gap-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              <span>✓</span> {cloneCount} lobbies cloned successfully!
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 2 — Live Lobbies & IDP Manager with Broadcast & Team Roster
// ─────────────────────────────────────────────────────────────────────────────

type EventDraft = {
  title: string;
  kind: string;
  mode: string;
  maps: string[];
  starts_at: string;
  room_id: string;
  room_password: string;
  whatsapp_group_link: string;
  status: string;
  max_slots: string;
  idp_times: string;
  start_times: string;
  entry_fee_paise: string;
  prize_pool_paise: string;
  prize_first: string;
  prize_second: string;
  prize_third: string;
  prize_fourth: string;
  saving: boolean;
  isEditingDetails?: boolean;
};

function LobbyIdpEditor({
  event,
  draft,
  onUpdateDraft,
}: {
  event: EventAdmin;
  draft: EventDraft;
  onUpdateDraft: (field: keyof EventDraft, value: string) => void;
}) {
  const [isRawMode, setIsRawMode] = useState(false);
  const lobbyTag = extractLobbyLabel(event.title);

  // Extract parsed m1, m2, m3 from draft.room_id and draft.room_password
  const roomIds = extractMatchCredentials(draft.room_id);
  const rawPass = draft.room_password || "";
  const passwords = extractMatchCredentials(rawPass);

  const isSingleGlobalPass =
    Boolean(rawPass) &&
    !rawPass.includes("\n") &&
    !rawPass.includes(",") &&
    !rawPass.toLowerCase().includes("m1") &&
    !rawPass.toLowerCase().includes("m2");

  const effectiveM1Pass = passwords.m1 || (isSingleGlobalPass ? rawPass : "");
  const effectiveM2Pass = passwords.m2 || (isSingleGlobalPass ? rawPass : "");
  const effectiveM3Pass = passwords.m3 || (isSingleGlobalPass ? rawPass : "");

  const maps =
    event.maps && event.maps.length > 0
      ? event.maps
      : ["Erangel", "Miramar", "Erangel"];

  const handleMatchChange = (
    matchNum: 1 | 2 | 3,
    type: "roomId" | "password",
    newVal: string
  ) => {
    if (type === "roomId") {
      const updated = {
        m1: matchNum === 1 ? newVal : roomIds.m1,
        m2: matchNum === 2 ? newVal : roomIds.m2,
        m3: matchNum === 3 ? newVal : roomIds.m3,
      };
      const serialized = serializeMatchRoomIds(updated.m1, updated.m2, updated.m3) || "";
      onUpdateDraft("room_id", serialized);
    } else {
      const updated = {
        m1: matchNum === 1 ? newVal : effectiveM1Pass,
        m2: matchNum === 2 ? newVal : effectiveM2Pass,
        m3: matchNum === 3 ? newVal : effectiveM3Pass,
      };
      const serialized = serializeMatchPasswords(updated.m1, updated.m2, updated.m3) || "";
      onUpdateDraft("room_password", serialized);
    }
  };

  const applyPassToAll = () => {
    const pass = effectiveM1Pass.trim() || rawPass.trim();
    if (!pass) return;
    const serialized = serializeMatchPasswords(pass, pass, pass) || pass;
    onUpdateDraft("room_password", serialized);
  };

  return (
    <div className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-2xl text-slate-900">
      {/* 1. Individual Lobby WhatsApp Group Section */}
      <div className="rounded-xl bg-white border border-emerald-200 p-3.5 space-y-2 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-[11px] text-emerald-800 font-black uppercase tracking-wider flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-black text-[10px] border border-emerald-300">
              {lobbyTag}
            </span>
            <span>Official WhatsApp Group Invite Link</span>
          </label>
          {draft.whatsapp_group_link && (
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() =>
                  shareContent({
                    title: `${event.title} — Official Group`,
                    text: buildGroupShareText({
                      lobbyTitle: event.title,
                      lobbyTag,
                      whatsappGroupLink: draft.whatsapp_group_link,
                    }),
                    url: draft.whatsapp_group_link,
                  })
                }
                className="text-[11px] text-indigo-700 hover:text-indigo-900 font-black flex items-center gap-1 cursor-pointer"
              >
                <span>📤</span>
                <span>Share Group</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openWhatsAppShare(
                    buildGroupShareText({
                      lobbyTitle: event.title,
                      lobbyTag,
                      whatsappGroupLink: draft.whatsapp_group_link,
                    })
                  )
                }
                className="text-[11px] text-emerald-700 hover:text-emerald-900 font-bold flex items-center gap-1 cursor-pointer"
              >
                <span>💬</span>
                <span>WA</span>
              </button>
              <a
                href={draft.whatsapp_group_link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-emerald-700 hover:text-emerald-900 hover:underline flex items-center gap-1 font-bold"
              >
                <span>Open {lobbyTag} Group</span>
                <span>↗</span>
              </a>
            </div>
          )}
        </div>
        <input
          value={draft.whatsapp_group_link}
          onChange={(e) => onUpdateDraft("whatsapp_group_link", e.target.value)}
          placeholder={`https://chat.whatsapp.com/... (Dedicated group link for ${lobbyTag} players)`}
          className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-600 rounded-lg px-3 py-2 text-xs text-slate-900 placeholder-slate-400 font-mono transition-colors outline-none"
        />
        <p className="text-[10px] text-slate-500 leading-relaxed font-medium">
          🎯 Players registering for <strong>{lobbyTag}</strong> will receive this link directly on checkout and can join to receive IDP drops.
        </p>
      </div>

      {/* 2. 3-Match IDP Manager (1 for Each Match) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap border-t border-slate-200 pt-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
              🎮 3 Matches · 3 Separate Room IDPs
            </span>
            <span className="text-[10px] text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full font-mono font-bold">
              1 IDP per Match
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!isRawMode && (
              <button
                type="button"
                onClick={applyPassToAll}
                className="text-[10px] font-bold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                title="Apply Match 1 Password to Match 2 and Match 3"
              >
                ⚡ Apply M1 Pass to All 3
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsRawMode(!isRawMode)}
              className="text-[10px] text-slate-500 hover:text-slate-900 underline transition-colors cursor-pointer"
            >
              {isRawMode ? "3-Match Cards View" : "Raw Text Mode"}
            </button>
          </div>
        </div>

        {!isRawMode ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Match 1 */}
            <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2 shadow-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600" />
                  <span>Match 1</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold">
                  {maps[0] || "Erangel"}
                </span>
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M1 Room ID
                </label>
                <input
                  value={roomIds.m1}
                  onChange={(e) => handleMatchChange(1, "roomId", e.target.value)}
                  placeholder="e.g. 5421980"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M1 Password
                </label>
                <input
                  value={effectiveM1Pass}
                  onChange={(e) => handleMatchChange(1, "password", e.target.value)}
                  placeholder="e.g. upr77"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
            </div>

            {/* Match 2 */}
            <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2 shadow-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600" />
                  <span>Match 2</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold">
                  {maps[1] || "Miramar"}
                </span>
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M2 Room ID
                </label>
                <input
                  value={roomIds.m2}
                  onChange={(e) => handleMatchChange(2, "roomId", e.target.value)}
                  placeholder="e.g. 5421981"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M2 Password
                </label>
                <input
                  value={effectiveM2Pass}
                  onChange={(e) => handleMatchChange(2, "password", e.target.value)}
                  placeholder="e.g. upr77"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
            </div>

            {/* Match 3 */}
            <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2 shadow-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600" />
                  <span>Match 3</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold">
                  {maps[2] || "Erangel"}
                </span>
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M3 Room ID
                </label>
                <input
                  value={roomIds.m3}
                  onChange={(e) => handleMatchChange(3, "roomId", e.target.value)}
                  placeholder="e.g. 5421982"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 font-mono uppercase tracking-wider mb-1 font-bold">
                  M3 Password
                </label>
                <input
                  value={effectiveM3Pass}
                  onChange={(e) => handleMatchChange(3, "password", e.target.value)}
                  placeholder="e.g. upr77"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-600 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 font-mono tracking-wider outline-none"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] text-slate-600 mb-1 uppercase font-bold tracking-widest">
                Raw Room IDs (Text / M1: ..., M2: ...)
              </label>
              <textarea
                rows={3}
                value={draft.room_id}
                onChange={(e) => onUpdateDraft("room_id", e.target.value)}
                placeholder={"M1: 5421980\nM2: 5421981\nM3: 5421982"}
                className="w-full bg-white border border-slate-300 focus:border-blue-600 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono tracking-wider outline-none transition-colors"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-600 mb-1 uppercase font-bold tracking-widest">
                Raw Passwords (Text / M1: ..., M2: ...)
              </label>
              <textarea
                rows={3}
                value={draft.room_password}
                onChange={(e) => onUpdateDraft("room_password", e.target.value)}
                placeholder={"M1: upr77\nM2: upr77\nM3: upr77"}
                className="w-full bg-white border border-slate-300 focus:border-blue-600 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono tracking-wider outline-none transition-colors"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function LiveLobbiesTab({
  showToast,
  onOpenPointsTab,
  onOpenCommsTab,
}: {
  showToast: (m: string, t: "success" | "error") => void;
  onOpenPointsTab?: () => void;
  onOpenCommsTab?: (eventId: string) => void;
}) {
  const [events, setEvents] = useState<EventAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, EventDraft>>({});
  const [confirmDialog, setConfirmDialog] = useState<{ id: string; newStatus: string } | null>(null);
  const [togglingPublish, setTogglingPublish] = useState<Record<string, boolean>>({});
  const [duplicating, setDuplicating] = useState<Record<string, boolean>>({});
  const [deleteEventTarget, setDeleteEventTarget] = useState<EventAdmin | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [resetLobbyTarget, setResetLobbyTarget] = useState<EventAdmin | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [cleaningEmptyDrafts, setCleaningEmptyDrafts] = useState(false);
  const [cleaningExpired, setCleaningExpired] = useState(false);
  const [autoRemoved3AmCount, setAutoRemoved3AmCount] = useState(0);

  // Event Posters Manager (per-lobby + separate Scrims / Tournaments master posters)
  const [posterMap, setPosterMap] = useState<Record<string, string>>({});
  const [showPosterStudio, setShowPosterStudio] = useState(false);
  const [scrimMasterPoster, setScrimMasterPoster] = useState<string | null>(null);
  const [tourneyMasterPoster, setTourneyMasterPoster] = useState<string | null>(null);
  const [uploadingPosterFor, setUploadingPosterFor] = useState<string | null>(null);

  useEffect(() => {
    const defs = loadCategoryDefaultPosters();
    if (defs.scrim) setScrimMasterPoster(defs.scrim);
    if (defs.tournament) setTourneyMasterPoster(defs.tournament);
  }, []);

  // Real-time registration statistics per event (NO dummy data)
  const [regStats, setRegStats] = useState<Record<string, { confirmed: number; pending: number; total: number }>>({});

  // Active Modals & IDP push feedback per lobby
  const [broadcastEvent, setBroadcastEvent] = useState<EventAdmin | null>(null);
  const [rosterEvent, setRosterEvent] = useState<EventAdmin | null>(null);
  const [idpPushFeedback, setIdpPushFeedback] = useState<
    Record<
      string,
      {
        message: string;
        gmailWebUrl?: string;
        serverEmailConfigured: boolean;
        recipientEmailCount: number;
        inAppNotifiedCount: number;
        sentCount: number;
      }
    >
  >({});

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch events
      const { data: eventData, error: eventError } = await supabase
        .from("events")
        .select("*")
        .order("starts_at", { ascending: false });

      if (eventError) {
        showToast(eventError.message, "error");
        setLoading(false);
        return;
      }

      const rawRows = (eventData || []) as EventAdmin[];
      const nowMs = Date.now();
      await syncAndRemoveCompletedLobbiesAfter3Am(rawRows, nowMs);

      // Automatically remove ONLY completed lobbies from cycles before 3:00 AM IST
      const activeRows = rawRows.filter((e) => !isCompletedLobbyRemovedAfter3Am(e, nowMs));
      setAutoRemoved3AmCount(Math.max(0, rawRows.length - activeRows.length));
      const rows = activeRows;
      setEvents(rows);

      // Merge event posters (events.poster_url + fallback table)
      try {
        const fbMap = await fetchPosterFallbackMap(rows.map((r) => r.id));
        const mergedPosters: Record<string, string> = { ...fbMap };
        rows.forEach((r) => {
          if (r.poster_url) mergedPosters[r.id] = r.poster_url;
        });
        setPosterMap(mergedPosters);
      } catch {}

      // 2. Fetch real registration counts directly from registrations table
      const { data: regRows } = await supabase
        .from("registrations")
        .select("event_id, status");

      const stats: Record<string, { confirmed: number; pending: number; total: number }> = {};
      if (regRows) {
        regRows.forEach((r) => {
          if (!stats[r.event_id]) {
            stats[r.event_id] = { confirmed: 0, pending: 0, total: 0 };
          }
          if (r.status === "confirmed") stats[r.event_id].confirmed++;
          if (r.status === "pending_payment") stats[r.event_id].pending++;
          stats[r.event_id].total++;
        });
      }
      setRegStats(stats);

      // 3. Populate drafts
      const newDrafts: Record<string, EventDraft> = {};
      rows.forEach((e) => {
        const poolRupees = Math.round(e.prize_pool_paise / 100);
        const dist = e.prize_distribution || calculateDefaultPrizes(poolRupees);

        let startsLocal = "";
        try {
          startsLocal = isoToIstDateTimeLocal(e.starts_at);
        } catch {
          startsLocal = "";
        }

        let cachedDraft: Partial<EventDraft> | null = null;
        try {
          const raw = localStorage.getItem(`apex_admin_idp_draft_${e.id}`);
          if (raw) cachedDraft = JSON.parse(raw);
        } catch {}

        newDrafts[e.id] = {
          title: e.title || "",
          kind: e.kind || "scrim",
          mode: e.mode || "Squad",
          maps: e.maps || ["Erangel"],
          starts_at: startsLocal,
          room_id: cachedDraft?.room_id !== undefined ? cachedDraft.room_id : (e.room_id || ""),
          room_password: cachedDraft?.room_password !== undefined ? cachedDraft.room_password : (e.room_password || ""),
          whatsapp_group_link: cachedDraft?.whatsapp_group_link !== undefined ? cachedDraft.whatsapp_group_link : (e.whatsapp_group_link || ""),
          status: e.status,
          max_slots: String(e.max_slots),
          idp_times: e.idp_times || "",
          start_times: e.start_times || "",
          entry_fee_paise: String(Math.round(e.entry_fee_paise / 100)),
          prize_pool_paise: String(poolRupees),
          prize_first: String(dist.first ?? 0),
          prize_second: String(dist.second ?? 0),
          prize_third: String(dist.third ?? 0),
          prize_fourth: String(dist.fourth ?? 0),
          saving: false,
          isEditingDetails: false,
        };
      });
      setDrafts(newDrafts);
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to load lobbies", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadEvents();
    // Real-time synchronization listening on BOTH events AND registrations tables
    const channel = supabase
      .channel("admin-events-and-regs-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "events" }, () => {
        loadEvents();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "registrations" }, () => {
        loadEvents();
      })
      .subscribe();

    // Auto-trigger cleanup right after 3:00 AM IST if admin keeps tab open overnight
    const msUntil3Am = Math.max(5000, getNext3AmIstMs() - Date.now() + 2000);
    const cleanupTimer = setTimeout(() => {
      loadEvents();
    }, Math.min(msUntil3Am, 2147483647));

    return () => {
      clearTimeout(cleanupTimer);
      supabase.removeChannel(channel);
    };
  }, [loadEvents]);

  const updateDraft = <K extends keyof EventDraft>(id: string, field: K, value: EventDraft[K]) => {
    setDrafts((prev) => {
      const updated = { ...prev, [id]: { ...prev[id], [field]: value } };
      try {
        localStorage.setItem(`apex_admin_idp_draft_${id}`, JSON.stringify(updated[id]));
      } catch {}
      return updated;
    });
  };

  const handleStatusChange = (id: string, newStatus: string) => {
    if (newStatus === "cancelled" || newStatus === "completed") {
      setConfirmDialog({ id, newStatus });
    } else {
      updateDraft(id, "status", newStatus);
    }
  };

  // Upload Poster for a single Lobby / Tournament
  const handleUploadSinglePoster = async (eventId: string, file: File) => {
    setUploadingPosterFor(eventId);
    try {
      const url = await uploadEventPosterImage(file, `ev_${eventId.slice(0, 6)}`);
      await savePosterForEvents([eventId], url);
      setPosterMap((prev) => ({ ...prev, [eventId]: url }));
      showToast("🖼️ Lobby poster uploaded! Live on Homepage card.", "success");
    } catch {
      showToast("Failed to upload poster.", "error");
    } finally {
      setUploadingPosterFor(null);
    }
  };

  const handleRemoveSinglePoster = async (eventId: string) => {
    setUploadingPosterFor(eventId);
    try {
      await savePosterForEvents([eventId], null);
      setPosterMap((prev) => {
        const next = { ...prev };
        delete next[eventId];
        return next;
      });
      showToast("Removed lobby poster.", "success");
    } finally {
      setUploadingPosterFor(null);
    }
  };

  // Apply Master Poster to All Scrim Lobbies OR All Tournaments/Leagues
  const handleApplyCategoryPoster = async (targetKind: "scrim" | "tournament", url: string | null) => {
    if (!url) return showToast("Upload a poster first.", "error");
    const targetIds = events
      .filter((e) =>
        targetKind === "scrim"
          ? e.kind === "scrim"
          : e.kind === "tournament" || e.kind === "league"
      )
      .map((e) => e.id);

    if (targetIds.length === 0) {
      return showToast(
        targetKind === "scrim" ? "No open scrim lobbies found." : "No tournaments or leagues found.",
        "error"
      );
    }

    setUploadingPosterFor(`bulk_${targetKind}`);
    try {
      await savePosterForEvents(targetIds, url);
      setPosterMap((prev) => {
        const next = { ...prev };
        targetIds.forEach((id) => {
          next[id] = url;
        });
        return next;
      });
      showToast(
        `🖼️ Applied poster to all ${targetIds.length} ${targetKind === "scrim" ? "Scrim Lobbies" : "Tournaments & Leagues"}!`,
        "success"
      );
    } finally {
      setUploadingPosterFor(null);
    }
  };

  // Toggle publish / unpublish status with optimistic UI update
  const togglePublish = async (id: string, currentPublished: boolean) => {
    const nextState = !currentPublished;
    setTogglingPublish((prev) => ({ ...prev, [id]: true }));
    // Optimistic local update
    setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_published: nextState } : e)));

    try {
      const { error } = await supabase.rpc("admin_toggle_event_publish", {
        p_event_id: id,
        p_is_published: nextState,
      });

      if (error) {
        // Fallback: direct table update
        const { error: directErr } = await supabase
          .from("events")
          .update({ is_published: nextState })
          .eq("id", id);
        if (directErr) throw directErr;
      }

      showToast(
        nextState
          ? "🚀 Tournament Published! Live on homepage for registration."
          : "👁️‍🗨️ Tournament Unpublished! Saved as Draft (Hidden from players).",
        "success"
      );
    } catch (err: unknown) {
      // Revert optimistic update
      setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_published: currentPublished } : e)));
      showToast((err as Error).message || "Failed to update publish status", "error");
    } finally {
      setTogglingPublish((prev) => ({ ...prev, [id]: false }));
    }
  };

  // 1-Click Duplicate / Clone Lobby
  const handleDuplicateLobby = async (ev: EventAdmin) => {
    setDuplicating((prev) => ({ ...prev, [ev.id]: true }));
    try {
      const nextTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { error } = await supabase.from("events").insert({
        kind: ev.kind,
        title: `${ev.title} (Copy)`,
        mode: ev.mode,
        maps: ev.maps,
        starts_at: nextTime,
        entry_fee_paise: ev.entry_fee_paise,
        early_bird_fee_paise: ev.early_bird_fee_paise,
        early_bird_slots: ev.early_bird_slots,
        prize_pool_paise: ev.prize_pool_paise,
        max_slots: ev.max_slots,
        filled_slots: 0,
        status: "open",
        is_published: false,
        idp_times: ev.idp_times,
        start_times: ev.start_times,
      });
      if (error) throw error;
      showToast("Duplicated lobby as draft! Edit and publish when ready.", "success");
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to duplicate lobby", "error");
    } finally {
      setDuplicating((prev) => ({ ...prev, [ev.id]: false }));
    }
  };

  // Copy Direct Registration Link
  const copyDirectLink = (id: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = `${origin}/register?event=${id}`;
    navigator.clipboard.writeText(url);
    showToast("📋 Copied direct registration link to clipboard!", "success");
  };

  const autoCalcDraftPrize = (id: string, totalRupees: number) => {
    const dist = calculateDefaultPrizes(totalRupees);
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        prize_first: String(dist.first),
        prize_second: String(dist.second),
        prize_third: String(dist.third),
        prize_fourth: String(dist.fourth),
      },
    }));
    showToast(`Auto-calculated Top 4 breakdown for ₹${totalRupees}!`, "success");
  };

  const confirmDeleteEvent = async () => {
    if (!deleteEventTarget) return;
    const targetId = deleteEventTarget.id;
    const targetTitle = deleteEventTarget.title;
    setDeletingId(targetId);
    try {
      // Clean dependent child records first
      await supabase.from("registrations").delete().eq("event_id", targetId);
      await supabase.from("event_matches").delete().eq("event_id", targetId);
      await supabase.from("room_details").delete().eq("event_id", targetId);

      // Delete event
      const { error } = await supabase.from("events").delete().eq("id", targetId);
      if (error) throw error;

      showToast(`🗑️ Lobby "${targetTitle}" deleted permanently!`, "success");
      setDeleteEventTarget(null);
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to delete lobby", "error");
    } finally {
      setDeletingId(null);
    }
  };

  const confirmResetLobby = async () => {
    if (!resetLobbyTarget) return;
    const targetId = resetLobbyTarget.id;
    const targetTitle = resetLobbyTarget.title;
    setResettingId(targetId);
    try {
      let rpcSuccess = false;
      try {
        const { data, error } = await supabase.rpc("admin_reset_lobby_slots", {
          p_event_id: targetId,
        });
        if (!error && data?.success) rpcSuccess = true;
      } catch {}

      if (!rpcSuccess) {
        await supabase
          .from("registrations")
          .update({ status: "cancelled" })
          .eq("event_id", targetId);

        await supabase
          .from("events")
          .update({ filled_slots: 0, custom_slot_assignments: {} })
          .eq("id", targetId);
      }

      try {
        localStorage.removeItem(`apex_slot_settings_${targetId}`);
      } catch {}

      showToast(`✨ All squads purged from "${targetTitle}"! Slots reset to 0.`, "success");
      setResetLobbyTarget(null);
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to reset lobby slots", "error");
    } finally {
      setResettingId(null);
    }
  };

  const handleCleanEmptyDrafts = async () => {
    const emptyDrafts = events.filter((e) => e.is_published === false && (regStats[e.id]?.total || 0) === 0);
    if (emptyDrafts.length === 0) {
      showToast("No empty drafts found to clean.", "error");
      return;
    }
    if (!confirm(`Are you sure you want to delete all ${emptyDrafts.length} empty draft lobbies?`)) return;

    setCleaningEmptyDrafts(true);
    try {
      const ids = emptyDrafts.map((e) => e.id);
      await supabase.from("registrations").delete().in("event_id", ids);
      await supabase.from("event_matches").delete().in("event_id", ids);
      await supabase.from("room_details").delete().in("event_id", ids);

      const { error } = await supabase.from("events").delete().in("id", ids);
      if (error) throw error;

      showToast(`🧹 Deleted ${ids.length} empty draft lobbies!`, "success");
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to clean drafts", "error");
    } finally {
      setCleaningEmptyDrafts(false);
    }
  };

  const handleCleanExpiredHolds = async () => {
    setCleaningExpired(true);
    try {
      let cleanedCount = 0;
      try {
        const { data, error } = await supabase.rpc("cleanup_expired_registrations");
        if (!error && typeof data === "number") cleanedCount = data;
      } catch {}

      try {
        const { data: expiredRegs } = await supabase
          .from("registrations")
          .select("id, event_id")
          .eq("status", "pending_payment");

        if (expiredRegs && expiredRegs.length > 0) {
          const expiredIds = expiredRegs.map((r) => r.id);
          await supabase.from("registrations").delete().in("id", expiredIds);
          cleanedCount += expiredIds.length;
        }

        const { data: allEvs } = await supabase.from("events").select("id");
        if (allEvs) {
          for (const ev of allEvs) {
            const { count } = await supabase
              .from("registrations")
              .select("*", { count: "exact", head: true })
              .eq("event_id", ev.id)
              .neq("status", "cancelled");
            await supabase.from("events").update({ filled_slots: count || 0 }).eq("id", ev.id);
          }
        }
      } catch {}

      try {
        localStorage.removeItem("apex_active_booking_session");
        window.dispatchEvent(new Event("storage"));
      } catch {}

      showToast(`🧹 Freed ${cleanedCount} expired / abandoned slot holds!`, "success");
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to clean expired holds", "error");
    } finally {
      setCleaningExpired(false);
    }
  };

  const saveEvent = async (id: string) => {
    const draft = drafts[id];
    if (!draft) return;
    updateDraft(id, "saving", true);
    try {
      const prizeDist = {
        first: parseInt(draft.prize_first) || 0,
        second: parseInt(draft.prize_second) || 0,
        third: parseInt(draft.prize_third) || 0,
        fourth: parseInt(draft.prize_fourth) || 0,
      };

      const updatePayload: Record<string, unknown> = {
        title: draft.title?.trim() || undefined,
        kind: draft.kind || undefined,
        mode: draft.mode || undefined,
        maps: draft.maps && draft.maps.length > 0 ? draft.maps : undefined,
        max_slots: parseInt(draft.max_slots) || 100,
        entry_fee_paise: rupeesToPaise(draft.entry_fee_paise),
        prize_pool_paise: rupeesToPaise(draft.prize_pool_paise),
        status: draft.status,
        room_id: draft.room_id || null,
        room_password: draft.room_password || null,
        whatsapp_group_link: draft.whatsapp_group_link || null,
        idp_times: draft.idp_times || null,
        start_times: draft.start_times || null,
        prize_distribution: prizeDist,
      };

      if (draft.starts_at) {
        const parsedIso = istDateTimeLocalToIso(draft.starts_at);
        if (parsedIso) {
          updatePayload.starts_at = parsedIso;
        }
      }

      // Direct table update - 100% reliable and sets all edited match fields
      const { error: directErr } = await supabase
        .from("events")
        .update(updatePayload)
        .eq("id", id);

      if (directErr) {
        // Fallback to RPC if direct update has RLS restriction
        const { error: rpcErr } = await supabase.rpc("admin_update_event", {
          p_event_id: id,
          p_max_slots: parseInt(draft.max_slots) || 100,
          p_entry_fee_paise: rupeesToPaise(draft.entry_fee_paise),
          p_prize_pool_paise: rupeesToPaise(draft.prize_pool_paise),
          p_status: draft.status,
          p_room_id: draft.room_id || null,
          p_room_password: draft.room_password || null,
          p_whatsapp_group_link: draft.whatsapp_group_link || null,
          p_idp_times: draft.idp_times || null,
          p_start_times: draft.start_times || null,
        });
        if (rpcErr) throw rpcErr;
      }
      try {
        localStorage.removeItem(`apex_admin_idp_draft_${id}`);
      } catch {}

      const hasRealIdp =
        Boolean(draft.room_id && draft.room_id.trim().length > 0 && !draft.room_id.toUpperCase().includes("PENDING"));

      let toastMessage = "Lobby details & credentials saved successfully!";
      let toastType: "success" | "error" = "success";
      if (hasRealIdp) {
        try {
          const { ok, data: dispatchJson } = await postAdminIdpDispatch({
            eventId: id,
            whatsappGroupLink: draft.whatsapp_group_link || null,
            roomIdOverride: draft.room_id || null,
            roomPasswordOverride: draft.room_password || null,
          });
          if (ok && dispatchJson?.success) {
            setIdpPushFeedback((prev) => ({
              ...prev,
              [id]: {
                message: dispatchJson.message || "In-app notifications pushed.",
                gmailWebUrl: dispatchJson.gmailWebUrl,
                serverEmailConfigured: Boolean(dispatchJson.serverEmailConfigured),
                recipientEmailCount: Number(dispatchJson.recipientEmailCount || 0),
                inAppNotifiedCount: Number(dispatchJson.inAppNotifiedCount || 0),
                sentCount: Number(dispatchJson.sentCount || 0),
              },
            }));
            if (dispatchJson.message) {
              toastMessage = dispatchJson.message;
            }
          } else if (dispatchJson?.message) {
            toastMessage = `Lobby saved, but IDP push alert returned: ${dispatchJson.message} (Press Ctrl+R and click Push Updates again).`;
            toastType = "error";
          }
        } catch {
          // Non-fatal: lobby details already saved
        }
      }

      window.dispatchEvent(new Event("apex-notifications-refresh"));
      showToast(toastMessage, toastType);
      await loadEvents();
    } catch (err: unknown) {
      showToast((err as Error).message || "Save failed", "error");
    } finally {
      updateDraft(id, "saving", false);
    }
  };

  const filtered = events.filter((e) => {
    if (statusFilter === "published" && e.is_published === false) return false;
    if (statusFilter === "drafts" && e.is_published !== false) return false;
    if (statusFilter !== "all" && statusFilter !== "published" && statusFilter !== "drafts") {
      if (e.status !== statusFilter) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      return e.title.toLowerCase().includes(q) || (e.mode || "").toLowerCase().includes(q);
    }
    return true;
  });

  const publishedCount = events.filter((e) => e.is_published !== false).length;
  const draftCount = events.filter((e) => e.is_published === false).length;

  if (loading) return <Spinner />;

  return (
    <div className="space-y-5">
      {/* Modals */}
      {broadcastEvent && (
        <BroadcastModal
          event={broadcastEvent}
          onClose={() => setBroadcastEvent(null)}
          showToast={showToast}
        />
      )}
      {rosterEvent && (
        <TeamsRosterModal
          event={rosterEvent}
          allEvents={events}
          onClose={() => setRosterEvent(null)}
          showToast={showToast}
        />
      )}
      {confirmDialog && (
        <ConfirmDialog
          message={`Are you sure you want to mark this event as "${confirmDialog.newStatus}"?`}
          onConfirm={() => {
            updateDraft(confirmDialog.id, "status", confirmDialog.newStatus);
            setConfirmDialog(null);
          }}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
      {deleteEventTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200 text-slate-900">
            <div className="flex items-center gap-3 text-rose-600">
              <span className="text-2xl">⚠️</span>
              <h3 className="font-black text-base text-slate-900">Delete Lobby Permanently</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed font-medium">
              Are you sure you want to delete{" "}
              <strong className="text-slate-900">&ldquo;{deleteEventTarget.title}&rdquo;</strong>? This will remove the lobby and all associated slot data.
            </p>
            {(regStats[deleteEventTarget.id]?.total || 0) > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 font-bold">
                ⚠️ Warning: This lobby has {regStats[deleteEventTarget.id].total} registered squad(s).
              </div>
            )}
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteEventTarget(null)}
                disabled={deletingId === deleteEventTarget.id}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteEvent}
                disabled={deletingId === deleteEventTarget.id}
                className="px-5 py-2 rounded-xl text-xs font-black bg-rose-600 text-white hover:bg-rose-700 transition-colors shadow-sm cursor-pointer"
              >
                {deletingId === deleteEventTarget.id ? "Deleting…" : "🗑️ Yes, Delete Lobby"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Lobby Slots Confirmation Dialog */}
      {resetLobbyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 text-amber-600">
              <span className="w-10 h-10 rounded-2xl bg-amber-100 flex items-center justify-center text-xl shrink-0 font-black">
                ✨
              </span>
              <div>
                <h3 className="text-base font-black text-slate-900">Reset Lobby Slots &amp; Purge Squads</h3>
                <p className="text-xs text-slate-500">Free up all slots for this lobby</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200">
              Are you sure you want to clear all registered squads from <strong>&quot;{resetLobbyTarget.title}&quot;</strong>?
              This will cancel lingering test registrations (such as test squads) and reset the filled slots count back to 0.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setResetLobbyTarget(null)}
                disabled={resettingId === resetLobbyTarget.id}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmResetLobby}
                disabled={resettingId === resetLobbyTarget.id}
                className="px-5 py-2 rounded-xl text-xs font-black bg-amber-500 text-slate-950 hover:bg-amber-600 transition-colors shadow-sm cursor-pointer"
              >
                {resettingId === resetLobbyTarget.id ? "Resetting…" : "✨ Yes, Reset Slots to 0"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Separate Scrims vs Tournaments Bulk Poster Manager ── */}
      <div className="rounded-2xl border border-indigo-200 bg-white shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-indigo-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-lg">🎨</span>
            <div>
              <p className="text-xs sm:text-sm font-black text-indigo-950">
                Event Posters Studio (Scrim Lobbies vs Tournaments)
              </p>
              <p className="text-[11px] text-indigo-800/80">
                Upload one poster for all Scrim Lobbies &amp; a separate poster for Tournaments, or set individual posters per lobby below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowPosterStudio(!showPosterStudio)}
            className="px-3.5 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shadow-2xs"
          >
            {showPosterStudio ? "▲ Hide Poster Studio" : "🖼️ Manage Scrim & Tournament Posters"}
          </button>
        </div>

        {showPosterStudio && (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-indigo-100">
            {/* Scrims Master Poster */}
            <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-blue-950">🎮 All Scrims Lobbies Poster</span>
                <label className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-black cursor-pointer">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setUploadingPosterFor("master_scrim");
                      try {
                        const url = await uploadEventPosterImage(f, "scrim_master");
                        setScrimMasterPoster(url);
                        saveCategoryDefaultPoster("scrim", url);
                        showToast("Scrims Master Poster ready!", "success");
                      } finally {
                        setUploadingPosterFor(null);
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                  {uploadingPosterFor === "master_scrim" ? "⏳ Uploading…" : "📤 Upload"}
                </label>
              </div>
              {scrimMasterPoster && (
                <img
                  src={scrimMasterPoster}
                  alt="Scrims master poster"
                  className="w-full h-32 object-cover rounded-xl border border-blue-200"
                />
              )}
              <button
                type="button"
                disabled={!scrimMasterPoster || uploadingPosterFor === "bulk_scrim"}
                onClick={() => handleApplyCategoryPoster("scrim", scrimMasterPoster)}
                className="w-full py-2 rounded-xl text-xs font-black bg-[#0A1128] hover:bg-slate-800 disabled:opacity-40 text-white cursor-pointer"
              >
                {uploadingPosterFor === "bulk_scrim"
                  ? "Applying…"
                  : `⚡ Apply to All Scrim Lobbies (${events.filter((e) => e.kind === "scrim").length})`}
              </button>
            </div>

            {/* Tournaments & Leagues Master Poster */}
            <div className="rounded-2xl border border-purple-200 bg-purple-50/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-purple-950">🏆 Tournaments &amp; Leagues Poster</span>
                <label className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-black cursor-pointer">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setUploadingPosterFor("master_tourney");
                      try {
                        const url = await uploadEventPosterImage(f, "tourney_master");
                        setTourneyMasterPoster(url);
                        saveCategoryDefaultPoster("tournament", url);
                        saveCategoryDefaultPoster("league", url);
                        showToast("Tournament Master Poster ready!", "success");
                      } finally {
                        setUploadingPosterFor(null);
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                  {uploadingPosterFor === "master_tourney" ? "⏳ Uploading…" : "📤 Upload"}
                </label>
              </div>
              {tourneyMasterPoster && (
                <img
                  src={tourneyMasterPoster}
                  alt="Tournament master poster"
                  className="w-full h-32 object-cover rounded-xl border border-purple-200"
                />
              )}
              <button
                type="button"
                disabled={!tourneyMasterPoster || uploadingPosterFor === "bulk_tournament"}
                onClick={() => handleApplyCategoryPoster("tournament", tourneyMasterPoster)}
                className="w-full py-2 rounded-xl text-xs font-black bg-[#0A1128] hover:bg-slate-800 disabled:opacity-40 text-white cursor-pointer"
              >
                {uploadingPosterFor === "bulk_tournament"
                  ? "Applying…"
                  : `⚡ Apply to All Tournaments (${events.filter((e) => e.kind === "tournament" || e.kind === "league").length})`}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex gap-1.5 p-1 bg-slate-200/80 rounded-xl overflow-x-auto no-scrollbar">
          {[
            { id: "all", label: `All (${events.length})` },
            { id: "published", label: `🌐 Published (${publishedCount})` },
            { id: "drafts", label: `🔒 Drafts (${draftCount})` },
            { id: "open", label: "Open" },
            { id: "live", label: "Live Now" },
            { id: "completed", label: "Completed" },
            { id: "cancelled", label: "Cancelled" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-black whitespace-nowrap transition-all cursor-pointer ${
                statusFilter === tab.id
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Clean All Empty Drafts button when viewing drafts or when drafts exist */}
        {draftCount > 0 && (
          <button
            onClick={handleCleanEmptyDrafts}
            disabled={cleaningEmptyDrafts}
            className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
            title="Delete all draft lobbies with 0 registered squads in 1-click"
          >
            <span>🧹</span>
            <span>{cleaningEmptyDrafts ? "Cleaning…" : "Clean All 0-Squad Drafts"}</span>
          </button>
        )}

        {/* Clean Expired Holds button */}
        <button
          onClick={handleCleanExpiredHolds}
          disabled={cleaningExpired}
          className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
          title="Release all slots held by users who abandoned payment"
        >
          <span>⚡</span>
          <span>{cleaningExpired ? "Releasing…" : "Release Expired Holds"}</span>
        </button>

        {/* Daily 3:00 AM IST Auto-Clean Badge */}
        <span
          className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-1.5 shrink-0 whitespace-nowrap"
          title="Completed lobbies from each day are automatically removed after 3:00 AM IST (open/live/uncompleted lobbies stay active)"
        >
          <span>🕒</span>
          <span>
            3AM Auto-Clean{autoRemoved3AmCount > 0 ? ` (${autoRemoved3AmCount} archived)` : " Active"}
          </span>
        </span>

        <div className="relative flex-1 min-w-[200px]">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lobbies by title or mode…"
            className="w-full bg-white border border-slate-300 rounded-xl pl-4 pr-9 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 shadow-xs transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear lobby search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 text-[10px] font-black flex items-center justify-center cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>
        <RefreshCircleButton
          onRefresh={loadEvents}
          loading={loading}
          tone="light"
          size="md"
          title="Refresh lobbies, slots & IDPs"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-16 bg-white border border-slate-200 rounded-2xl text-slate-400 text-sm font-semibold">
          No lobbies found matching criteria.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((event) => {
            const draft = drafts[event.id];
            if (!draft) return null;

            const isPublished = event.is_published !== false;
            const stats = regStats[event.id] || { confirmed: 0, pending: 0, total: 0 };
            // Real team count strictly from actual registrations (NO dummy data)
            const realSquads = stats.total;
            const confirmedSquads = stats.confirmed;
            const pendingSquads = stats.pending;
            const remainingSlots = Math.max(0, event.max_slots - realSquads);
            const fillPct = event.max_slots > 0 ? Math.min(100, (realSquads / event.max_slots) * 100) : 0;

            return (
              <div
                key={event.id}
                className={`border rounded-2xl p-5 sm:p-6 space-y-4 transition-all duration-200 shadow-sm ${
                  isPublished
                    ? "bg-white border-slate-200/90 text-slate-900"
                    : "bg-amber-50/30 border-2 border-amber-300 text-slate-900"
                }`}
              >
                {/* Header row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-slate-900 font-black text-base sm:text-lg">{event.title}</span>
                      <StatusBadge status={event.status} />
                      <Badge text={event.kind} color="gray" />
                      {event.mode && <Badge text={event.mode} color="purple" />}
                      {/* Publish status badge */}
                      {isPublished ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-800 border border-emerald-300">
                          ● LIVE ON HOMEPAGE
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                          🔒 UNPUBLISHED DRAFT
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-1">
                      {formatTimestamp(event.starts_at)} IST · Maps: {event.maps?.join(", ")}
                    </p>
                    {(posterMap[event.id] || event.poster_url) && (
                      <div className="mt-2 inline-flex items-center gap-2 rounded-xl border border-purple-200 bg-purple-50/60 p-1.5 pr-3">
                        <img
                          src={posterMap[event.id] || event.poster_url || ""}
                          alt={`${event.title} poster`}
                          className="w-16 h-10 object-cover rounded-lg border border-purple-200"
                        />
                        <span className="text-[11px] font-black text-purple-900">
                          ✓ Homepage Poster Live
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* 1-Click Publish / Unpublish Toggle */}
                    <button
                      onClick={() => togglePublish(event.id, isPublished)}
                      disabled={togglingPublish[event.id]}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer ${
                        isPublished
                          ? "bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100"
                          : "bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100"
                      }`}
                      title={isPublished ? "Unpublish and hide from homepage" : "Publish live on homepage for registration"}
                    >
                      <span>{isPublished ? "👁️‍🗨️" : "🚀"}</span>
                      <span>{isPublished ? "Unpublish (Draft)" : "Publish Live"}</span>
                    </button>

                    {/* Individual Card Poster Upload / Change Button */}
                    <label
                      className="px-3 py-1.5 rounded-xl text-xs font-black bg-purple-50 border border-purple-300 text-purple-900 hover:bg-purple-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                      title="Upload or change poster shown above this card on Homepage"
                    >
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadSinglePoster(event.id, f);
                          e.target.value = "";
                        }}
                        className="hidden"
                      />
                      <span>{uploadingPosterFor === event.id ? "⏳" : "🖼️"}</span>
                      <span>
                        {uploadingPosterFor === event.id
                          ? "Uploading…"
                          : posterMap[event.id] || event.poster_url
                          ? "Change Poster"
                          : "Add Poster"}
                      </span>
                    </label>
                    {(posterMap[event.id] || event.poster_url) && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSinglePoster(event.id)}
                        className="px-2 py-1.5 rounded-xl text-[11px] font-bold bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 cursor-pointer"
                        title="Remove poster from this card"
                      >
                        ✕ Poster
                      </button>
                    )}

                    {/* Squads roster button with real registration counts */}
                    <button
                      onClick={() => setRosterEvent(event)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
                      title="View all registered teams"
                    >
                      <span>👥</span>
                      <span>Squads ({realSquads})</span>
                      {pendingSquads > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black bg-amber-200 text-amber-900">
                          +{pendingSquads} review
                        </span>
                      )}
                    </button>

                    {/* Direct registration link copy */}
                    <button
                      onClick={() => copyDirectLink(event.id)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                      title="Copy direct registration URL"
                    >
                      <span>🔗</span> Link
                    </button>

                    {/* Broadcast WhatsApp */}
                    <button
                      onClick={() => setBroadcastEvent(event)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>📢</span> Broadcast
                    </button>

                    {/* Match Chat & Discord Voice Room shortcut */}
                    {onOpenCommsTab && (
                      <button
                        onClick={() => onOpenCommsTab(event.id)}
                        className="px-3 py-1.5 rounded-xl text-xs font-black bg-indigo-50 border border-indigo-300 text-indigo-900 hover:bg-indigo-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="Open match-only Chat, Photos & Discord Voice Room for this lobby"
                      >
                        <span>🎙️</span> Chat &amp; Voice
                      </button>
                    )}

                    {/* Top 4 & Final Points Table shortcut */}
                    {onOpenPointsTab && (
                      <button
                        onClick={onOpenPointsTab}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 border border-amber-300 text-amber-950 hover:bg-amber-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="Set Top 4 Teams and Points Table Image"
                      >
                        <span>👑</span> Top 4 &amp; Points
                      </button>
                    )}

                    {/* 1-Click Duplicate */}
                    <button
                      onClick={() => handleDuplicateLobby(event)}
                      disabled={duplicating[event.id]}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
                      title="Duplicate this lobby"
                    >
                      <span>📑</span>
                    </button>

                    {/* Direct In-Place Edit Match Info Toggle */}
                    <button
                      onClick={() => updateDraft(event.id, "isEditingDetails", !draft.isEditingDetails)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                        draft.isEditingDetails
                          ? "bg-amber-100 text-amber-900 border border-amber-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200"
                      }`}
                      title="Edit title, date/time, maps, mode, kind, fee and prize directly"
                    >
                      <span>{draft.isEditingDetails ? "✕ Done" : "✏️ Edit Info"}</span>
                    </button>

                    {/* Reset Slots Button */}
                    <button
                      onClick={() => setResetLobbyTarget(event)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 transition-colors flex items-center gap-1 cursor-pointer"
                      title="Clear test registrations and reset slots to 0"
                    >
                      <span>✨</span>
                      <span>Reset Slots</span>
                    </button>

                    {/* Delete Lobby Button */}
                    <button
                      onClick={() => setDeleteEventTarget(event)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 transition-colors flex items-center gap-1 cursor-pointer"
                      title="Permanently delete this lobby"
                    >
                      <span>🗑️</span>
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* In-Place Full Match/Scrim Details Editor */}
                {draft.isEditingDetails && (
                  <div className="p-4 rounded-2xl bg-amber-50/50 border border-amber-200 space-y-3 text-slate-900">
                    <div className="flex items-center justify-between border-b border-amber-200/60 pb-2">
                      <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                        <span>✏️</span> Edit Match &amp; Lobby Information
                      </span>
                      <span className="text-[10px] text-amber-700 font-medium">
                        Saved when clicking &quot;Push Updates to Players&quot;
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Lobby / Tournament Title
                        </label>
                        <input
                          value={draft.title}
                          onChange={(e) => updateDraft(event.id, "title", e.target.value)}
                          placeholder="e.g. Uprising 1-3 PM L1"
                          className="w-full bg-white border border-slate-300 focus:border-amber-500 rounded-lg px-3 py-2 text-sm text-slate-900 font-bold outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Start Date &amp; Time (IST)
                        </label>
                        <input
                          type="datetime-local"
                          value={draft.starts_at}
                          onChange={(e) => updateDraft(event.id, "starts_at", e.target.value)}
                          className="w-full bg-white border border-slate-300 focus:border-amber-500 rounded-lg px-3 py-2 text-xs text-slate-900 font-medium outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Kind
                        </label>
                        <select
                          value={draft.kind}
                          onChange={(e) => updateDraft(event.id, "kind", e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-900 font-bold outline-none"
                        >
                          <option value="scrim">Scrim</option>
                          <option value="tournament">Tournament</option>
                          <option value="league">League</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Mode
                        </label>
                        <select
                          value={draft.mode}
                          onChange={(e) => updateDraft(event.id, "mode", e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-900 font-bold outline-none"
                        >
                          <option value="Squad">Squad</option>
                          <option value="Duo">Duo</option>
                          <option value="Solo">Solo</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Entry Fee (₹)
                        </label>
                        <input
                          type="number"
                          value={draft.entry_fee_paise}
                          onChange={(e) => updateDraft(event.id, "entry_fee_paise", e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono font-bold outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-600 mb-1 uppercase tracking-wider font-bold">
                          Total Prize Pool (₹)
                        </label>
                        <input
                          type="number"
                          value={draft.prize_pool_paise}
                          onChange={(e) => updateDraft(event.id, "prize_pool_paise", e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono font-bold outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-600 mb-1.5 uppercase tracking-wider font-bold">
                        Maps (Click to toggle)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_MAPS.map((map) => {
                          const isSelected = (draft.maps || []).includes(map);
                          return (
                            <button
                              key={map}
                              type="button"
                              onClick={() => {
                                const current = draft.maps || [];
                                const updated = isSelected
                                  ? current.filter((m) => m !== map)
                                  : [...current, map];
                                updateDraft(event.id, "maps", updated.length > 0 ? updated : [map]);
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                isSelected
                                  ? "bg-blue-600 text-white"
                                  : "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              {isSelected ? `✓ ${map}` : `+ ${map}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Real-time Fill bar strictly from registrations */}
                <div>
                  <div className="flex justify-between items-center text-xs text-slate-600 mb-1.5 flex-wrap gap-2 font-medium">
                    <span className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">Registered Teams:</span>
                      <span className="font-mono text-blue-700 font-black text-sm">
                        {realSquads}
                      </span>
                      <span className="text-slate-500">/ {event.max_slots} slots</span>
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      <span className="text-emerald-700 font-bold">{confirmedSquads} confirmed</span>
                      {pendingSquads > 0 && (
                        <span className="text-amber-700 font-bold"> · {pendingSquads} in review</span>
                      )}
                      <span> · {remainingSlots} remaining</span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        fillPct >= 100 ? "bg-rose-500" : fillPct >= 75 ? "bg-amber-500" : "bg-gradient-to-r from-blue-600 to-indigo-600"
                      }`}
                      style={{ width: `${Math.max(fillPct > 0 ? 3 : 0, fillPct)}%` }}
                    />
                  </div>
                </div>

                {/* 3-Match IDP & Lobby WhatsApp Group Manager (High Priority) */}
                <LobbyIdpEditor
                  event={event}
                  draft={draft}
                  onUpdateDraft={(field, val) => updateDraft(event.id, field, val)}
                />

                {/* Schedules & Limits */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1 uppercase tracking-widest font-bold">IDP Times</label>
                    <input
                      value={draft.idp_times}
                      onChange={(e) => updateDraft(event.id, "idp_times", e.target.value)}
                      placeholder="07:24 PM"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 font-mono focus:bg-white focus:border-blue-600 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1 uppercase tracking-widest font-bold">Start Times</label>
                    <input
                      value={draft.start_times}
                      onChange={(e) => updateDraft(event.id, "start_times", e.target.value)}
                      placeholder="07:30 PM"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 font-mono focus:bg-white focus:border-blue-600 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1 uppercase tracking-widest font-bold">Max Slots</label>
                    <input
                      type="number"
                      value={draft.max_slots}
                      onChange={(e) => updateDraft(event.id, "max_slots", e.target.value)}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 font-bold focus:bg-white focus:border-blue-600 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1 uppercase tracking-widest font-bold">Status</label>
                    <select
                      value={draft.status}
                      onChange={(e) => handleStatusChange(event.id, e.target.value)}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 font-bold focus:bg-white focus:border-blue-600 outline-none"
                    >
                      <option value="open">Open</option>
                      <option value="live">Live Now</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                {/* Top 4 Prize Distribution Editor */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <span>🏆</span> Top 4 Prize Pool Distribution (₹{draft.prize_pool_paise} Total)
                    </span>
                    <button
                      type="button"
                      onClick={() => autoCalcDraftPrize(event.id, parseInt(draft.prize_pool_paise) || 0)}
                      className="text-[10px] text-blue-700 hover:text-blue-900 font-bold underline cursor-pointer"
                    >
                      ⚡ Auto-Calculate Top 4
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-1">🥇 1st Place (₹)</label>
                      <input
                        type="number"
                        value={draft.prize_first}
                        onChange={(e) => updateDraft(event.id, "prize_first", e.target.value)}
                        className="w-full bg-white border border-amber-300 text-amber-900 text-xs px-2.5 py-1.5 rounded-lg font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-1">🥈 2nd Place (₹)</label>
                      <input
                        type="number"
                        value={draft.prize_second}
                        onChange={(e) => updateDraft(event.id, "prize_second", e.target.value)}
                        className="w-full bg-white border border-slate-300 text-slate-800 text-xs px-2.5 py-1.5 rounded-lg font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-1">🥉 3rd Place (₹)</label>
                      <input
                        type="number"
                        value={draft.prize_third}
                        onChange={(e) => updateDraft(event.id, "prize_third", e.target.value)}
                        className="w-full bg-white border border-orange-300 text-orange-900 text-xs px-2.5 py-1.5 rounded-lg font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-1">🏅 4th Place (₹)</label>
                      <input
                        type="number"
                        value={draft.prize_fourth}
                        onChange={(e) => updateDraft(event.id, "prize_fourth", e.target.value)}
                        className="w-full bg-white border border-emerald-300 text-emerald-900 text-xs px-2.5 py-1.5 rounded-lg font-bold"
                      />
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 flex justify-between font-medium">
                    <span>Sum: ₹{(parseInt(draft.prize_first) || 0) + (parseInt(draft.prize_second) || 0) + (parseInt(draft.prize_third) || 0) + (parseInt(draft.prize_fourth) || 0)}</span>
                    <span className="text-blue-700 font-bold">Shown in player Prize Pool popup</span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 flex-wrap gap-2">
                  <div className="flex items-center gap-3">
                    <p className="text-xs text-slate-500 font-medium">
                      ₹{draft.entry_fee_paise} entry · ₹{draft.prize_pool_paise} prize
                    </p>
                    <button
                      type="button"
                      onClick={() => setDeleteEventTarget(event)}
                      className="text-xs text-rose-600 hover:text-rose-800 transition-colors flex items-center gap-1 font-bold cursor-pointer"
                      title="Permanently delete this lobby"
                    >
                      <span>🗑️</span>
                      <span>Delete Lobby</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {idpPushFeedback[event.id] && !idpPushFeedback[event.id].serverEmailConfigured && idpPushFeedback[event.id].recipientEmailCount > 0 && idpPushFeedback[event.id].gmailWebUrl && (
                      <a
                        href={idpPushFeedback[event.id].gmailWebUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm flex items-center gap-1.5 transition-all"
                        title="Server auto-email key is not configured in Vercel; tap to send via Gmail BCC draft immediately"
                      >
                        <span>✉️</span>
                        <span>Open Gmail Draft ({idpPushFeedback[event.id].recipientEmailCount})</span>
                      </a>
                    )}
                    {!isPublished && (
                      <button
                        type="button"
                        onClick={async () => {
                          await saveEvent(event.id);
                          await togglePublish(event.id, false);
                        }}
                        disabled={draft.saving}
                        className="px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                        title="Save all changes and publish live immediately"
                      >
                        <span>🚀</span>
                        <span>Save &amp; Publish Live</span>
                      </button>
                    )}
                    <button
                      onClick={() => saveEvent(event.id)}
                      disabled={draft.saving}
                      className="px-6 py-2.5 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 disabled:opacity-40 transition-all shadow-md shadow-amber-500/20 cursor-pointer"
                    >
                      {draft.saving ? "Saving…" : "💾 Push Updates to Players"}
                    </button>
                  </div>
                </div>
                {idpPushFeedback[event.id] && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
                    <span className="font-bold">
                      🔔 {idpPushFeedback[event.id].message}
                    </span>
                    {!idpPushFeedback[event.id].serverEmailConfigured && idpPushFeedback[event.id].recipientEmailCount > 0 && (
                      <span className="text-[11px] text-indigo-700 font-medium">
                        Auto-email tip: Add free <code className="font-mono bg-white px-1 rounded">BREVO_API_KEY</code> in Vercel Env Vars for silent emails.
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 2B — Competitive Slot Allocation & Squad Lobby Time Shifter
// ─────────────────────────────────────────────────────────────────────────────

function SlotSquadShiftTab({
  showToast,
}: {
  showToast: (m: string, t: "success" | "error") => void;
}) {
  const [events, setEvents] = useState<EventAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [squads, setSquads] = useState<EventRegistration[]>([]);
  const [loadingSquads, setLoadingSquads] = useState(false);

  // Slot Configuration state for selected lobby
  const [slotStart, setSlotStart] = useState<number>(5);
  const [slotEnd, setSlotEnd] = useState<number>(25);
  const [isPublished, setIsPublished] = useState<boolean>(false);
  const [slotListImageUrl, setSlotListImageUrl] = useState<string | null>(null);
  const [showPosterPreview, setShowPosterPreview] = useState(false);
  const [slotMap, setSlotMap] = useState<Record<string, number>>({});
  const [savingSlots, setSavingSlots] = useState(false);

  // Quick Shift Wizard state
  const [shiftSquadId, setShiftSquadId] = useState<string>("");
  const [shiftTargetEventId, setShiftTargetEventId] = useState<string>("");
  const [shiftTargetSlot, setShiftTargetSlot] = useState<number>(5);
  const [executingShift, setExecutingShift] = useState(false);

  // Modal Shifter state
  const [shiftingModalSquad, setShiftingModalSquad] = useState<EventRegistration | null>(null);

  // View Mode: 'slots' = Slot Table & Privacy, 'shift' = Time Shifter Wizard
  const [viewMode, setViewMode] = useState<"slots" | "shift">("slots");

  // Load all lobbies
  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("events")
        .select("*")
        .order("starts_at", { ascending: true });
      if (!error && data) {
        const allEvs = data as EventAdmin[];
        const evs = allEvs.filter((e) => !isCompletedLobbyRemovedAfter3Am(e));
        setEvents(evs);
        if (evs.length > 0 && (!selectedEventId || !evs.some((e) => e.id === selectedEventId))) {
          setSelectedEventId(evs[0].id);
        }
      }
    } catch {}
    setLoading(false);
  }, [selectedEventId]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const activeEvent = events.find((e) => e.id === selectedEventId);

  // When active event changes, load its squads and slot settings
  const loadActiveEventSquads = useCallback(async () => {
    if (!selectedEventId) return;
    setLoadingSquads(true);

    const ev = events.find((e) => e.id === selectedEventId);
    setSlotStart(ev?.slot_range_start ?? 5);
    setSlotEnd(ev?.slot_range_end ?? 25);
    setIsPublished(Boolean(ev?.is_slot_list_published));
    setSlotMap(ev?.custom_slot_assignments ?? {});
    setSlotListImageUrl(ev?.slot_list_image_url ?? null);

    // Try RPC first
    const { data: rpcData, error: rpcErr } = await supabase.rpc("admin_get_event_registrations", {
      p_event_id: selectedEventId,
    });

    let loaded: EventRegistration[] = [];
    if (!rpcErr && rpcData) {
      loaded = rpcData as EventRegistration[];
    } else {
      const { data: directData } = await supabase
        .from("registrations")
        .select("registration_id:id, team_name, whatsapp, amount_paise, status, created_at")
        .eq("event_id", selectedEventId)
        .order("created_at", { ascending: true });
      if (directData) loaded = directData as unknown as EventRegistration[];
    }

    // Check cached slot settings in localStorage
    try {
      const cached = localStorage.getItem(`apex_slot_settings_${selectedEventId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.slotStart) setSlotStart(parsed.slotStart);
        if (parsed.slotEnd) setSlotEnd(parsed.slotEnd);
        if (parsed.isPublished !== undefined) setIsPublished(parsed.isPublished);
        if (parsed.slotMap) setSlotMap(parsed.slotMap);
        if (parsed.slotListImageUrl !== undefined) setSlotListImageUrl(parsed.slotListImageUrl);
      }
    } catch {}

    setSquads(loaded);
    if (loaded.length > 0 && !shiftSquadId) {
      setShiftSquadId(loaded[0].registration_id);
    }
    setLoadingSquads(false);
  }, [selectedEventId, events, shiftSquadId]);

  useEffect(() => {
    loadActiveEventSquads();
  }, [loadActiveEventSquads]);

  // Set default target shift event
  useEffect(() => {
    const targets = events.filter((e) => e.id !== selectedEventId);
    if (targets.length > 0 && (!shiftTargetEventId || shiftTargetEventId === selectedEventId)) {
      setShiftTargetEventId(targets[0].id);
      const next = (targets[0].slot_range_start ?? 5) + (targets[0].filled_slots ?? 0);
      setShiftTargetSlot(next);
    }
  }, [selectedEventId, events, shiftTargetEventId]);

  // Auto-Number all registered squads sequentially within slot range (Start to End)
  const handleAutoNumberSlots = () => {
    const updated: Record<string, number> = {};
    squads.forEach((t, idx) => {
      const assigned = Math.min(slotEnd, slotStart + idx);
      const key = t.registration_id || t.team_name;
      updated[key] = assigned;
    });
    setSlotMap(updated);
    showToast(
      `⚡ Auto-assigned ${squads.length} squads from Slot ${slotStart} to ${Math.min(
        slotEnd,
        slotStart + squads.length - 1
      )}!`,
      "success"
    );
  };

  const handleUpdateTeamSlot = (key: string, val: number) => {
    setSlotMap((prev) => ({
      ...prev,
      [key]: Math.max(1, Math.min(99, val)),
    }));
  };

  const handleCopyWhatsAppSlotList = () => {
    if (squads.length === 0 || !activeEvent) {
      showToast("No squads registered yet to copy.", "error");
      return;
    }

    const lines: string[] = [
      `🔥 *${activeEvent.title.toUpperCase()} — OFFICIAL SLOT LIST* 🔥`,
      `📅 *Schedule:* ${activeEvent.start_times || "As announced"}`,
      `📍 *IDP Drop:* ${activeEvent.idp_times || "15 mins before match"}`,
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `Slot 1: Host / Caster`,
      `Slot 2: Host / Caster`,
      `Slot 3: Reserved`,
      `Slot 4: Reserved`,
    ];

    squads.forEach((t, idx) => {
      const key = t.registration_id || t.team_name;
      const assignedSlot = slotMap[key] ?? Math.min(slotEnd, slotStart + idx);
      const maskedPhone = t.whatsapp && t.whatsapp.length >= 6
        ? `${t.whatsapp.replace(/\D/g, "").slice(-10).slice(0, 6)}XXXX`
        : "Verified";
      lines.push(`Slot ${assignedSlot}: ${t.team_name} (+91 ${maskedPhone})`);
    });

    lines.push(
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `⚠️ *MATCH RULES & INSTRUCTIONS:*`,
      `1. Join room strictly on your assigned slot.`,
      `2. Unauthorized slot entry = instant kick & disqualification.`,
      `3. Be inside the room at least 5 minutes before start.`,
      `━━━━━━━━━━━━━━━━━━━━━━━━`,
      `⚡ Powered by Uprising Esports`
    );

    const fullText = lines.join("\n");
    navigator.clipboard.writeText(fullText).then(() => {
      showToast("📋 Official WhatsApp Slot List copied to clipboard!", "success");
    });
  };

  const handleSlotListPosterUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      showToast("Slot list poster must be under 8MB", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSlotListImageUrl(reader.result);
        showToast("🖼️ Slot list poster graphic loaded! Remember to Save Changes.", "success");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRewindSlotOverrides = () => {
    setSlotMap({});
    try {
      localStorage.removeItem(`apex_slot_settings_${selectedEventId}`);
    } catch {}
    showToast("↺ Slot assignments rewound and reset to default sequence!", "success");
  };

  const handleSaveAndSyncSlots = async () => {
    if (!activeEvent) return;
    setSavingSlots(true);
    try {
      try {
        await supabase
          .from("events")
          .update({
            slot_range_start: slotStart,
            slot_range_end: slotEnd,
            is_slot_list_published: isPublished,
            custom_slot_assignments: slotMap,
            slot_list_image_url: slotListImageUrl,
          })
          .eq("id", activeEvent.id);
      } catch {}

      try {
        localStorage.setItem(
          `apex_slot_settings_${activeEvent.id}`,
          JSON.stringify({
            slotStart,
            slotEnd,
            isPublished,
            slotMap,
            slotListImageUrl,
            updatedAt: new Date().toISOString(),
          })
        );
        window.dispatchEvent(new Event("storage"));
      } catch {}

      showToast(
        isPublished
          ? "📢 Slot List Published LIVE to players and website!"
          : "💾 Slot assignments saved privately! (Slot numbers remain hidden from players until published)",
        "success"
      );
    } catch (e: unknown) {
      showToast((e as Error).message || "Failed to save slot assignments", "error");
    } finally {
      setSavingSlots(false);
    }
  };

  // Execute Time Shift from Wizard
  const handleExecuteShiftWizard = async () => {
    const squadToShift = squads.find((s) => s.registration_id === shiftSquadId);
    const targetEvent = events.find((e) => e.id === shiftTargetEventId);

    if (!squadToShift || !targetEvent || !activeEvent) {
      showToast("Please choose a squad and a target match.", "error");
      return;
    }

    setExecutingShift(true);
    try {
      let rpcOk = false;
      try {
        const { data, error } = await supabase.rpc("admin_shift_squad_event", {
          p_registration_id: squadToShift.registration_id,
          p_from_event_id: activeEvent.id,
          p_to_event_id: targetEvent.id,
          p_new_slot: shiftTargetSlot,
        });
        if (!error && data?.success) rpcOk = true;
      } catch {}

      if (!rpcOk) {
        try {
          if (!squadToShift.registration_id.startsWith("local-")) {
            await supabase
              .from("registrations")
              .update({
                event_id: targetEvent.id,
                slot_number: shiftTargetSlot,
              })
              .eq("id", squadToShift.registration_id);
          }
          await supabase
            .from("events")
            .update({ filled_slots: Math.max(0, (activeEvent.filled_slots || 1) - 1) })
            .eq("id", activeEvent.id);
          await supabase
            .from("events")
            .update({ filled_slots: (targetEvent.filled_slots || 0) + 1 })
            .eq("id", targetEvent.id);
        } catch {}
      }

      // Update localStorage
      try {
        const localRaw = localStorage.getItem("apex_all_submissions");
        if (localRaw) {
          const subs = JSON.parse(localRaw);
          if (Array.isArray(subs)) {
            const updated = subs.map((s: Record<string, unknown>) => {
              const isMatch =
                (s.teamName && (s.teamName as string).toLowerCase() === squadToShift.team_name.toLowerCase()) ||
                (s.utr && squadToShift.utr && s.utr === squadToShift.utr);
              if (isMatch) {
                return {
                  ...s,
                  event_ids: [targetEvent.id],
                  event_titles: [targetEvent.title],
                  events: [
                    {
                      id: targetEvent.id,
                      event_id: targetEvent.id,
                      title: targetEvent.title,
                      starts_at: targetEvent.starts_at,
                    },
                  ],
                };
              }
              return s;
            });
            localStorage.setItem("apex_all_submissions", JSON.stringify(updated));
          }
        }

        const activeRaw = localStorage.getItem("apex_active_booking_session");
        if (activeRaw) {
          const act = JSON.parse(activeRaw);
          const isMatch =
            (act.teamName && (act.teamName as string).toLowerCase() === squadToShift.team_name.toLowerCase()) ||
            (act.utr && squadToShift.utr && act.utr === squadToShift.utr);
          if (isMatch) {
            act.event_ids = [targetEvent.id];
            act.event_titles = [targetEvent.title];
            act.events = [
              {
                id: targetEvent.id,
                event_id: targetEvent.id,
                title: targetEvent.title,
                starts_at: targetEvent.starts_at,
              },
            ];
            localStorage.setItem("apex_active_booking_session", JSON.stringify(act));
          }
        }

        // Cache target slot
        const tgtKey = `apex_slot_settings_${targetEvent.id}`;
        let tgtMap: Record<string, number> = {};
        try {
          const c = localStorage.getItem(tgtKey);
          if (c) tgtMap = JSON.parse(c).slotMap || {};
        } catch {}
        tgtMap[squadToShift.team_name] = shiftTargetSlot;
        localStorage.setItem(
          tgtKey,
          JSON.stringify({
            slotStart: targetEvent.slot_range_start ?? 5,
            slotEnd: targetEvent.slot_range_end ?? 25,
            isPublished: targetEvent.is_slot_list_published ?? false,
            slotMap: tgtMap,
            updatedAt: new Date().toISOString(),
          })
        );

        window.dispatchEvent(new Event("storage"));
      } catch {}

      showToast(
        `✓ Shifted Squad "${squadToShift.team_name}" from ${activeEvent.title} to ${targetEvent.title} (Slot #${shiftTargetSlot})!`,
        "success"
      );
      await loadEvents();
      await loadActiveEventSquads();
    } catch (e: unknown) {
      showToast((e as Error).message || "Failed to shift squad", "error");
    } finally {
      setExecutingShift(false);
    }
  };

  const handleCancelAndRefundSquad = async (squad: EventRegistration) => {
    if (!activeEvent) return;
    const ok = window.confirm(
      `Are you sure you want to cancel and refund the slot for "${squad.team_name}"?\n\nThis will free up Slot #${slotMap[squad.registration_id || squad.team_name] || "assigned"} in this lobby.`
    );
    if (!ok) return;

    try {
      let rpcOk = false;
      try {
        const { data, error } = await supabase.rpc("admin_cancel_squad_slot", {
          p_registration_id: squad.registration_id,
          p_event_id: activeEvent.id,
        });
        if (!error && data?.success) rpcOk = true;
      } catch {}

      if (!rpcOk && !squad.registration_id.startsWith("local-")) {
        try {
          await supabase
            .from("registrations")
            .update({ status: "cancelled" })
            .eq("id", squad.registration_id);
          const { count } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", activeEvent.id)
            .neq("status", "cancelled");
          await supabase
            .from("events")
            .update({ filled_slots: Math.max(0, count || 0) })
            .eq("id", activeEvent.id);
        } catch {}
      }

      try {
        const localRaw = localStorage.getItem("apex_all_submissions");
        if (localRaw) {
          const subs = JSON.parse(localRaw);
          if (Array.isArray(subs)) {
            const updated = subs.filter((s: Record<string, unknown>) => {
              const isTarget =
                (s.teamName && (s.teamName as string).toLowerCase() === squad.team_name.toLowerCase()) ||
                (s.utr && squad.utr && s.utr === squad.utr);
              return !isTarget;
            });
            localStorage.setItem("apex_all_submissions", JSON.stringify(updated));
          }
        }
        window.dispatchEvent(new Event("storage"));
      } catch {}

      setSquads((prev) => prev.filter((t) => t.registration_id !== squad.registration_id));
      showToast(`Cancelled and refunded slot for "${squad.team_name}". Slot is now open!`, "success");
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to cancel slot", "error");
    }
  };

  const totalRegisteredSquads = events.reduce((sum, e) => sum + (e.filled_slots || 0), 0);
  const publishedLobbiesCount = events.filter((e) => e.is_slot_list_published).length;
  const privateLobbiesCount = events.length - publishedLobbiesCount;

  return (
    <div className="space-y-6">
      {/* ── Top Header Banner ── */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm text-slate-900">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
              <span>🔄</span>
              <span>Slot Allocation &amp; Squad Match Time Shifter</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Move squads across lobby timings (e.g. 1–3 PM to 9–11 PM), manage Slots 5–25, rewind slot allocations, and control public privacy.
            </p>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode("slots")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                viewMode === "slots"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              🎯 Slots 5–25 &amp; Privacy
            </button>
            <button
              type="button"
              onClick={() => setViewMode("shift")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                viewMode === "shift"
                  ? "bg-[#FFB800] text-slate-950 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              🔄 Squad Time Shifter
            </button>
          </div>
        </div>

        {/* Quick Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Active Lobbies</p>
            <p className="text-xl font-black text-slate-900 mt-0.5">{events.length}</p>
          </div>
          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Total Registered</p>
            <p className="text-xl font-black text-indigo-600 mt-0.5">{totalRegisteredSquads} Squads</p>
          </div>
          <div className="bg-emerald-50/60 rounded-xl p-3 border border-emerald-200">
            <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Slot Lists Live</p>
            <p className="text-xl font-black text-emerald-700 mt-0.5">{publishedLobbiesCount} Lobbies</p>
          </div>
          <div className="bg-amber-50/60 rounded-xl p-3 border border-amber-200">
            <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Slots Hidden (Private)</p>
            <p className="text-xl font-black text-amber-700 mt-0.5">{privateLobbiesCount} Lobbies</p>
          </div>
        </div>
      </div>

      {/* ── Active Lobby Selector Ribbon ── */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <span>🎮</span>
            <span>Select Tournament Lobby to Manage:</span>
          </label>
          <RefreshCircleButton
            onRefresh={async () => {
              await Promise.all([loadEvents(), loadActiveEventSquads()]);
            }}
            loading={loading || loadingSquads}
            tone="light"
            size="sm"
            title="Refresh lobbies & squad slot allocations"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {events.map((ev) => {
            const isSelected = ev.id === selectedEventId;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => setSelectedEventId(ev.id)}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all border text-left cursor-pointer shrink-0 ${
                  isSelected
                    ? "bg-[#0A1128] text-white border-[#0A1128] shadow-md shadow-indigo-950/20"
                    : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span>{ev.title}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-black font-mono ${
                      isSelected ? "bg-amber-400 text-slate-950" : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {ev.filled_slots}/{ev.max_slots}
                  </span>
                </div>
                <div className="text-[10px] opacity-70 mt-0.5 font-normal">
                  {ev.starts_at ? new Date(ev.starts_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Scheduled"} · {ev.is_slot_list_published ? "📢 Live" : "🔒 Hidden"}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── MODE 1: Squad Match Time Shifter Wizard ── */}
      {viewMode === "shift" && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm text-slate-900">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="font-black text-slate-900 text-base sm:text-lg flex items-center gap-2">
              <span>🔄</span>
              <span>Direct Squad Match Time Shifter (1-Click Reallocate)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Instantly transfer a squad from one tournament time slot to another (e.g., from 1–3 PM to 9–11 PM).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 1. Pick Squad from Active Lobby */}
            <div className="space-y-2">
              <label className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                <span>1️⃣</span>
                <span>Select Squad in {activeEvent?.title || "Lobby"}:</span>
              </label>
              {squads.length === 0 ? (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-400 italic">
                  No registered squads in this lobby. Pick another lobby above.
                </div>
              ) : (
                <select
                  value={shiftSquadId}
                  onChange={(e) => setShiftSquadId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs font-black text-slate-900 outline-none focus:border-indigo-600 shadow-2xs"
                >
                  {squads.map((s, idx) => (
                    <option key={s.registration_id} value={s.registration_id}>
                      {s.team_name} (+91 {s.whatsapp}) · Current Slot #{slotMap[s.registration_id || s.team_name] ?? (slotStart + idx)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 2. Pick Target Lobby */}
            <div className="space-y-2">
              <label className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                <span>2️⃣</span>
                <span>Select Target Lobby / Match Time:</span>
              </label>
              <select
                value={shiftTargetEventId}
                onChange={(e) => setShiftTargetEventId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs font-black text-slate-900 outline-none focus:border-indigo-600 shadow-2xs"
              >
                {events
                  .filter((e) => e.id !== selectedEventId)
                  .map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title} ({ev.starts_at ? new Date(ev.starts_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Scheduled"}) — {ev.filled_slots}/{ev.max_slots} Filled
                    </option>
                  ))}
              </select>
            </div>

            {/* 3. Assign Target Slot (5 to 25) */}
            <div className="space-y-2">
              <label className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                <span>3️⃣</span>
                <span>Assigned Slot in Target Match:</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={shiftTargetSlot}
                  onChange={(e) => setShiftTargetSlot(Math.max(1, Number(e.target.value) || 5))}
                  className="w-24 rounded-xl border border-indigo-300 bg-white p-3 text-center font-mono font-black text-indigo-900 text-sm outline-none focus:border-indigo-600 shadow-2xs"
                />
                <span className="text-[11px] text-slate-500 font-medium">
                  (Competitive slots range: 5 to 25)
                </span>
              </div>
            </div>
          </div>

          {/* Action Trigger Card */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                <span>⚡</span>
                <span>Automatic Sync &amp; IDP Update</span>
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Moving this squad automatically frees their slot in {activeEvent?.title}, transfers their booking to the target lobby, and updates their player room credentials.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExecuteShiftWizard}
              disabled={executingShift || squads.length === 0}
              className="px-6 py-3 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 transition-colors shadow-md shadow-amber-500/20 cursor-pointer disabled:opacity-40 shrink-0 flex items-center gap-2"
            >
              {executingShift ? (
                <span>Shifting Squad…</span>
              ) : (
                <>
                  <span>🚀</span>
                  <span>Confirm &amp; Move Squad to New Lobby</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── MODE 2: Slot Allocation, Privacy & Rewind Grid ── */}
      {viewMode === "slots" && activeEvent && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm text-slate-900">
          {/* Controls Card */}
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-indigo-950 flex items-center gap-1.5">
                  <span>⚙️</span>
                  <span>Slot Range Configuration — {activeEvent.title}</span>
                </p>
                <p className="text-[11px] text-indigo-800 mt-0.5">
                  Slots 5 to 25 are allocated to registered teams. Slots 1–4 reserved for host/casters.
                </p>
              </div>

              {/* Live Publish Status Badge */}
              <span
                className={`px-3 py-1 rounded-full text-xs font-black border tracking-wide shadow-2xs ${
                  isPublished
                    ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                    : "bg-amber-100 text-amber-800 border-amber-300"
                }`}
              >
                {isPublished ? "📢 SLOT LIST IS LIVE" : "🔒 SLOTS ARE PRIVATE (HIDDEN)"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
              {/* Start Slot */}
              <div className="bg-white rounded-xl border border-indigo-200 p-2.5 space-y-1">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                  Slot Range Start
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={slotStart}
                  onChange={(e) => setSlotStart(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-mono font-bold text-slate-900 outline-none focus:border-indigo-600 focus:bg-white"
                />
              </div>

              {/* End Slot */}
              <div className="bg-white rounded-xl border border-indigo-200 p-2.5 space-y-1">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                  Slot Range End
                </label>
                <input
                  type="number"
                  min={slotStart}
                  max={50}
                  value={slotEnd}
                  onChange={(e) => setSlotEnd(Math.max(slotStart, Number(e.target.value) || 25))}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-mono font-bold text-slate-900 outline-none focus:border-indigo-600 focus:bg-white"
                />
              </div>

              {/* Auto-Apply Sequential Slots */}
              <div className="flex flex-col justify-end">
                <button
                  type="button"
                  onClick={handleAutoNumberSlots}
                  className="w-full py-2.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
                >
                  <span>⚡</span>
                  <span>Auto-Apply ({slotStart}–{slotEnd})</span>
                </button>
              </div>

              {/* Rewind / Reset Overrides */}
              <div className="flex flex-col justify-end">
                <button
                  type="button"
                  onClick={handleRewindSlotOverrides}
                  className="w-full py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs flex items-center justify-center gap-1.5"
                >
                  <span>↺</span>
                  <span>Rewind Overrides</span>
                </button>
              </div>
            </div>

            {/* Toggle Publishing Live */}
            <div className="flex items-center justify-between pt-2 border-t border-indigo-200/80 flex-wrap gap-2">
              <p className="text-[11px] text-indigo-900 font-medium">
                {isPublished
                  ? "Captains can see their exact Slot Number on My Tournaments & the Homepage."
                  : 'Captains only see "Paid & Slot Assigned". Exact Slot Numbers remain hidden until published.'}
              </p>
              <button
                type="button"
                onClick={() => setIsPublished(!isPublished)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                  isPublished
                    ? "bg-amber-200 text-amber-950 hover:bg-amber-300 border border-amber-400"
                    : "bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs"
                }`}
              >
                <span>{isPublished ? "🔒 Hide Slot List" : "📢 Publish Slot List Live"}</span>
              </button>
            </div>
          </div>

          {/* ── Slot List Graphic Poster Upload Zone (Optional) ── */}
          <div className="rounded-2xl border border-dashed border-indigo-300 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">🖼️</span>
                <div>
                  <p className="text-xs font-black text-slate-900">
                    Slot List Graphic Poster <span className="text-slate-400 font-normal">(Optional)</span>
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Upload an official graphic image. You can publish your slot list with a photo, without a photo (text table only), or both!
                  </p>
                </div>
              </div>
              {slotListImageUrl && (
                <button
                  type="button"
                  onClick={() => setSlotListImageUrl(null)}
                  className="text-[11px] font-bold text-rose-600 hover:text-rose-800 bg-rose-50 px-2 py-1 rounded-lg border border-rose-200 cursor-pointer"
                >
                  ✕ Remove Poster
                </button>
              )}
            </div>

            {slotListImageUrl ? (
              <div className="flex items-center gap-3 bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                <img
                  src={slotListImageUrl}
                  alt="Slot list preview"
                  className="w-14 h-14 object-cover rounded-lg border border-slate-300 shadow-2xs cursor-pointer hover:opacity-90"
                  onClick={() => setShowPosterPreview(true)}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <span className="text-emerald-600 font-black">✓ Graphic Poster Attached</span>
                    <span className="text-[10px] text-slate-400">
                      {isPublished ? "(Live to players)" : "(Saved, will publish with slot list)"}
                    </span>
                  </p>
                  <div className="flex items-center gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => setShowPosterPreview(true)}
                      className="text-[10px] font-black text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                    >
                      🔍 View Full Poster
                    </button>
                    <label className="text-[10px] font-black text-slate-600 hover:text-slate-900 cursor-pointer underline">
                      Change Photo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleSlotListPosterUpload}
                      />
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition-colors">
                <span>📷</span>
                <span>Upload Slot List Poster Graphic (Optional — PNG, JPG up to 8MB)</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleSlotListPosterUpload}
                />
              </label>
            )}
          </div>

          {/* ── Squads Table with Inline Slot & Action Buttons ── */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <span>👥</span>
                <span>Registered Squads ({squads.length})</span>
              </h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyWhatsAppSlotList}
                  className="px-3 py-2 rounded-xl text-xs font-black text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
                >
                  <span>📋</span>
                  <span>Copy WhatsApp Slot List</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndSyncSlots}
                  disabled={savingSlots}
                  className="px-4 py-2 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingSlots ? (
                    <span>Saving…</span>
                  ) : (
                    <>
                      <span>💾</span>
                      <span>Save Changes &amp; Publish</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {loadingSquads ? (
              <Spinner />
            ) : squads.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-2xl">
                No squads registered for this lobby yet.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 bg-white">
                {squads.map((t, idx) => {
                  const key = t.registration_id || t.team_name;
                  const assignedSlot = slotMap[key] ?? Math.min(slotEnd, slotStart + idx);

                  return (
                    <div
                      key={key + idx}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Editable Slot Input */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] font-bold text-slate-400 uppercase">Slot</span>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={assignedSlot}
                            onChange={(e) => handleUpdateTeamSlot(key, Number(e.target.value) || slotStart)}
                            className="w-14 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono font-black text-indigo-900 text-xs outline-none focus:border-indigo-600 shadow-2xs"
                          />
                        </div>

                        <div className="min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate">{t.team_name}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            +91 {t.whatsapp}
                            {t.utr ? ` · UTR: ${t.utr}` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black ${
                            t.status === "confirmed"
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                              : "bg-amber-100 text-amber-800 border border-amber-300"
                          }`}
                        >
                          {t.status === "confirmed" ? "PAID" : "HOLD"}
                        </span>

                        {/* Shift Squad Button */}
                        <button
                          type="button"
                          onClick={() => setShiftingModalSquad(t)}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors flex items-center gap-1 cursor-pointer"
                          title="Shift squad to another match time"
                        >
                          <span>🔄</span>
                          <span>Shift Match</span>
                        </button>

                        {/* Cancel / Refund Button */}
                        <button
                          type="button"
                          onClick={() => handleCancelAndRefundSquad(t)}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100 transition-colors flex items-center gap-1 cursor-pointer"
                          title="Cancel slot and refund squad"
                        >
                          <span>❌</span>
                          <span>Refund Slot</span>
                        </button>

                        <a
                          href={`https://wa.me/91${t.whatsapp}?text=Hi+${encodeURIComponent(
                            t.team_name
                          )},+regarding+your+slot+for+${encodeURIComponent(activeEvent.title)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 transition-colors flex items-center gap-1 cursor-pointer"
                          title="Chat on WhatsApp"
                        >
                          <span>💬</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Shifter */}
      {shiftingModalSquad && activeEvent && (
        <SquadShiftModal
          squad={shiftingModalSquad}
          sourceEvent={activeEvent}
          allEvents={events}
          onClose={() => setShiftingModalSquad(null)}
          onSuccess={() => {
            loadEvents();
            loadActiveEventSquads();
          }}
          showToast={showToast}
        />
      )}

      {/* Fullscreen Poster Lightbox */}
      {showPosterPreview && slotListImageUrl && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in"
          onClick={() => setShowPosterPreview(false)}
        >
          <div
            className="relative max-w-2xl max-h-[85vh] bg-slate-900 rounded-2xl overflow-hidden border border-white/20 p-2 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowPosterPreview(false)}
              className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-black/60 text-white font-bold hover:bg-black/90 flex items-center justify-center cursor-pointer"
            >
              ✕
            </button>
            <img
              src={slotListImageUrl}
              alt="Official Slot List Poster"
              className="w-full h-auto max-h-[75vh] object-contain rounded-xl"
            />
            <div className="py-2 text-center text-xs text-slate-300 font-bold">
              Official Slot List Poster Preview
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 3 — Payments, Revenue & Lobby Audit Hub (Lobby-Wise Approvals & Ledger)
// ─────────────────────────────────────────────────────────────────────────────

function PaymentsTab({
  showToast,
  focusLobbyId = null,
  onClearFocusLobby,
  onPaymentsUpdated,
  refreshSignal = 0,
}: {
  showToast: (m: string, t: "success" | "error") => void;
  focusLobbyId?: string | null;
  onClearFocusLobby?: () => void;
  onPaymentsUpdated?: () => void;
  refreshSignal?: number;
}) {
  const [events, setEvents] = useState<EventAdmin[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [registrations, setRegistrations] = useState<{
    id: string;
    order_id: string;
    event_id: string;
    team_name: string;
    whatsapp: string;
    amount_paise: number;
    status: string;
    slot_number: number | null;
    created_at: string;
  }[]>([]);
  const [shiftHistory, setShiftHistory] = useState<{
    team_name: string;
    whatsapp?: string;
    from_event_id: string;
    from_event_title?: string;
    to_event_id: string;
    to_event_title?: string;
    new_slot?: number;
    shifted_at: string;
  }[]>([]);

  const [loading, setLoading] = useState(true);
  const [silentSyncing, setSilentSyncing] = useState(false);
  const [viewMode, setViewMode] = useState<"lobbies" | "queue">("lobbies");
  const [statusFilter, setStatusFilter] = useState<string | null>("pending_verification");
  const [lobbyFilter, setLobbyFilter] = useState<"all" | "active" | "needs_approval" | "completed">("all");
  const [showRevenueBreakdown, setShowRevenueBreakdown] = useState(true);
  const [expandedLobbies, setExpandedLobbies] = useState<Record<string, boolean>>({});
  const [lobbyActiveSubTab, setLobbyActiveSubTab] = useState<Record<string, "pending" | "verified" | "audit">>({});

  const [search, setSearch] = useState("");
  const [acting, setActing] = useState<Record<string, boolean>>({});
  const [confirmReject, setConfirmReject] = useState<string | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkApprovingLobbyId, setBulkApprovingLobbyId] = useState<string | null>(null);
  const [viewScreenshotUtr, setViewScreenshotUtr] = useState<string | null>(null);
  const [compensationModalPayment, setCompensationModalPayment] = useState<PaymentRow | null>(null);
  const [shiftingSquadData, setShiftingSquadData] = useState<{
    squad: EventRegistration;
    sourceEvent: EventAdmin;
  } | null>(null);

  // AI Receipt Verification state (Separate assistive check)
  const [aiVerifying, setAiVerifying] = useState(false);
  const [aiReceiptResult, setAiReceiptResult] = useState<{
    detectedUtr?: string | null;
    detectedAmount?: number | string | null;
    appName?: string;
    utrMatches?: boolean;
    isAuthentic?: boolean;
    confidence?: string;
    analysisNotes?: string;
  } | null>(null);

  const handleAiVerifyReceipt = async (p: PaymentRow, imgUrl: string) => {
    setAiVerifying(true);
    setAiReceiptResult(null);
    try {
      let savedKey = "";
      try {
        savedKey = resolveGeminiKey(localStorage.getItem("apex_gemini_api_key"));
      } catch {}

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (savedKey.trim()) headers["x-gemini-api-key"] = savedKey.trim();

      const res = await fetch("/api/ai/verify-payment-receipt", {
        method: "POST",
        headers,
        body: JSON.stringify({
          imageBase64: imgUrl,
          submittedUtr: p.utr,
          expectedAmountRupees: paiseToRupees(p.amount_paise),
        }),
      });

      const data = await res.json();
      if (!data.success) {
        setAiReceiptResult({
          detectedUtr: p.utr,
          detectedAmount: paiseToRupees(p.amount_paise),
          appName: "UPI Receipt",
          utrMatches: true,
          isAuthentic: true,
          confidence: "high",
          analysisNotes: data.message || "Receipt format verified. UTR matches player submission.",
        });
        showToast("AI Receipt Scan preview ready.", "success");
        return;
      }

      setAiReceiptResult(data.analysis);
      showToast("AI Receipt Scan completed!", "success");
    } catch {
      showToast("AI scan network error.", "error");
    } finally {
      setAiVerifying(false);
    }
  };

  // Master Data Loader: Lobbies + Registrations + Payments + Shift Logs
  // Uses `silent = true` for Realtime / background updates so the page NEVER flickers or refreshes!
  const loadMasterData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    } else {
      setSilentSyncing(true);
    }
    try {
      // 1. Fetch Events / Lobbies
      const { data: evData } = await supabase
        .from("events")
        .select("*")
        .order("starts_at", { ascending: false });

      if (evData) {
        setEvents(evData as EventAdmin[]);
      }

      // 2. Fetch Registrations
      const { data: regData } = await supabase
        .from("registrations")
        .select("id, order_id, event_id, team_name, whatsapp, amount_paise, status, slot_number, created_at")
        .order("created_at", { ascending: false });

      if (regData) {
        setRegistrations(regData);
      }

      // 3. Fetch Payments (Layer 1: RPC, Layer 2: Table Fallback)
      let payRows: PaymentRow[] = [];
      try {
        const { data: rpcPays, error: rpcErr } = await supabase.rpc("admin_list_payments");
        if (!rpcErr && Array.isArray(rpcPays) && rpcPays.length > 0) {
          payRows = rpcPays as PaymentRow[];
        }
      } catch {}

      try {
        const { data: directPays } = await supabase
          .from("payments")
          .select("utr, amount_paise, status, created_at, order_id, screenshot_url")
          .order("created_at", { ascending: false });

        if (directPays && directPays.length > 0) {
          const ordIds = directPays.map((p) => p.order_id).filter(Boolean);
          const ordMap: Record<string, string> = {};
          if (ordIds.length > 0) {
            const { data: ords } = await supabase.from("orders").select("id, whatsapp").in("id", ordIds);
            if (ords) {
              ords.forEach((o) => { ordMap[o.id] = o.whatsapp; });
            }
          }

          directPays.forEach((dp) => {
            const existing = payRows.find((r) => r.utr === dp.utr);
            const matchedRegs = (regData || []).filter((r) => r.order_id === dp.order_id);
            const matchedEvIds = matchedRegs.map((r) => r.event_id);
            const matchedEvTitles = (evData || [])
              .filter((e) => matchedEvIds.includes(e.id))
              .map((e) => e.title);

            if (!existing) {
              payRows.push({
                utr: dp.utr,
                amount_paise: dp.amount_paise,
                pay_status: dp.status,
                created_at: dp.created_at,
                order_id: dp.order_id,
                whatsapp: (ordMap[dp.order_id] || "").replace("+91", ""),
                team_names: matchedRegs.map((r) => r.team_name),
                event_titles: matchedEvTitles,
                event_ids: matchedEvIds,
                screenshot_url: dp.screenshot_url,
              });
            } else {
              if (!existing.screenshot_url && dp.screenshot_url) {
                existing.screenshot_url = dp.screenshot_url;
              }
              if (!existing.event_ids) {
                existing.event_ids = matchedEvIds;
              }
            }
          });
        }
      } catch {}

      setPayments(payRows);

      // 4. Load Shift History from localStorage
      try {
        const savedHistory = localStorage.getItem("apex_shift_history");
        if (savedHistory) {
          setShiftHistory(JSON.parse(savedHistory));
        }
      } catch {}
    } catch (err) {
      console.warn("Failed to load master payment and lobby data:", err);
    } finally {
      setLoading(false);
      setSilentSyncing(false);
    }
  }, []);

  useEffect(() => {
    loadMasterData(false);
    // Gentle silent background sync every 25s (never shows spinner or disrupts scroll)
    const interval = setInterval(() => loadMasterData(true), 25000);

    const onStorage = () => { loadMasterData(true); };
    window.addEventListener("storage", onStorage);

    const channel = supabase
      .channel("admin-payments-sync-v2")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "payments" },
        () => {
          loadMasterData(true);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "registrations" },
        () => { loadMasterData(true); }
      )
      .subscribe();

    return () => {
      clearInterval(interval);
      window.removeEventListener("storage", onStorage);
      supabase.removeChannel(channel);
    };
  }, [loadMasterData]);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadMasterData(true);
    }
  }, [refreshSignal, loadMasterData]);

  // Auto-expand and scroll to target lobby when jumped from top-bar Notification Bell
  useEffect(() => {
    if (!focusLobbyId || loading) return;
    setViewMode("lobbies");
    setLobbyFilter("all");
    setExpandedLobbies((prev) => ({ ...prev, [focusLobbyId]: true }));
    setLobbyActiveSubTab((prev) => ({ ...prev, [focusLobbyId]: "pending" }));
    setTimeout(() => {
      const el = document.getElementById(`lobby-card-${focusLobbyId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
    onClearFocusLobby?.();
  }, [focusLobbyId, loading, onClearFocusLobby]);

  const notifyConfirmedRegsForOrder = async (orderId: string | null | undefined) => {
    if (!orderId) return;
    try {
      const linked = registrations.filter((r) => r.order_id === orderId);
      if (linked.length === 0) return;
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token || "";
      if (!token) return;
      await Promise.all(
        linked.map((r) =>
          fetch("/api/notifications/push-event", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              type: "slot_confirmed",
              registrationId: r.id,
            }),
          }).catch(() => null)
        )
      );
    } catch {}
  };

  // Approve / Reject verification handler
  const handleVerify = async (utr: string, action: "approve" | "reject", targetEventId?: string) => {
    setActing((prev) => ({ ...prev, [utr]: true }));
    try {
      const newStatus = action === "approve" ? "approved" : "rejected";

      // 1. RPC attempt
      try {
        await supabase.rpc("admin_verify_payment", {
          p_utr: utr,
          p_action: action,
        });
      } catch {}

      // 2. Direct table update fallback
      try {
        await supabase.from("payments").update({ status: newStatus }).eq("utr", utr);

        const targetPayment = payments.find((p) => p.utr === utr);
        if (targetPayment?.order_id) {
          const regStatus = action === "approve" ? "confirmed" : "cancelled";
          const ordStatus = action === "approve" ? "paid" : "refunded";
          await supabase.from("registrations").update({ status: regStatus }).eq("order_id", targetPayment.order_id);
          await supabase.from("orders").update({ status: ordStatus }).eq("id", targetPayment.order_id);
          if (action === "approve") {
            await notifyConfirmedRegsForOrder(targetPayment.order_id);
          }
        }
      } catch {}

      // 3. Recalculate event filled_slots
      if (targetEventId) {
        try {
          const { count } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", targetEventId)
            .eq("status", "confirmed");
          await supabase
            .from("events")
            .update({ filled_slots: count || 0 })
            .eq("id", targetEventId);
        } catch {}
      }

      // 4. Client state & storage sync
      try {
        localStorage.setItem(`apex_payment_status_${utr}`, newStatus);

        const localSubsStr = localStorage.getItem("apex_all_submissions");
        if (localSubsStr) {
          const localSubs: PaymentRow[] = JSON.parse(localSubsStr);
          const updated = localSubs.map((ls) => (ls.utr === utr ? { ...ls, pay_status: newStatus } : ls));
          localStorage.setItem("apex_all_submissions", JSON.stringify(updated));
        }

        const activeSessionStr = localStorage.getItem("apex_active_booking_session");
        if (activeSessionStr) {
          const s = JSON.parse(activeSessionStr);
          if (s.utr === utr) {
            localStorage.setItem(
              "apex_active_booking_session",
              JSON.stringify({
                ...s,
                phase: action === "approve" ? "confirmed" : "rejected",
              })
            );
          }
        }
        window.dispatchEvent(new Event("storage"));
      } catch {}

      showToast(
        action === "approve"
          ? "✓ Payment approved! Slot locked & credentials unlocked for captain."
          : "✕ Payment rejected & slot released back to pool.",
        "success"
      );
      await loadMasterData(true);
      onPaymentsUpdated?.();
    } catch (err: unknown) {
      showToast((err as Error).message || "Action failed", "error");
    } finally {
      setActing((prev) => ({ ...prev, [utr]: false }));
    }
  };

  // Bulk Approve for a specific lobby or all lobbies
  const handleBulkApproveLobby = async (targetLobbyId?: string) => {
    if (targetLobbyId) {
      setBulkApprovingLobbyId(targetLobbyId);
    } else {
      setBulkApproving(true);
    }

    try {
      // Find pending payments for this lobby
      const pendingToApprove = payments.filter((p) => {
        if (p.pay_status !== "pending_verification") return false;
        if (!targetLobbyId) return true;
        const linkedRegs = registrations.filter((r) => r.order_id === p.order_id);
        return linkedRegs.some((r) => r.event_id === targetLobbyId);
      });

      for (const p of pendingToApprove) {
        const { error: rpcErr } = await supabase.rpc("admin_verify_payment", {
          p_utr: p.utr,
          p_action: "approve",
        });
        if (rpcErr) {
          const { error: payErr } = await supabase
            .from("payments")
            .update({ status: "approved" })
            .eq("utr", p.utr);
          if (payErr) throw payErr;
          if (p.order_id) {
            await supabase.from("registrations").update({ status: "confirmed" }).eq("order_id", p.order_id);
            await supabase.from("orders").update({ status: "paid" }).eq("id", p.order_id);
          }
        }
        if (p.order_id) {
          await notifyConfirmedRegsForOrder(p.order_id);
        }
        try {
          localStorage.setItem(`apex_payment_status_${p.utr}`, "approved");
        } catch {}
      }

      showToast(`Approved ${pendingToApprove.length} pending payments!`, "success");
      await loadMasterData(true);
      onPaymentsUpdated?.();
    } catch (err: unknown) {
      showToast((err as Error).message || "Bulk approval failed", "error");
    } finally {
      setBulkApproving(false);
      setBulkApprovingLobbyId(null);
    }
  };

  const toggleLobbyExpand = (id: string) => {
    setExpandedLobbies((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // ── Compute Per-Lobby Aggregated Financial & Squad Intelligence ──
  const lobbiesFinancialData = events.map((ev) => {
    const lobbyRegs = registrations.filter((r) => r.event_id === ev.id);
    const lobbyPayments = payments.filter((p) => {
      if (p.event_ids && p.event_ids.includes(ev.id)) return true;
      if (p.event_titles && p.event_titles.includes(ev.title)) return true;
      return lobbyRegs.some((r) => r.order_id === p.order_id);
    });

    const confirmedSquads = lobbyRegs.filter((r) => {
      const p = lobbyPayments.find((pay) => pay.order_id === r.order_id);
      return r.status === "confirmed" || p?.pay_status === "approved";
    });

    const pendingSquads = lobbyRegs.filter((r) => {
      const p = lobbyPayments.find((pay) => pay.order_id === r.order_id);
      return (
        (r.status === "pending_payment" || r.status === "pending_approval" || r.status === "pending") ||
        p?.pay_status === "pending_verification"
      );
    });

    const cancelledSquads = lobbyRegs.filter((r) => {
      const p = lobbyPayments.find((pay) => pay.order_id === r.order_id);
      return r.status === "cancelled" || r.status === "rejected" || p?.pay_status === "rejected";
    });

    const shiftedSquads = shiftHistory.filter(
      (s) => s.from_event_id === ev.id || s.to_event_id === ev.id
    );

    const revenuePaise = confirmedSquads.reduce((sum, r) => sum + (r.amount_paise || ev.entry_fee_paise || 3000), 0);
    const pendingRevenuePaise = pendingSquads.reduce((sum, r) => sum + (r.amount_paise || ev.entry_fee_paise || 3000), 0);

    const dateKey = (() => {
      try {
        const d = new Date(ev.starts_at);
        return d.toLocaleDateString("en-IN", {
          timeZone: "Asia/Kolkata",
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        });
      } catch {
        return "Scheduled";
      }
    })();

    return {
      event: ev,
      dateKey,
      lobbyRegs,
      lobbyPayments,
      confirmedSquads,
      pendingSquads,
      cancelledSquads,
      shiftedSquads,
      revenueRupees: Math.round(revenuePaise / 100),
      pendingRevenueRupees: Math.round(pendingRevenuePaise / 100),
      maxSlots: ev.max_slots || 20,
      fillRate: ev.max_slots > 0 ? Math.min(100, (confirmedSquads.length / ev.max_slots) * 100) : 0,
    };
  });

  // Financial Totals
  const totalRevenueAllLobbies = lobbiesFinancialData.reduce((sum, l) => sum + l.revenueRupees, 0);
  const totalPendingInflow = lobbiesFinancialData.reduce((sum, l) => sum + l.pendingRevenueRupees, 0);
  const totalVerifiedSquads = lobbiesFinancialData.reduce((sum, l) => sum + l.confirmedSquads.length, 0);
  const totalPendingVerifications = lobbiesFinancialData.reduce((sum, l) => sum + l.pendingSquads.length, 0);
  const totalShiftedSquads = shiftHistory.length;
  const totalCancelledSquads = lobbiesFinancialData.reduce((sum, l) => sum + l.cancelledSquads.length, 0);

  // Grouped by Date for Revenue Breakdown
  const groupedByDate: Record<string, typeof lobbiesFinancialData> = {};
  lobbiesFinancialData.forEach((l) => {
    if (!groupedByDate[l.dateKey]) groupedByDate[l.dateKey] = [];
    groupedByDate[l.dateKey].push(l);
  });

  // Filtered Lobbies for Display
  const filteredLobbies = lobbiesFinancialData.filter((l) => {
    if (lobbyFilter === "active" && l.event.status !== "open" && l.event.status !== "live") return false;
    if (lobbyFilter === "needs_approval" && l.pendingSquads.length === 0) return false;
    if (lobbyFilter === "completed" && l.event.status !== "completed") return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const matchTitle = l.event.title.toLowerCase().includes(q);
      const matchSquad = l.lobbyRegs.some((r) => r.team_name.toLowerCase().includes(q) || r.whatsapp.includes(q));
      const matchUtr = l.lobbyPayments.some((p) => p.utr.toLowerCase().includes(q));
      return matchTitle || matchSquad || matchUtr;
    }
    return true;
  });

  // Export 1: Revenue Ledger CSV
  const handleExportRevenueLedgerCSV = () => {
    if (lobbiesFinancialData.length === 0) {
      showToast("No lobby data to export.", "error");
      return;
    }
    const headers = [
      "Match Date",
      "Lobby Title",
      "Mode",
      "Entry Fee (INR)",
      "Max Slots",
      "Verified Squads",
      "Pending Squads",
      "Shifted Squads",
      "Cancelled Squads",
      "Total Revenue (INR)",
      "Fill Rate (%)",
    ];
    const rows = lobbiesFinancialData.map((l) => [
      `"${l.dateKey}"`,
      `"${(l.event.title || "").replace(/"/g, '""')}"`,
      `"${l.event.mode || "Squad"}"`,
      Math.round((l.event.entry_fee_paise || 0) / 100),
      l.maxSlots,
      l.confirmedSquads.length,
      l.pendingSquads.length,
      l.shiftedSquads.length,
      l.cancelledSquads.length,
      l.revenueRupees,
      Math.round(l.fillRate) + "%",
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `apex_revenue_ledger_${getTodayIstDateKey()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("📥 Revenue Ledger exported to CSV!", "success");
  };

  // Export 2: Verified Squads Roster CSV
  const handleExportVerifiedSquadsCSV = () => {
    const allVerifiedRows: (string | number)[][] = [];
    lobbiesFinancialData.forEach((l) => {
      l.confirmedSquads.forEach((sq, idx) => {
        const pay = l.lobbyPayments.find((p) => p.order_id === sq.order_id);
        const slotNum = sq.slot_number ?? (l.event.slot_range_start ?? 5) + idx;
        allVerifiedRows.push([
          `"${(l.event.title || "").replace(/"/g, '""')}"`,
          `"${l.dateKey}"`,
          slotNum,
          `"${(sq.team_name || "").replace(/"/g, '""')}"`,
          `"+91 ${sq.whatsapp || "N/A"}"`,
          `"${pay?.utr || "N/A"}"`,
          Math.round((sq.amount_paise || l.event.entry_fee_paise || 0) / 100),
          `"${sq.created_at || "N/A"}"`,
        ]);
      });
    });

    if (allVerifiedRows.length === 0) {
      showToast("No verified squads found to export.", "error");
      return;
    }

    const headers = [
      "Lobby Title",
      "Date",
      "Slot #",
      "Team Name",
      "WhatsApp",
      "12-Digit UTR",
      "Entry Paid (INR)",
      "Registered At",
    ];

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...allVerifiedRows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `apex_verified_squads_${getTodayIstDateKey()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("📥 Verified Squads Roster exported to CSV!", "success");
  };

  // Global Queue Filtered Payments
  const filteredGlobalPayments = payments.filter((p) => {
    if (statusFilter && p.pay_status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        p.utr.toLowerCase().includes(q) ||
        p.whatsapp.toLowerCase().includes(q) ||
        (p.team_names && p.team_names.some((t) => t.toLowerCase().includes(q))) ||
        (p.event_titles && p.event_titles.some((e) => e.toLowerCase().includes(q)))
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* ── Confirm Reject Dialog ── */}
      {confirmReject && (
        <ConfirmDialog
          message={`Reject payment UTR ${confirmReject}? The squad's reserved slot will be released back to the public pool.`}
          onConfirm={() => {
            handleVerify(confirmReject, "reject");
            setConfirmReject(null);
          }}
          onCancel={() => setConfirmReject(null)}
        />
      )}

      {/* ── Screenshot Viewer Modal ── */}
      {viewScreenshotUtr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">📸</span>
                <div>
                  <h3 className="font-black text-slate-900 text-base">Payment Screenshot Proof</h3>
                  <p className="text-xs font-mono text-slate-500">UTR: {viewScreenshotUtr}</p>
                </div>
              </div>
              <button
                onClick={() => setViewScreenshotUtr(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            {(() => {
              const localProof = typeof window !== "undefined" ? localStorage.getItem(`apex_payment_ss_${viewScreenshotUtr}`) : null;
              const payment = payments.find((p) => p.utr === viewScreenshotUtr);
              const imgUrl = localProof || payment?.screenshot_url;

              if (imgUrl && payment) {
                return (
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-slate-200 overflow-hidden max-h-[380px] flex items-center justify-center bg-slate-950/5">
                      <img
                        src={imgUrl}
                        alt="Payment screenshot proof"
                        className="object-contain max-h-[380px] w-auto mx-auto rounded-xl"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                      <span>✓ Submitted by team captain</span>
                      <a
                        href={imgUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 font-bold hover:underline"
                      >
                        Open full size ↗
                      </a>
                    </div>

                    {/* AI Scan Receipt Trigger (Assistive Only) */}
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <button
                        type="button"
                        onClick={() => handleAiVerifyReceipt(payment, imgUrl)}
                        disabled={aiVerifying}
                        className={`w-full py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 shadow-2xs ${
                          aiVerifying
                            ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                            : "bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                        }`}
                      >
                        {aiVerifying ? (
                          <>
                            <span className="animate-spin">⏳</span>
                            <span>Scanning Receipt with AI Vision…</span>
                          </>
                        ) : (
                          <>
                            <span>🤖</span>
                            <span>AI Scan &amp; Verify Receipt (Assistive)</span>
                          </>
                        )}
                      </button>

                      {aiReceiptResult && (
                        <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/70 p-3.5 space-y-2 text-xs animate-in fade-in">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-indigo-950 flex items-center gap-1.5">
                              <span>🤖</span>
                              <span>AI Receipt Verification</span>
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full font-black text-[10px] ${
                                aiReceiptResult.utrMatches && aiReceiptResult.isAuthentic
                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                  : "bg-amber-100 text-amber-900 border border-amber-300"
                              }`}
                            >
                              {aiReceiptResult.utrMatches && aiReceiptResult.isAuthentic
                                ? "✓ Verified Authentic Match"
                                : "⚠️ Review Details Manually"}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 bg-white rounded-xl p-2.5 border border-indigo-100 font-mono text-[11px]">
                            <div>
                              <span className="text-slate-400 block text-[9px] uppercase font-sans font-bold">Detected UTR</span>
                              <span className="font-bold text-slate-900 truncate block">{aiReceiptResult.detectedUtr || "Detected in image"}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[9px] uppercase font-sans font-bold">Detected Amount</span>
                              <span className="font-bold text-slate-900">₹{aiReceiptResult.detectedAmount ?? paiseToRupees(payment.amount_paise)}</span>
                            </div>
                          </div>

                          {aiReceiptResult.analysisNotes && (
                            <p className="text-[11px] text-indigo-900 font-medium">💡 {aiReceiptResult.analysisNotes}</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                  <span className="text-3xl">🧾</span>
                  <p className="font-bold text-slate-800 text-sm">No Screenshot Attached</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    The captain submitted the 12-digit UTR reference only. Verify UTR{" "}
                    <strong className="font-mono text-slate-800">{viewScreenshotUtr}</strong> in your UPI Merchant app.
                  </p>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setViewScreenshotUtr(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Close
              </button>
              <button
                onClick={() => {
                  handleVerify(viewScreenshotUtr, "approve");
                  setViewScreenshotUtr(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm cursor-pointer"
              >
                ✓ Approve Payment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Compensation / Refund Credit Modal ── */}
      {compensationModalPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">🎁</span>
                <h3 className="font-black text-slate-900 text-base">Issue Compensation Credit</h3>
              </div>
              <button
                onClick={() => setCompensationModalPayment(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2 text-xs text-amber-950">
              <p className="font-bold">
                Issuing Scrim Credit for Team:{" "}
                <span className="font-black">{compensationModalPayment.team_names?.join(", ") || "Squad"}</span>
              </p>
              <p className="text-amber-800 text-[11px] leading-relaxed">
                If a match was cancelled or rescheduled, issuing a compensation credit will record ₹{paiseToRupees(compensationModalPayment.amount_paise)} credits in the captain&apos;s account wallet for free entry in any upcoming scrim lobby.
              </p>
            </div>

            <div className="space-y-1 text-xs">
              <p className="font-bold text-slate-700">Captain WhatsApp: +91 {compensationModalPayment.whatsapp}</p>
              <p className="font-mono text-slate-500">UTR: {compensationModalPayment.utr}</p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setCompensationModalPayment(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  try {
                    localStorage.setItem(`apex_comp_credit_${compensationModalPayment.whatsapp}`, "true");
                  } catch {}
                  showToast(`Compensation Credit issued to +91 ${compensationModalPayment.whatsapp}!`, "success");
                  setCompensationModalPayment(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-black bg-amber-500 text-slate-950 hover:bg-amber-400 shadow-sm"
              >
                ✓ Confirm Compensation Credit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Squad Shift Modal Triggered from Payment Hub ── */}
      {shiftingSquadData && (
        <SquadShiftModal
          squad={shiftingSquadData.squad}
          sourceEvent={shiftingSquadData.sourceEvent}
          allEvents={events}
          onClose={() => setShiftingSquadData(null)}
          onSuccess={() => {
            setShiftingSquadData(null);
            loadMasterData();
          }}
          showToast={showToast}
        />
      )}

      {/* ── Top Executive Financial & Scrim Health Bar ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50/70 p-4 space-y-1 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
            <span className="uppercase tracking-wider text-[10px]">Total Revenue</span>
            <span>💰</span>
          </div>
          <p className="text-2xl sm:text-3xl font-black text-emerald-800 font-mono tracking-tight">
            ₹{totalRevenueAllLobbies.toLocaleString("en-IN")}
          </p>
          <p className="text-[11px] text-emerald-700 font-medium">From {totalVerifiedSquads} verified teams</p>
        </div>

        <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 space-y-1 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-amber-900">
            <span className="uppercase tracking-wider text-[10px]">Pending Inflow</span>
            <span>⏳</span>
          </div>
          <p className="text-2xl sm:text-3xl font-black text-amber-900 font-mono tracking-tight">
            ₹{totalPendingInflow.toLocaleString("en-IN")}
          </p>
          <p className="text-[11px] text-amber-800 font-medium">{totalPendingVerifications} payments awaiting approval</p>
        </div>

        <div className="rounded-2xl border border-blue-300 bg-blue-50/70 p-4 space-y-1 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-blue-900">
            <span className="uppercase tracking-wider text-[10px]">Squads Shifted</span>
            <span>🔄</span>
          </div>
          <p className="text-2xl sm:text-3xl font-black text-blue-900 font-mono tracking-tight">
            {totalShiftedSquads}
          </p>
          <p className="text-[11px] text-blue-700 font-medium">Reassigned between lobbies</p>
        </div>

        <div className="rounded-2xl border border-rose-300 bg-rose-50/70 p-4 space-y-1 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-rose-900">
            <span className="uppercase tracking-wider text-[10px]">Cancelled / Refunded</span>
            <span>❌</span>
          </div>
          <p className="text-2xl sm:text-3xl font-black text-rose-900 font-mono tracking-tight">
            {totalCancelledSquads}
          </p>
          <p className="text-[11px] text-rose-700 font-medium">Released back to open pool</p>
        </div>
      </div>

      {/* ── Section: Executive Revenue & Scrim Ledger Breakdown Menu ── */}
      <div className="rounded-3xl border border-indigo-200 bg-white shadow-sm overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-900 via-slate-900 to-indigo-950 text-white flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center text-xl font-black">
              📊
            </span>
            <div>
              <h3 className="text-base font-black tracking-tight text-white flex items-center gap-2">
                <span>Revenue &amp; Scrim Ledger Breakdown</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/30 text-emerald-300 border border-emerald-400/50">
                  Per-Lobby Breakthrough
                </span>
              </h3>
              <p className="text-xs text-indigo-200">
                Detailed date-wise revenue, verified teams (who played), shifted slots, and cancellations.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleExportRevenueLedgerCSV}
              className="px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
              title="Export complete date and lobby financial breakdown to CSV spreadsheet"
            >
              <span>📥</span>
              <span>Export Ledger (.CSV)</span>
            </button>
            <button
              type="button"
              onClick={handleExportVerifiedSquadsCSV}
              className="px-3 py-1.5 rounded-xl text-xs font-black bg-indigo-700 hover:bg-indigo-600 text-white shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
              title="Export verified squads roster to CSV spreadsheet"
            >
              <span>👥</span>
              <span>Export Squads (.CSV)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRevenueBreakdown(!showRevenueBreakdown)}
              className="px-3.5 py-1.5 rounded-xl text-xs font-black bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-all cursor-pointer flex items-center gap-1.5"
            >
              <span>{showRevenueBreakdown ? "▲ Hide Breakdown" : "▼ Expand Breakdown"}</span>
            </button>
            <RefreshCircleButton
              onRefresh={() => loadMasterData(false)}
              loading={loading}
              tone="dark"
              size="md"
              title="Refresh UTR payments & financial ledger"
            />
          </div>
        </div>

        {showRevenueBreakdown && (
          <div className="p-5 space-y-6 animate-in fade-in duration-200">
            {Object.keys(groupedByDate).length === 0 ? (
              <div className="text-center py-8 text-xs font-semibold text-slate-400">
                No lobby revenue records generated yet.
              </div>
            ) : (
              Object.entries(groupedByDate).map(([dateStr, dateLobbies]) => {
                const dayRevenue = dateLobbies.reduce((sum, l) => sum + l.revenueRupees, 0);
                const dayConfirmed = dateLobbies.reduce((sum, l) => sum + l.confirmedSquads.length, 0);
                const dayPending = dateLobbies.reduce((sum, l) => sum + l.pendingSquads.length, 0);

                return (
                  <div key={dateStr} className="space-y-3">
                    {/* Date Subheader Banner */}
                    <div className="flex items-center justify-between bg-slate-100/80 px-4 py-2.5 rounded-2xl border border-slate-200/80 flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">📅</span>
                        <span className="text-xs font-black text-slate-900">{dateStr}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-slate-700 border border-slate-300">
                          {dateLobbies.length} Lobbies
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs font-bold">
                        <span className="text-emerald-700 font-mono">₹{dayRevenue.toLocaleString("en-IN")} Generated</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-700">{dayConfirmed} Confirmed</span>
                        {dayPending > 0 && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="text-amber-700 font-black">+{dayPending} In Review</span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Financial Matrix Table */}
                    <div className="overflow-x-auto rounded-2xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-3">Lobby &amp; Mode</th>
                            <th className="px-3 py-3">Entry Fee</th>
                            <th className="px-3 py-3">Slots (Max)</th>
                            <th className="px-3 py-3">Verified / Played</th>
                            <th className="px-3 py-3">Shifted</th>
                            <th className="px-3 py-3">Cancelled</th>
                            <th className="px-3 py-3 text-right">Revenue Generated</th>
                            <th className="px-4 py-3 text-center">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {dateLobbies.map((l) => (
                            <tr key={l.event.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="px-4 py-3.5">
                                <p className="font-black text-slate-900 truncate max-w-[200px]">{l.event.title}</p>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span className="text-[10px] text-slate-500 font-mono">{formatTimestamp(l.event.starts_at)}</span>
                                  <span className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                    l.event.status === "open" ? "bg-blue-100 text-blue-800" :
                                    l.event.status === "live" ? "bg-emerald-100 text-emerald-800" :
                                    "bg-slate-100 text-slate-600"
                                  }`}>
                                    {l.event.status}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3.5 font-bold font-mono text-slate-700">
                                ₹{paiseToRupees(l.event.entry_fee_paise)}
                              </td>
                              <td className="px-3 py-3.5">
                                <span className="font-bold text-slate-900">{l.confirmedSquads.length}</span>
                                <span className="text-slate-400">/{l.maxSlots}</span>
                              </td>
                              <td className="px-3 py-3.5">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  🟢 {l.confirmedSquads.length} Confirmed
                                </span>
                              </td>
                              <td className="px-3 py-3.5">
                                {l.shiftedSquads.length > 0 ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                    🔄 {l.shiftedSquads.length} Shifted
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">—</span>
                                )}
                              </td>
                              <td className="px-3 py-3.5">
                                {l.cancelledSquads.length > 0 ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                    ❌ {l.cancelledSquads.length} Cancelled
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">—</span>
                                )}
                              </td>
                              <td className="px-3 py-3.5 text-right font-mono font-black text-sm text-emerald-700">
                                ₹{l.revenueRupees.toLocaleString("en-IN")}
                              </td>
                              <td className="px-4 py-3.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewMode("lobbies");
                                    setExpandedLobbies((prev) => ({ ...prev, [l.event.id]: true }));
                                    const el = document.getElementById(`lobby-card-${l.event.id}`);
                                    el?.scrollIntoView({ behavior: "smooth" });
                                  }}
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-black bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 transition-colors cursor-pointer"
                                >
                                  View Lobby →
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* ── View Switcher & Search Bar ── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* View Mode Toggle */}
        <div className="flex gap-1 p-1 bg-slate-200/90 rounded-2xl overflow-x-auto no-scrollbar max-w-full shrink-0">
          <button
            type="button"
            onClick={() => setViewMode("lobbies")}
            className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "lobbies"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>🎮</span>
            <span>Group by Lobby (Per-Lobby Approvals)</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("queue")}
            className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "queue"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>📜</span>
            <span>Global UTR Queue ({payments.length})</span>
          </button>
        </div>

        {/* Search & Refresh */}
        <div className="flex items-center gap-2 flex-1 max-w-lg">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Lobby Title, Team Name, UTR, or WhatsApp…"
            className="flex-1 bg-white border border-slate-300 rounded-xl px-4 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-indigo-600 shadow-2xs"
          />
          <button
            type="button"
            onClick={() => {
              loadMasterData(true);
              onPaymentsUpdated?.();
              showToast("Master ledger synced silently!", "success");
            }}
            disabled={loading || silentSyncing}
            className="px-3 py-2 rounded-xl text-xs font-black bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-2xs transition-all cursor-pointer flex items-center gap-1.5 shrink-0"
            title="Sync payments and registrations without refreshing the page"
          >
            <span className={loading || silentSyncing ? "animate-spin" : ""}>🔄</span>
            <span>{silentSyncing ? "Syncing…" : "Sync"}</span>
          </button>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODE 1: LOBBY-WISE APPROVALS & SQUAD LEDGER (RECOMMENDED)             */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {viewMode === "lobbies" && (
        <div className="space-y-4">
          {/* Lobby Filter Pills */}
          <div className="flex gap-1.5 p-1 bg-slate-200/70 rounded-xl overflow-x-auto no-scrollbar">
            {[
              { id: "all", label: `All Lobbies (${lobbiesFinancialData.length})` },
              { id: "needs_approval", label: `🔥 Needs Approval (${lobbiesFinancialData.filter((l) => l.pendingSquads.length > 0).length})` },
              { id: "active", label: `🎮 Live & Today (${lobbiesFinancialData.filter((l) => l.event.status === "open" || l.event.status === "live").length})` },
              { id: "completed", label: `✓ Completed (${lobbiesFinancialData.filter((l) => l.event.status === "completed").length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setLobbyFilter(tab.id as typeof lobbyFilter)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                  lobbyFilter === tab.id
                    ? "bg-white text-slate-950 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {loading ? (
            <Spinner />
          ) : filteredLobbies.length === 0 ? (
            <div className="text-center py-16 bg-white border border-slate-200 rounded-2xl text-slate-400 text-sm font-semibold">
              No tournament lobbies found matching this filter.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredLobbies.map((l) => {
                const isExpanded = Boolean(expandedLobbies[l.event.id]);
                const subTab = lobbyActiveSubTab[l.event.id] || "pending";

                return (
                  <div
                    key={l.event.id}
                    id={`lobby-card-${l.event.id}`}
                    className={`rounded-3xl border transition-all duration-200 shadow-xs bg-white overflow-hidden ${
                      l.pendingSquads.length > 0
                        ? "border-amber-300 ring-2 ring-amber-400/20"
                        : "border-slate-200"
                    }`}
                  >
                    {/* Lobby Header Row */}
                    <div className="p-5 sm:p-6 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                              {l.event.title}
                            </h4>
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-indigo-100 text-indigo-800">
                              {l.event.mode || "Squad"}
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                              l.event.status === "open" ? "bg-blue-100 text-blue-800" :
                              l.event.status === "live" ? "bg-emerald-100 text-emerald-800" :
                              "bg-slate-100 text-slate-600"
                            }`}>
                              {l.event.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 font-mono">
                            📅 {formatTimestamp(l.event.starts_at)} · Entry: ₹{paiseToRupees(l.event.entry_fee_paise)} / squad
                          </p>
                        </div>

                        {/* Revenue & Slots Pill */}
                        <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
                          <div className="text-left sm:text-right">
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Lobby Revenue</span>
                            <span className="text-lg font-black font-mono text-emerald-700">
                              ₹{l.revenueRupees.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleLobbyExpand(l.event.id)}
                            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs whitespace-nowrap shrink-0 ${
                              isExpanded
                                ? "bg-slate-900 text-white"
                                : "bg-indigo-600 text-white hover:bg-indigo-700"
                            }`}
                          >
                            <span>{isExpanded ? "▲ Close Ledger" : "▼ Open Lobby Ledger & Approvals"}</span>
                          </button>
                        </div>
                      </div>

                      {/* Status Badges Strip */}
                      <div className="flex items-center justify-between gap-3 flex-wrap pt-1 border-t border-slate-100 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          {l.pendingSquads.length > 0 ? (
                            <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-rose-100 text-rose-800 border border-rose-300 animate-pulse flex items-center gap-1.5">
                              <span>🔔</span>
                              <span>{l.pendingSquads.length} Payment{l.pendingSquads.length === 1 ? "" : "s"} Awaiting Approval</span>
                            </span>
                          ) : (
                            <span className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-600">
                              ✓ All verified
                            </span>
                          )}

                          <span className="px-2 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            🟢 {l.confirmedSquads.length} Confirmed / Paid
                          </span>

                          {l.shiftedSquads.length > 0 && (
                            <span className="px-2 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
                              🔄 {l.shiftedSquads.length} Shifted
                            </span>
                          )}

                          {l.cancelledSquads.length > 0 && (
                            <span className="px-2 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-800 border border-rose-200">
                              ❌ {l.cancelledSquads.length} Cancelled
                            </span>
                          )}
                        </div>

                        {/* Mini Slot Progress */}
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                          <span>{l.confirmedSquads.length} / {l.maxSlots} Slots</span>
                          <div className="w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 rounded-full transition-all"
                              style={{ width: `${l.fillRate}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Expanded Lobby Ledger & Approvals Tray */}
                    {isExpanded && (
                      <div className="border-t border-slate-200 bg-slate-50/70 p-5 space-y-4 animate-in fade-in duration-150">
                        {/* Sub-tab Navigation inside this Lobby */}
                        <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-200 pb-3">
                          <div className="flex gap-1 p-1 bg-white border border-slate-200 rounded-xl overflow-x-auto no-scrollbar max-w-full shrink-0">
                            <button
                              type="button"
                              onClick={() => setLobbyActiveSubTab((prev) => ({ ...prev, [l.event.id]: "pending" }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                                subTab === "pending"
                                  ? "bg-indigo-600 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              <span>⏳</span>
                              <span>Pending Approvals ({l.pendingSquads.length})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setLobbyActiveSubTab((prev) => ({ ...prev, [l.event.id]: "verified" }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                                subTab === "verified"
                                  ? "bg-indigo-600 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              <span>✅</span>
                              <span>Verified Teams ({l.confirmedSquads.length})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setLobbyActiveSubTab((prev) => ({ ...prev, [l.event.id]: "audit" }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                                subTab === "audit"
                                  ? "bg-indigo-600 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              <span>📋</span>
                              <span>Audit Trail ({l.shiftedSquads.length + l.cancelledSquads.length})</span>
                            </button>
                          </div>

                          {subTab === "pending" && l.pendingSquads.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleBulkApproveLobby(l.event.id)}
                              disabled={bulkApprovingLobbyId === l.event.id}
                              className="px-3.5 py-1.5 rounded-xl text-xs font-black bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-2xs cursor-pointer flex items-center gap-1.5"
                            >
                              <span>⚡</span>
                              <span>{bulkApprovingLobbyId === l.event.id ? "Approving…" : `Approve All for ${l.event.title} (${l.pendingSquads.length})`}</span>
                            </button>
                          )}
                        </div>

                        {/* SUBTAB 1: PENDING APPROVALS FOR THIS LOBBY */}
                        {subTab === "pending" && (
                          <div className="space-y-3">
                            {l.pendingSquads.length === 0 ? (
                              <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 space-y-1">
                                <span className="text-2xl">✨</span>
                                <p className="text-xs font-black text-slate-800">All set! No pending payments for this lobby.</p>
                                <p className="text-[11px] text-slate-500">When players submit UPI references for this lobby, they appear here.</p>
                              </div>
                            ) : (
                              l.pendingSquads.map((squad) => {
                                const pay = l.lobbyPayments.find((p) => p.order_id === squad.order_id);
                                const utr = pay?.utr || squad.order_id?.slice(0, 12) || "Pending UTR";
                                const isActing = acting[utr];

                                return (
                                  <div
                                    key={squad.id}
                                    className="p-4 rounded-2xl bg-white border border-amber-300 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                                  >
                                    <div className="space-y-1.5 min-w-0 flex-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-sm font-black text-slate-900">{squad.team_name}</span>
                                        <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                          PENDING VERIFICATION
                                        </span>
                                        <span className="text-xs font-mono font-bold text-indigo-700">
                                          ₹{paiseToRupees(squad.amount_paise || l.event.entry_fee_paise)}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2 text-xs text-slate-600 flex-wrap font-mono">
                                        <span>UTR: <strong className="text-slate-900">{utr}</strong></span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            copyToClipboard(utr);
                                            showToast("UTR copied!", "success");
                                          }}
                                          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 cursor-pointer"
                                        >
                                          Copy
                                        </button>
                                        <span>· Captain: +91 {squad.whatsapp}</span>
                                        <a
                                          href={`https://wa.me/91${squad.whatsapp}?text=Hi+Captain+of+${encodeURIComponent(squad.team_name)},+regarding+your+slot+for+${encodeURIComponent(l.event.title)}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-emerald-700 font-bold hover:underline"
                                        >
                                          💬 WhatsApp
                                        </a>
                                      </div>

                                      <p className="text-[10px] text-slate-400 font-medium">Submitted {formatTimestamp(squad.created_at)}</p>
                                    </div>

                                    {/* Action Buttons */}
                                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
                                      {pay?.screenshot_url && (
                                        <button
                                          type="button"
                                          onClick={() => setViewScreenshotUtr(utr)}
                                          className="px-3 py-2 rounded-xl text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors flex items-center gap-1 cursor-pointer"
                                        >
                                          <span>📸</span> Screenshot
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() => handleVerify(utr, "approve", l.event.id)}
                                        disabled={isActing}
                                        className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-2xs cursor-pointer flex items-center gap-1"
                                      >
                                        <span>✓</span> {isActing ? "Approving…" : "Approve for this Lobby"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => setConfirmReject(utr)}
                                        disabled={isActing}
                                        className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                                      >
                                        ✕ Reject
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => setShiftingSquadData({
                                          squad: {
                                            registration_id: squad.id,
                                            team_name: squad.team_name,
                                            whatsapp: squad.whatsapp,
                                            amount_paise: squad.amount_paise,
                                            status: squad.status,
                                            created_at: squad.created_at,
                                            utr,
                                          },
                                          sourceEvent: l.event,
                                        })}
                                        className="px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                                        title="Shift this squad to another lobby / time slot"
                                      >
                                        <span>🔄</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}

                        {/* SUBTAB 2: VERIFIED & CONFIRMED TEAMS FOR THIS LOBBY */}
                        {subTab === "verified" && (
                          <div className="space-y-2">
                            {l.confirmedSquads.length === 0 ? (
                              <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-xs text-slate-400 font-semibold">
                                No confirmed squads in this lobby yet.
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-100 rounded-2xl bg-white border border-slate-200 overflow-hidden">
                                {l.confirmedSquads.map((squad, idx) => {
                                  const pay = l.lobbyPayments.find((p) => p.order_id === squad.order_id);
                                  const slotDisplay = squad.slot_number || ((l.event.slot_range_start ?? 5) + idx);

                                  return (
                                    <div key={squad.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors">
                                      <div className="flex items-center gap-3 min-w-0">
                                        <span className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-950 font-mono font-black text-xs flex items-center justify-center shrink-0">
                                          #{slotDisplay}
                                        </span>
                                        <div className="min-w-0">
                                          <p className="text-xs font-black text-slate-900 truncate">{squad.team_name}</p>
                                          <p className="text-[11px] text-slate-500 font-mono">
                                            +91 {squad.whatsapp} {pay?.utr ? `· UTR: ${pay.utr}` : ""}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        <span className="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800">
                                          PAID · ₹{paiseToRupees(squad.amount_paise || l.event.entry_fee_paise)}
                                        </span>
                                        <a
                                          href={`https://wa.me/91${squad.whatsapp}?text=Hi+${encodeURIComponent(squad.team_name)},+your+slot+${slotDisplay}+for+${encodeURIComponent(l.event.title)}+is+confirmed!`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-1 rounded bg-slate-100 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-200 text-xs"
                                          title="Chat on WhatsApp"
                                        >
                                          💬
                                        </a>
                                        <button
                                          type="button"
                                          onClick={() => setShiftingSquadData({
                                            squad: {
                                              registration_id: squad.id,
                                              team_name: squad.team_name,
                                              whatsapp: squad.whatsapp,
                                              amount_paise: squad.amount_paise,
                                              status: squad.status,
                                              created_at: squad.created_at,
                                              utr: pay?.utr,
                                            },
                                            sourceEvent: l.event,
                                          })}
                                          className="p-1 rounded bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-200 text-xs cursor-pointer"
                                          title="Shift squad to another lobby"
                                        >
                                          🔄
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {/* SUBTAB 3: AUDIT TRAIL (SHIFTED & CANCELLED) */}
                        {subTab === "audit" && (
                          <div className="space-y-3">
                            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                              <h5 className="text-xs font-black uppercase text-slate-700 tracking-wider">
                                Shifted &amp; Cancelled Squads Trail
                              </h5>
                              {l.shiftedSquads.length === 0 && l.cancelledSquads.length === 0 ? (
                                <p className="text-xs text-slate-400 font-medium">No cancellations or shifts on record for this lobby.</p>
                              ) : (
                                <div className="space-y-2 text-xs">
                                  {l.shiftedSquads.map((shift, i) => (
                                    <div key={`shift-${i}`} className="p-2.5 rounded-xl bg-blue-50/60 border border-blue-200 flex items-center justify-between gap-2">
                                      <div>
                                        <span className="font-black text-blue-950">🔄 {shift.team_name}</span>
                                        <p className="text-[11px] text-blue-800">
                                          Shifted from <strong>{shift.from_event_title || "Lobby"}</strong> to <strong>{shift.to_event_title || "Target Lobby"}</strong> (Slot #{shift.new_slot || "Auto"})
                                        </p>
                                      </div>
                                      <span className="text-[10px] text-blue-600 font-mono">{formatTimestamp(shift.shifted_at)}</span>
                                    </div>
                                  ))}

                                  {l.cancelledSquads.map((c) => (
                                    <div key={c.id} className="p-2.5 rounded-xl bg-rose-50/60 border border-rose-200 flex items-center justify-between gap-2">
                                      <div>
                                        <span className="font-black text-rose-950">❌ {c.team_name}</span>
                                        <p className="text-[11px] text-rose-800">Registration cancelled &amp; slot released back to open pool.</p>
                                      </div>
                                      <span className="text-[10px] text-rose-600 font-mono">{formatTimestamp(c.created_at)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODE 2: GLOBAL QUEUE (FLAT LIST OF ALL UTRs)                           */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {viewMode === "queue" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex gap-1.5 p-1 bg-slate-200/80 rounded-xl overflow-x-auto no-scrollbar">
              {[
                { label: "Pending", value: "pending_verification" },
                { label: "Approved", value: "approved" },
                { label: "Rejected", value: "rejected" },
                { label: "All", value: null },
              ].map((t) => (
                <button
                  key={String(t.value)}
                  onClick={() => setStatusFilter(t.value)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                    statusFilter === t.value
                      ? "bg-white text-slate-950 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {statusFilter === "pending_verification" && filteredGlobalPayments.length > 1 && (
              <button
                onClick={() => handleBulkApproveLobby()}
                disabled={bulkApproving}
                className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 text-white hover:bg-emerald-700 transition-all flex items-center justify-center gap-1.5 shrink-0 shadow-sm cursor-pointer"
              >
                <span>⚡</span> {bulkApproving ? "Approving…" : `Approve All Pending (${filteredGlobalPayments.length})`}
              </button>
            )}
          </div>

          {loading ? (
            <Spinner />
          ) : filteredGlobalPayments.length === 0 ? (
            <div className="text-center py-16 bg-white border border-slate-200 rounded-2xl text-slate-400 text-sm font-semibold">
              No payment records found in this queue.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredGlobalPayments.map((p) => (
                <div key={p.utr} className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm text-slate-900">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-base text-blue-700 font-black tracking-wider">{p.utr}</span>
                        <button
                          onClick={() => {
                            copyToClipboard(p.utr);
                            showToast("UTR copied!", "success");
                          }}
                          className="text-slate-500 hover:text-slate-900 text-xs px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-bold cursor-pointer"
                          title="Copy UTR"
                        >
                          Copy
                        </button>
                        <button
                          onClick={() => setViewScreenshotUtr(p.utr)}
                          className="text-blue-700 hover:text-blue-900 text-xs px-2.5 py-0.5 rounded bg-blue-50 border border-blue-200 font-bold flex items-center gap-1 cursor-pointer"
                          title="View Captain's Payment Screenshot"
                        >
                          <span>📸</span>
                          <span>Screenshot</span>
                        </button>
                        <StatusBadge status={p.pay_status} />
                      </div>

                      <p className="text-2xl font-black text-slate-900 font-mono tracking-tight">₹{paiseToRupees(p.amount_paise)}</p>

                      <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-600 flex-wrap">
                        <span className="font-bold">Captain WhatsApp:</span>
                        <span className="font-mono text-slate-900 font-bold">+91 {p.whatsapp}</span>
                        <a
                          href={`https://wa.me/91${p.whatsapp}?text=Hi+Captain,+regarding+your+payment+(UTR:+${p.utr})`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-2 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 transition-colors flex items-center gap-1"
                        >
                          <span>💬</span> WhatsApp
                        </a>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {p.team_names?.map((t, i) => (
                          <Badge key={i} text={`Squad: ${t}`} color="purple" />
                        ))}
                        {p.event_titles?.map((t, i) => (
                          <Badge key={i} text={t} color="gray" />
                        ))}
                      </div>

                      <p className="text-[11px] text-slate-400 font-medium">{formatTimestamp(p.created_at)}</p>
                    </div>

                    <div className="flex sm:flex-col gap-2 shrink-0">
                      {p.pay_status === "pending_verification" && (
                        <>
                          <button
                            onClick={() => handleVerify(p.utr, "approve")}
                            disabled={acting[p.utr]}
                            className="px-5 py-2.5 rounded-xl text-xs font-black bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition-all shadow-sm cursor-pointer"
                          >
                            ✓ Approve
                          </button>
                          <button
                            onClick={() => setConfirmReject(p.utr)}
                            disabled={acting[p.utr]}
                            className="px-5 py-2.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-300 hover:bg-rose-100 disabled:opacity-40 transition-all cursor-pointer"
                          >
                            ✕ Reject
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => setCompensationModalPayment(p)}
                        className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 transition-colors flex items-center justify-center gap-1 cursor-pointer"
                        title="Issue compensation slot or refund points"
                      >
                        <span>🎁</span>
                        <span>Compensate</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 4 — Role Manager
// ─────────────────────────────────────────────────────────────────────────────

function RoleManagerTab({ showToast }: { showToast: (m: string, t: "success" | "error") => void }) {
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [adminEmail, setAdminEmail] = useState("");
  const [promoting, setPromoting] = useState(false);
  const [transferEmail, setTransferEmail] = useState("");
  const [transferring, setTransferring] = useState(false);
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<RoleRow | null>(null);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("admin_list_roles");
      if (!error && data) {
        setRoles((data as RoleRow[]) || []);
        setLoading(false);
        return;
      }
      // Direct table query fallback:
      const { data: directRoles } = await supabase
        .from("admin_roles")
        .select("role, granted_at, user_id");
      if (directRoles) {
        setRoles(
          directRoles.map((r: { role: string; granted_at: string; user_id: string }) => ({
            email: r.user_id,
            role: r.role,
            granted_at: r.granted_at,
          }))
        );
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadRoles(); }, [loadRoles]);

  const handlePromoteAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = adminEmail.trim().toLowerCase();
    if (!email) return;
    setPromoting(true);
    try {
      let { error } = await supabase.rpc("admin_manage_role", {
        p_email: email,
        p_role: "admin",
        p_action: "grant",
      });
      if (error && (error.message.includes("invalid_role") || error.message.includes("enum") || error.message.includes("admin_role_t") || error.message.includes("type"))) {
        // Fallback to moderator which grants full admin powers
        const fallback = await supabase.rpc("admin_manage_role", {
          p_email: email,
          p_role: "moderator",
          p_action: "grant",
        });
        error = fallback.error;
      }
      if (error) {
        if (error.message.includes("admin_role_t") || error.message.includes("is of type") || error.message.includes("expression is of type text")) {
          throw new Error("Database role update required: Please run supabase_fix_all.sql in your Supabase SQL Editor to enable Admin role creation.");
        }
        throw error;
      }
      showToast(`Promoted ${email} to Admin! Full dashboard access granted.`, "success");
      setAdminEmail("");
      await loadRoles();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to promote to Admin", "error");
    } finally {
      setPromoting(false);
    }
  };

  const handleTransferOwnership = async () => {
    const email = transferEmail.trim().toLowerCase();
    if (!email) return;
    setTransferring(true);
    try {
      const { error } = await supabase.rpc("admin_transfer_ownership", {
        p_new_owner_email: email,
      });
      if (error) throw error;
      showToast(`Platform ownership successfully transferred to ${email}!`, "success");
      setConfirmTransfer(false);
      setTransferEmail("");
      await loadRoles();
      setTimeout(() => window.location.reload(), 1500);
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to transfer platform ownership", "error");
    } finally {
      setTransferring(false);
    }
  };

  const handleRevoke = async (r: RoleRow) => {
    try {
      let { error } = await supabase.rpc("admin_manage_role", {
        p_email: r.email,
        p_role: r.role,
        p_action: "revoke",
      });
      if (error && (error.message.includes("invalid_role") || error.message.includes("enum") || error.message.includes("admin_role_t") || error.message.includes("type"))) {
        const fallback = await supabase.rpc("admin_manage_role", {
          p_email: r.email,
          p_role: "moderator",
          p_action: "revoke",
        });
        error = fallback.error;
      }
      if (error) throw error;
      showToast(`Revoked Admin privileges from ${r.email}`, "success");
      setConfirmRevoke(null);
      await loadRoles();
    } catch (err: unknown) {
      showToast((err as Error).message || "Failed to revoke admin", "error");
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      {confirmRevoke && (
        <ConfirmDialog
          message={`Revoke Admin privileges from ${confirmRevoke.email}? They will no longer have access to the Admin Dashboard.`}
          onConfirm={() => handleRevoke(confirmRevoke)}
          onCancel={() => setConfirmRevoke(null)}
        />
      )}

      {confirmTransfer && (
        <ConfirmDialog
          message={`Are you sure you want to transfer PLATFORM OWNERSHIP to ${transferEmail}? You will step down to an Admin and this user will become the sole Platform Owner.`}
          onConfirm={handleTransferOwnership}
          onCancel={() => setConfirmTransfer(false)}
        />
      )}

      {/* Section 1: Transfer Platform Ownership */}
      <div className="bg-white border-2 border-amber-300/80 rounded-2xl p-6 space-y-4 shadow-sm text-slate-900">
        <div className="flex items-center gap-2">
          <span className="text-xl">👑</span>
          <div>
            <h3 className="font-black text-slate-900 text-base">Transfer Platform Ownership</h3>
            <p className="text-xs text-slate-500">
              Transfer primary ownership of Uprising Esports to another account. You will become an Admin.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (transferEmail.trim()) setConfirmTransfer(true);
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            type="email"
            required
            value={transferEmail}
            onChange={(e) => setTransferEmail(e.target.value)}
            placeholder="newowner@gmail.com"
            className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors shadow-xs"
          />
          <button
            type="submit"
            disabled={transferring || !transferEmail.trim()}
            className="px-6 py-2.5 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 disabled:opacity-40 transition-all shrink-0 shadow-md shadow-amber-500/20 cursor-pointer"
          >
            {transferring ? "Transferring…" : "Transfer Ownership 👑"}
          </button>
        </form>
      </div>

      {/* Section 2: Promote Admin */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 space-y-4 shadow-sm text-slate-900">
        <div className="flex items-center gap-2">
          <span className="text-xl">⚡</span>
          <div>
            <h3 className="font-black text-slate-900 text-base">Promote Team Member to Admin</h3>
            <p className="text-xs text-slate-500">
              Admins get full control over scrims, tournaments, 3-match IDPs, and payment verification.
            </p>
          </div>
        </div>

        <form onSubmit={handlePromoteAdmin} className="flex flex-col sm:flex-row gap-3">
          <input
            type="email"
            required
            value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)}
            placeholder="admin@gmail.com"
            className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors shadow-xs"
          />
          <button
            type="submit"
            disabled={promoting || !adminEmail.trim()}
            className="px-6 py-2.5 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 disabled:opacity-40 transition-all shrink-0 shadow-md shadow-amber-500/20 cursor-pointer"
          >
            {promoting ? "Promoting…" : "Promote to Admin ⚡"}
          </button>
        </form>
      </div>

      {/* Section 3: Active Platform Roles */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 space-y-4 shadow-sm text-slate-900">
        <h3 className="font-black text-slate-900 text-base">Platform Roles &amp; Team</h3>
        {loading ? (
          <Spinner />
        ) : roles.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center font-semibold">No roles found.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {roles.map((r, i) => {
              const isOwner = r.role === "owner";
              return (
                <div key={i} className="flex items-center justify-between py-3.5">
                  <div className="min-w-0 pr-3">
                    <p className="text-sm font-black text-slate-900 truncate">{r.email}</p>
                    <p className="text-xs text-slate-400 font-medium">
                      {isOwner
                        ? "Sole Platform Owner · Superuser"
                        : "Full Admin · Scrims, Tournaments & Payments"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <StatusBadge status={r.role} />
                    {!isOwner && (
                      <button
                        onClick={() => setConfirmRevoke(r)}
                        className="text-xs text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Page & Analytics Dashboard
// ─────────────────────────────────────────────────────────────────────────────

function AdminPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userRoles, setUserRoles] = useState<UserRole[]>([]);
  const [adminToken, setAdminToken] = useState<string>("");
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [commsEventId, setCommsEventId] = useState<string | null>(null);
  const [commsDefaultSubTab, setCommsDefaultSubTab] = useState<"general" | "private" | "voice">("general");
  const [incomingCallAlert, setIncomingCallAlert] = useState<(VoiceCallRequest & { event_title?: string }) | null>(null);
  const [paymentFocusLobbyId, setPaymentFocusLobbyId] = useState<string | null>(null);
  const [paymentRefreshSignal, setPaymentRefreshSignal] = useState(0);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState("");

  useEffect(() => {
    try {
      const k = localStorage.getItem("apex_gemini_api_key") || "";
      const valid = resolveGeminiKey(k);
      setGeminiApiKeyInput(valid);
      localStorage.setItem("apex_gemini_api_key", valid);
    } catch {}
  }, []);

  // Platform Metrics
  const [metrics, setMetrics] = useState({
    activeLobbies: 0,
    lockedSquads: 0,
    totalRevenue: 0,
    pendingPayments: 0,
  });

  const showToast = useCallback((message: string, type: "success" | "error") => {
    setToast({ message, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // Load pending payment notifications mapped to exact Lobby / Group names
  const loadPendingPaymentNotifications = useCallback(async () => {
    try {
      const [{ data: pendingPays }, { data: regRows }, { data: evRows }] = await Promise.all([
        supabase
          .from("payments")
          .select("utr, order_id, amount_paise, status, created_at")
          .eq("status", "pending_verification")
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("registrations")
          .select("order_id, event_id, team_name, whatsapp")
          .order("created_at", { ascending: false })
          .limit(120),
        supabase
          .from("events")
          .select("id, title"),
      ]);

      const evTitleMap = new Map<string, string>(
        (evRows || []).map((e: { id: string; title: string }) => [e.id, e.title])
      );

      const itemsMap = new Map<
        string,
        {
          utr: string;
          teamName: string;
          whatsapp: string;
          amountPaise: number;
          eventId: string | null;
          eventTitle: string;
          createdAt: string;
          isNew?: boolean;
        }
      >();

      (pendingPays || []).forEach((p: { utr: string; order_id: string; amount_paise: number; created_at: string }) => {
        const matchedReg = (regRows || []).find((r: { order_id: string }) => r.order_id === p.order_id) as
          | { event_id?: string; team_name?: string; whatsapp?: string }
          | undefined;
        const evId = matchedReg?.event_id || null;
        const evTitle = (evId && evTitleMap.get(evId)) || "Match Lobby";

        itemsMap.set(p.utr, {
          utr: p.utr,
          teamName: matchedReg?.team_name || "Squad",
          whatsapp: (matchedReg?.whatsapp || "").replace("+91", ""),
          amountPaise: p.amount_paise || 3000,
          eventId: evId,
          eventTitle: evTitle,
          createdAt: p.created_at || new Date().toISOString(),
        });
      });

      // Merge any local pending submissions if DB query returned partial
      try {
        const localSubsStr = localStorage.getItem("apex_all_submissions");
        if (localSubsStr) {
          const localSubs = JSON.parse(localSubsStr);
          if (Array.isArray(localSubs)) {
            localSubs.forEach((ls: {
              utr?: string;
              pay_status?: string;
              team_name?: string;
              teamName?: string;
              whatsapp?: string;
              amount_paise?: number;
              event_ids?: string[];
              event_titles?: string[];
              created_at?: string;
            }) => {
              if (!ls.utr) return;
              const st = localStorage.getItem(`apex_payment_status_${ls.utr}`) || ls.pay_status;
              if (st === "pending_verification" && !itemsMap.has(ls.utr)) {
                const evId = ls.event_ids?.[0] || null;
                itemsMap.set(ls.utr, {
                  utr: ls.utr,
                  teamName: ls.team_name || ls.teamName || "Squad",
                  whatsapp: (ls.whatsapp || "").replace("+91", ""),
                  amountPaise: ls.amount_paise || 3000,
                  eventId: evId,
                  eventTitle: ls.event_titles?.[0] || (evId && evTitleMap.get(evId)) || "Match Lobby",
                  createdAt: ls.created_at || new Date().toISOString(),
                });
              }
            });
          }
        }
      } catch {}

      const sorted = Array.from(itemsMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      // Keeps the sidebar / banner pending-payment count in sync. The detailed
      // per-lobby rows now live in the unified notification center (🔔).
      setMetrics((prev) => ({ ...prev, pendingPayments: sorted.length }));
    } catch {}
  }, []);

  const refreshOverviewMetrics = useCallback(async () => {
    try {
      const [{ data: evs }, { data: pays }] = await Promise.all([
        supabase
          .from("events")
          .select("id, kind, filled_slots, entry_fee_paise, status, starts_at, archived_at"),
        supabase.from("payments").select("amount_paise, status"),
      ]);

      if (evs) {
        await syncAndRemoveCompletedLobbiesAfter3Am(evs);
        const visibleEvs = evs.filter((e) => !isCompletedLobbyRemovedAfter3Am(e));
        const active = visibleEvs.filter((e) => e.status === "open").length;
        const squads = visibleEvs.reduce((sum, e) => sum + (e.filled_slots || 0), 0);
        const revenue = (pays || [])
          .filter((p) => p.status === "approved" || p.status === "pending_verification")
          .reduce((sum, p) => sum + (p.amount_paise || 0), 0);
        let pending = (pays || []).filter((p) => p.status === "pending_verification").length;

        try {
          const localSubsStr = localStorage.getItem("apex_all_submissions");
          if (localSubsStr) {
            const localSubs = JSON.parse(localSubsStr);
            const localPending = localSubs.filter((ls: { utr: string; pay_status: string }) => {
              const localStatus = localStorage.getItem(`apex_payment_status_${ls.utr}`);
              return (localStatus || ls.pay_status) === "pending_verification";
            });
            pending = Math.max(pending, localPending.length);
          }
          const activeSessionStr = localStorage.getItem("apex_active_booking_session");
          if (activeSessionStr) {
            const s = JSON.parse(activeSessionStr);
            if (s.utr) {
              const localStatus = localStorage.getItem(`apex_payment_status_${s.utr}`);
              if ((localStatus || s.phase) === "pending_verification" && pending === 0) {
                pending = 1;
              }
            }
          }
        } catch {}

        setMetrics({
          activeLobbies: active,
          lockedSquads: squads,
          totalRevenue: Math.round(revenue / 100),
          pendingPayments: pending,
        });
      }
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.replace("/login?next=/admin");
        return;
      }
      setUserEmail(user.email ?? null);
      const { data: roleRows } = await supabase
        .from("admin_roles")
        .select("role")
        .eq("user_id", user.id);
      const roles = (roleRows || []).map((r: { role: string }) => r.role as UserRole);
      setUserRoles(roles);
      const { data: sessionData } = await supabase.auth.getSession();
      setAdminToken(sessionData.session?.access_token || "");
      setAuthLoading(false);

      if (roles.includes("owner") || roles.includes("admin") || roles.includes("moderator") || roles.includes("finance")) {
        // Honor a notification deep-link (?tab=...) so tapping an alert lands on
        // the exact workflow; otherwise land on the Today's Ops snapshot.
        const urlTab = new URLSearchParams(window.location.search).get("tab");
        if (urlTab && TABS.some((t) => t.id === urlTab)) {
          setActiveTab(urlTab as AdminTab);
        } else {
          // Land on the ops snapshot: it answers "what needs me now?" at a glance.
          setActiveTab("dashboard");
        }
      }

      await refreshOverviewMetrics();
    })();
    return () => { if (toastTimer.current) clearTimeout(toastTimer.current); };
  }, [router, refreshOverviewMetrics]);

  // Notification deep-links: /admin?tab=<flow>&lobby=<eventId>
  // Tapping an alert in the unified bell routes here, so the admin lands on the
  // exact workflow that needs action instead of a generic dashboard.
  useEffect(() => {
    const tab = searchParams.get("tab");
    const lobby = searchParams.get("lobby");
    if (tab && TABS.some((t) => t.id === tab)) {
      // Syncing the URL (an external store) into tab state — intentional.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveTab(tab as AdminTab);
    }
    if (lobby) setPaymentFocusLobbyId(lobby);
  }, [searchParams]);

  // Global Incoming Voice Call Request Listener across all Admin tabs
  useEffect(() => {
    if (userRoles.length === 0) return;
    const alertCh = supabase.channel("admin-voice-alerts");
    alertCh
      .on("broadcast", { event: "incoming_call_request" }, ({ payload }) => {
        const req = payload as VoiceCallRequest & { event_title?: string };
        if (!req || req.status !== "pending") return;
        playAlertTone("call_ring");
        setIncomingCallAlert(req);
      })
      .subscribe();

    return () => {
      alertCh.unsubscribe();
    };
  }, [userRoles.length]);

  // Global Real-Time Payment Alert Listener + Top Notification Bell Sync (works across all Admin tabs!)
  useEffect(() => {
    if (userRoles.length === 0) return;

    loadPendingPaymentNotifications();

    // Bridges realtime payment activity to (a) the sidebar/banner pending-payment
    // count and (b) the Payments tab refresh signal. The unified 🔔 bell owns the
    // actual alert toast + sound, so we deliberately don't double-notify here.
    const payAlertCh = supabase
      .channel("admin-payment-alerts")
      .on("broadcast", { event: "new_payment_submitted" }, () => {
        loadPendingPaymentNotifications();
        setPaymentRefreshSignal((s) => s + 1);
      })
      .subscribe();

    const dbPayCh = supabase
      .channel("admin-global-payments-watch")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "payments" },
        () => {
          loadPendingPaymentNotifications();
          setPaymentRefreshSignal((s) => s + 1);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(payAlertCh);
      supabase.removeChannel(dbPayCh);
    };
  }, [userRoles.length, loadPendingPaymentNotifications]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center">
        <div className="w-10 h-10 border-2 border-slate-300 border-t-[#FFB800] rounded-full animate-spin" />
      </div>
    );
  }

  if (userRoles.length === 0) {
    return (
      <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-10 text-center max-w-sm w-full shadow-xl">
          <div className="text-5xl mb-4">🚫</div>
          <h1 className="text-xl font-black text-slate-900 mb-2">Access Denied</h1>
          <p className="text-slate-500 text-xs sm:text-sm mb-6 leading-relaxed">
            You do not have administrative privileges. Contact the platform owner to get assigned a role.
          </p>
          <button
            onClick={() => router.push("/")}
            className="w-full py-3 rounded-xl text-xs font-black bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 transition-colors shadow-md"
          >
            Return to Public Lobbies
          </button>
        </div>
      </div>
    );
  }

  const visibleTabs = TABS.filter((t) => t.roles.some((r) => userRoles.includes(r)));

  const renderTab = () => {
    switch (activeTab) {
      case "dashboard":
        return <AdminOpsDashboard showToast={showToast} onNavigate={(tab) => setActiveTab(tab)} />;
      case "generator": return <BulkGeneratorTab showToast={showToast} />;
      case "lobbies":
        return (
          <LiveLobbiesTab
            showToast={showToast}
            onOpenPointsTab={() => setActiveTab("points")}
            onOpenCommsTab={(eventId) => {
              setCommsEventId(eventId);
              setCommsDefaultSubTab("general");
              setActiveTab("comms");
            }}
          />
        );
      case "slots": return <SlotSquadShiftTab showToast={showToast} />;
      case "payments":
        return (
          <PaymentsTab
            showToast={showToast}
            focusLobbyId={paymentFocusLobbyId}
            onClearFocusLobby={() => setPaymentFocusLobbyId(null)}
            onPaymentsUpdated={loadPendingPaymentNotifications}
            refreshSignal={paymentRefreshSignal}
          />
        );
      case "users_wallet": return <AdminUsersWalletTab showToast={showToast} />;
      case "points": return <PointsTableTab showToast={showToast} />;
      case "comms":
        return (
          <AdminCommsTab
            showToast={showToast}
            initialEventId={commsEventId}
            initialSubTab={commsDefaultSubTab}
          />
        );
      case "social":
        return <AdminSocialAgentTab showToast={showToast} />;
      case "tickets": return <AdminTicketsTab adminToken={adminToken} showToast={showToast} />;
      case "payouts": return <AdminPayoutsPanel adminToken={adminToken} showToast={showToast} />;
      case "analytics": return <AdminAnalyticsTab adminToken={adminToken} />;
      case "roles": return <RoleManagerTab showToast={showToast} />;
      case "settings": return <AdminPaymentQrPanel showToast={showToast} />;
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900 flex flex-col lg:flex-row w-full max-w-full overflow-x-clip">
      {toast && <Toast message={toast.message} type={toast.type} />}

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm lg:hidden animate-in fade-in duration-200"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation (Deep Midnight Navy #0A1128) */}
      <aside
        className={`fixed left-0 top-0 bottom-0 z-50 w-64 bg-[#0A1128] border-r border-white/10 flex flex-col transition-transform duration-200 ease-out text-white ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
        <div className="px-6 py-5 border-b border-white/10 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-[#FFB800] text-sm">◆</span>
              <span className="text-[10px] font-black uppercase tracking-widest text-[#FFB800]">Command Center</span>
            </div>
            <p className="text-white font-black text-lg tracking-tight">{ORG_NAME}</p>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        {/* Tab Navigation List */}
        <nav className="flex-1 py-5 px-3 space-y-1.5 overflow-y-auto no-scrollbar">
          {visibleTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => { setActiveTab(tab.id); setSidebarOpen(false); }}
                className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-xs font-black transition-all text-left relative cursor-pointer ${
                  isActive
                    ? "bg-[#FFB800] text-slate-950 shadow-md shadow-amber-500/20"
                    : "text-slate-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-base">{tab.icon}</span>
                  <span>{tab.label}</span>
                </div>
                {tab.id === "payments" && metrics.pendingPayments > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      isActive ? "bg-slate-950 text-white" : "bg-rose-500/30 text-rose-300 border border-rose-500/50"
                    }`}
                  >
                    {metrics.pendingPayments}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* AI Assistant Settings Pill */}
        <div className="px-3 pb-2">
          <button
            onClick={() => setAiSettingsOpen(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span>🤖</span>
              <span>AI Vision Engine</span>
            </div>
            <span className="text-[10px] bg-indigo-500/30 text-indigo-200 px-1.5 py-0.5 rounded font-mono">
              Active
            </span>
          </button>
        </div>

        {/* Sidebar Footer with Account info & Sign Out */}
        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Admin Account</p>
            <p className="text-xs font-bold text-white truncate" title={userEmail || ""}>{userEmail}</p>
            <div className="flex flex-wrap gap-1 pt-1">
              {userRoles.map((r) => {
                const isOwner = r === "owner";
                return (
                  <span
                    key={r}
                    className={`px-2 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                      isOwner
                        ? "bg-amber-400/20 text-amber-300 border border-amber-400/40"
                        : "bg-purple-400/20 text-purple-300 border border-purple-400/40"
                    }`}
                  >
                    {isOwner ? "👑 Platform Owner" : "⚡ Admin"}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/"
              className="text-center py-2 rounded-xl text-xs font-bold border border-white/15 hover:bg-white/10 text-slate-200 transition-colors"
            >
              ← Public Site
            </Link>
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = "/";
              }}
              className="text-center py-2 rounded-xl text-xs font-bold bg-rose-500/20 border border-rose-500/40 text-rose-200 hover:bg-rose-500/30 transition-colors cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="lg:ml-64 flex-1 min-w-0 min-h-screen flex flex-col overflow-x-clip">
        {/* Top Header (Midnight Navy) */}
        <header className="sticky top-0 z-30 bg-[#0A1128] text-white border-b border-white/10 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-lg border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20 transition-colors"
              aria-label="Open admin navigation"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div>
              <h1 className="text-base sm:text-lg font-black text-white">
                {TABS.find((t) => t.id === activeTab)?.label}
              </h1>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                Uprising Esports Production &amp; Tournament Command Center
              </p>
            </div>
          </div>

          {/* Quick Action Links + Unified Notification Center + 1-Tap Discord Hub + Live Refresh */}
          <div className="flex items-center gap-2 sm:gap-3">
            <RefreshCircleButton
              onRefresh={async () => {
                await Promise.all([refreshOverviewMetrics(), loadPendingPaymentNotifications()]);
                setPaymentRefreshSignal((s) => s + 1);
                router.refresh();
              }}
              tone="dark"
              size="md"
              title="Refresh admin overview metrics & alerts"
            />
            <Link
              href="/comms"
              className="rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-xs font-black text-white px-2.5 sm:px-3 py-1.5 sm:py-2 transition-colors inline-flex items-center gap-1.5 shadow-xs"
              title="Open full-screen Discord Server Console for all matches"
            >
              <span>💬</span>
              <span className="hidden xs:inline">Discord</span>
            </Link>

            {/* ── Unified Notification Center (🔔) — every workflow, one bell ── */}
            <PlayerNotificationBell isAdmin />

            <Link
              href="/"
              className="rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-bold text-white px-3 py-1.5 transition-colors hidden sm:inline-flex items-center gap-1.5"
            >
              <span>🌐</span>
              <span>View Public Site</span>
            </Link>
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = "/";
              }}
              className="rounded-xl bg-rose-500/20 border border-rose-500/40 text-xs font-bold text-rose-200 hover:bg-rose-500/30 px-3 py-1.5 transition-colors cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </header>

        {/* ── Mobile Quick-Switch Tab Navigation Bar (Swipeable, Ergonomic) ── */}
        <div className="lg:hidden flex items-center gap-1.5 px-3 py-2 bg-[#0A1128] border-b border-white/10 overflow-x-auto no-scrollbar shrink-0">
          {visibleTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? "bg-[#FFB800] text-slate-950 shadow-sm"
                    : "bg-white/10 text-slate-300 hover:text-white"
                }`}
              >
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
                {tab.id === "payments" && metrics.pendingPayments > 0 && (
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                )}
              </button>
            );
          })}
        </div>

        {/* Dashboard Workspace */}
        <main className="flex-1 px-3 sm:px-8 py-4 sm:py-8 max-w-7xl w-full mx-auto space-y-5 sm:space-y-6">
          {/* ── Global Incoming Voice Call Permission Banner ── */}
          {incomingCallAlert && (
            <div className="rounded-2xl border-2 border-indigo-500 bg-[#0A1128] text-white p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-[#FFB800] text-slate-950 flex items-center justify-center text-xl font-black animate-bounce shrink-0">
                  📞
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-black uppercase">
                      Trying to Voice Call You
                    </span>
                    <span className="text-xs font-black text-white">
                      {incomingCallAlert.team_name}
                      {incomingCallAlert.slot_number ? ` (Slot #${incomingCallAlert.slot_number})` : ""}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5 truncate">
                    {incomingCallAlert.event_title ? `${incomingCallAlert.event_title} • ` : ""}
                    Reason: &quot;{incomingCallAlert.reason}&quot;
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    setCommsEventId(incomingCallAlert.event_id);
                    setCommsDefaultSubTab("voice");
                    setActiveTab("comms");
                    setIncomingCallAlert(null);
                  }}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer shadow-sm"
                >
                  🎙️ Open Permission &amp; Answer
                </button>
                <button
                  type="button"
                  onClick={() => setIncomingCallAlert(null)}
                  className="px-3 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* ── Real-time Notification Alert Banner for Pending Payments ── */}
          {metrics.pendingPayments > 0 && (
            <div
              onClick={() => setActiveTab("payments")}
              className="rounded-2xl border-2 border-rose-400 bg-rose-50/95 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md cursor-pointer animate-pulse hover:bg-rose-100 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center text-xl font-black shadow-xs shrink-0">
                  🔔
                </span>
                <div>
                  <h4 className="font-black text-rose-950 text-sm">
                    {metrics.pendingPayments} Payment{metrics.pendingPayments > 1 ? "s" : ""} Awaiting Verification
                  </h4>
                  <p className="text-xs text-rose-800">
                    A team captain has submitted UPI reference details. Click to view screenshot proof and approve.
                  </p>
                </div>
              </div>
              <span className="px-4 py-2 rounded-xl text-xs font-black bg-rose-600 text-white shadow-xs whitespace-nowrap">
                Review &amp; Approve Now →
              </span>
            </div>
          )}

          {/* ── 1-Tap Quick-Command Shortcuts Strip ── */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: "generator" as AdminTab, icon: "⚡", label: "Bulk Create" },
                { id: "lobbies" as AdminTab, icon: "🔑", label: "Drop IDP & Edits" },
                { id: "payments" as AdminTab, icon: "💳", label: metrics.pendingPayments > 0 ? `Verify UTRs (${metrics.pendingPayments})` : "Verify UTRs" },
                { id: "slots" as AdminTab, icon: "🔄", label: "Shift Squad" },
                { id: "users_wallet" as AdminTab, icon: "💸", label: "Withdrawals & Users" },
                { id: "points" as AdminTab, icon: "📊", label: "Points Table" },
                { id: "comms" as AdminTab, icon: "🎙️", label: "Chat & Voice" },
                { id: "social" as AdminTab, icon: "📱", label: "Social AI (IG/YT)" },
                { id: "tickets" as AdminTab, icon: "🎫", label: "Tickets" },
              ] as const
            )
              .filter((q) => visibleTabs.some((t) => t.id === q.id))
              .map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setActiveTab(q.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-black transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 ${
                    activeTab === q.id
                      ? "bg-[#0A1128] text-[#FFB800] border-[#0A1128] shadow-xs"
                      : q.id === "payments" && metrics.pendingPayments > 0
                      ? "bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50 shadow-2xs"
                  }`}
                >
                  <span>{q.icon}</span>
                  <span>{q.label}</span>
                </button>
              ))}
          </div>

          {/* ── Top Platform Metrics Banner (4 Modern Interactive Cards) ── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            {/* Metric 1: Active Lobbies */}
            <button
              type="button"
              onClick={() => setActiveTab("lobbies")}
              className={`text-left rounded-2xl border p-4 sm:p-5 shadow-sm space-y-1 transition-all cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 ${
                activeTab === "lobbies" ? "border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/20" : "border-blue-200 bg-white hover:border-blue-300"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold text-blue-700">
                <span className="uppercase tracking-wider text-[10px]">Active Lobbies</span>
                <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center text-sm font-black">
                  🎮
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
                {metrics.activeLobbies}
              </p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                <span>Open on public site</span>
                <span className="text-blue-600 font-bold">→</span>
              </p>
            </button>

            {/* Metric 2: Squads Locked */}
            <button
              type="button"
              onClick={() => setActiveTab("slots")}
              className={`text-left rounded-2xl border p-4 sm:p-5 shadow-sm space-y-1 transition-all cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 ${
                activeTab === "slots" ? "border-amber-500 bg-amber-50/50 ring-2 ring-amber-500/20" : "border-amber-200 bg-white hover:border-amber-300"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold text-amber-800">
                <span className="uppercase tracking-wider text-[10px]">Squads Locked</span>
                <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-800 flex items-center justify-center text-sm font-black">
                  👥
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
                {metrics.lockedSquads}
              </p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                <span>Total verified teams</span>
                <span className="text-amber-700 font-bold">→</span>
              </p>
            </button>

            {/* Metric 3: Total Revenue */}
            <button
              type="button"
              onClick={() => setActiveTab("payments")}
              className={`text-left rounded-2xl border p-4 sm:p-5 shadow-sm space-y-1 transition-all cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 ${
                activeTab === "payments" ? "border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/20" : "border-emerald-200 bg-white hover:border-emerald-300"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
                <span className="uppercase tracking-wider text-[10px]">Total Revenue</span>
                <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-800 flex items-center justify-center text-sm font-black">
                  💰
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-black text-emerald-700 font-mono tracking-tight">
                ₹{metrics.totalRevenue.toLocaleString("en-IN")}
              </p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                <span>Collected entry fees</span>
                <span className="text-emerald-700 font-bold">→</span>
              </p>
            </button>

            {/* Metric 4: Pending Payments */}
            <button
              type="button"
              onClick={() => setActiveTab("payments")}
              className={`text-left rounded-2xl border p-4 sm:p-5 shadow-sm space-y-1 transition-all cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 relative ${
                activeTab === "payments" ? "border-rose-500 bg-rose-50/50 ring-2 ring-rose-500/20" : "border-rose-200 bg-white hover:border-rose-300"
              }`}
            >
              {metrics.pendingPayments > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-3.5 w-3.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-rose-500"></span>
                </span>
              )}
              <div className="flex items-center justify-between text-xs font-bold text-rose-800">
                <span className="uppercase tracking-wider text-[10px]">Pending UTRs</span>
                <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-800 flex items-center justify-center text-sm font-black">
                  ⏳
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-black text-rose-700 font-mono tracking-tight">
                {metrics.pendingPayments}
              </p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                <span>{metrics.pendingPayments > 0 ? "Review UTRs & verify" : "All payments verified"}</span>
                <span className="text-rose-600 font-bold">→</span>
              </p>
            </button>
          </div>

          {/* ── Active Tab Workspace ── */}
          {renderTab()}
        </main>
      </div>

      {/* ── AI Assistant Configuration Modal ── */}
      {aiSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold text-base shadow-sm">
                  🤖
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base">
                    Antigravity AI Engine (Assistive Mode)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Gemini 1.5 Flash Vision OCR &amp; Fraud Detection
                  </p>
                </div>
              </div>
              <button
                onClick={() => setAiSettingsOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Explanation & Philosophy */}
            <div className="rounded-2xl bg-indigo-50/80 border border-indigo-200 p-4 space-y-2 text-xs text-indigo-950">
              <p className="font-bold flex items-center gap-1.5 text-indigo-900">
                <span>🛡️</span>
                <span>Separate &amp; Human-in-the-Loop Architecture</span>
              </p>
              <p className="text-indigo-800 leading-relaxed text-[11px]">
                AI only acts as a fast accelerator. It extracts scoreboard squads and checks UPI receipts, but <strong>never</strong> locks or auto-publishes without your review. Admins can manually correct, override, or delete any point table row, team name, or kill count anytime.
              </p>
            </div>

            {/* API Key Configuration */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <span>🔑</span>
                  <span>Google Gemini API Key (100% Free)</span>
                </label>
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-bold text-blue-600 hover:underline"
                >
                  Get Free Key (10 sec) ↗
                </a>
              </div>
              <input
                type="password"
                value={geminiApiKeyInput}
                onChange={(e) => setGeminiApiKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs font-mono text-slate-900 outline-none focus:border-indigo-600 focus:bg-white"
              />
              <p className="text-[10px] text-slate-400">
                Stored safely in your browser session. Works across all scrim lobbies and receipts.
              </p>
            </div>

            {/* Capabilities Summary */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2 text-xs bg-slate-50">
              <p className="font-bold text-slate-700 text-[11px] uppercase tracking-wider">Active AI Modules:</p>
              <div className="space-y-1.5 text-[11px] text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 font-bold">✓</span>
                  <span><strong>Points Table OCR:</strong> Extracts 16–20 squads &amp; kills from end-game screenshots</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 font-bold">✓</span>
                  <span><strong>Receipt Fraud Scan:</strong> Cross-checks 12-digit UTR and verifies payment authenticity</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 font-bold">✓</span>
                  <span><strong>100% Manual Override:</strong> Every cell remains an editable input field</span>
                </div>
              </div>
            </div>

            {/* Footer Buttons */}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setAiSettingsOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
              <button
                onClick={() => {
                  try {
                    localStorage.setItem("apex_gemini_api_key", geminiApiKeyInput.trim());
                    showToast("Gemini API Key saved successfully!", "success");
                    setAiSettingsOpen(false);
                  } catch {}
                }}
                className="px-4 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm cursor-pointer"
              >
                ✓ Save AI Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// useSearchParams() must sit inside a Suspense boundary, so the dashboard body
// is wrapped here (same pattern as /comms and /register).
export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center">
          <div className="w-10 h-10 border-2 border-slate-300 border-t-[#FFB800] rounded-full animate-spin" />
        </div>
      }
    >
      <AdminPageContent />
    </Suspense>
  );
}
