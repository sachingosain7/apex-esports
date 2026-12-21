"use client";

import { supabase } from "@/lib/supabase";
import {
  ORG_NAME,
  UPI_PAYEE_NAME,
  SUPPORT_WHATSAPP,
  SLOT_HOLD_SECONDS,
  CASHFREE_LIVE_ENABLED,
} from "@/lib/config";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { extractLobbyLabel } from "@/lib/matchIdp";
import { isCompletedLobbyRemovedAfter3Am } from "@/lib/lobbyLifecycle";
import { PlayerNotificationBell } from "@/components/PlayerNotificationBell";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { loadLocalPlayerProfile } from "@/lib/playerProfile";
import { authFetch } from "@/lib/authFetch";
import { usePaymentSettings } from "@/lib/appSettings";

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

type EvSummary = {
  id: string;
  kind?: string | null;
  title: string;
  starts_at: string;
  start_times?: string | null;
  entry_fee_paise: number;
  early_bird_fee_paise: number | null;
  early_bird_slots: number | null;
  max_slots: number;
  filled_slots: number;
  status: string;
  whatsapp_group_link?: string | null;
  is_published?: boolean;
  archived_at?: string | null;
};

type OrderResult = {
  order_id: string;
  expires_at: string;
  total_paise: number;
  bonus_discount_paise?: number;
};

type Phase = "details" | "paying" | "pending_verification" | "confirmed";

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

function formatINR(paise: number): string {
  return `₹${(paise / 100).toFixed(0)}`;
}

function extractErrorMessage(err: unknown): string {
  if (!err) return "An unknown error occurred. Please try again.";
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim().length > 0) return obj.message;
    if (typeof obj.error_description === "string") return obj.error_description;
    if (typeof obj.details === "string" && obj.details.trim().length > 0) return obj.details;
    if (typeof obj.hint === "string" && obj.hint.trim().length > 0) return `${obj.message || "Error"}: ${obj.hint}`;
    try {
      const s = JSON.stringify(err);
      if (s && s !== "{}") return s;
    } catch {}
  }
  return "Could not process request. Please check your connection and try again.";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function effectiveFee(ev: EvSummary): number {
  if (
    ev.early_bird_fee_paise !== null &&
    ev.early_bird_slots !== null &&
    ev.filled_slots < ev.early_bird_slots
  ) {
    return ev.early_bird_fee_paise;
  }
  return ev.entry_fee_paise;
}

function isEventBookable(ev: EvSummary): boolean {
  if (ev.archived_at || isCompletedLobbyRemovedAfter3Am(ev)) return false;
  const isStarted = new Date(ev.starts_at).getTime() <= Date.now();
  return (
    ev.status === "open" &&
    !isStarted &&
    ev.filled_slots < ev.max_slots &&
    ev.is_published !== false
  );
}

function buildUpiUri(total_paise: number, upiId: string): string {
  return (
    `upi://pay?pa=${encodeURIComponent(upiId)}` +
    `&pn=${encodeURIComponent(UPI_PAYEE_NAME)}` +
    `&am=${(total_paise / 100).toFixed(2)}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent("Uprising Esports Registration")}`
  );
}

// ─────────────────────────────────────────────
// Step Indicator
// ─────────────────────────────────────────────

function StepIndicator({ phase }: { phase: Phase }) {
  let step = 1;
  if (phase === "paying") step = 2;
  else if (phase === "pending_verification") step = 2;
  else if (phase === "confirmed") step = 3;

  const steps = [
    { num: 1, label: "Your team" },
    {
      num: 2,
      label: phase === "pending_verification" ? "Verifying UTR" : "Pay entry",
    },
    { num: 3, label: "Get room details" },
  ];

  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-3 mb-6 flex-wrap">
      {steps.map((s, i) => {
        const active = s.num === step;
        const done = s.num < step || (s.num === 2 && phase === "confirmed");

        return (
          <div key={s.num} className="flex items-center gap-1.5 sm:gap-2">
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
                active
                  ? "bg-[#FFB800] text-slate-950 shadow-sm"
                  : done
                  ? "bg-slate-200 text-slate-800"
                  : "bg-slate-100 text-slate-400"
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black ${
                  active
                    ? "bg-slate-950 text-white"
                    : done
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-300 text-slate-600"
                }`}
              >
                {done ? "✓" : s.num}
              </span>
              <span>{s.label}</span>
            </div>
            {i < steps.length - 1 && (
              <span className="text-slate-300 text-xs font-bold">→</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────
// Phase A — Details (With Auto-Save in LocalStorage)
// ─────────────────────────────────────────────

interface PhaseAProps {
  events: EvSummary[];
  unavailable: EvSummary[];
  loading: boolean;
  fetchError: string | null;
  onSubmit: (whatsapp: string, teamName: string) => void;
  submitting: boolean;
  submitError: string | null;
  isLoggedIn: boolean;
  currentUrl: string;
  existingRegistration?: {
    team_name: string;
    whatsapp: string;
    status: string;
    pay_status?: string;
    order_id?: string;
    event_title?: string;
    starts_at?: string;
    start_times?: string | null;
    registered_at?: string;
  } | null;
  isBookingAdditional: boolean;
  onStartAdditionalSlot: () => void;
  banInfo?: { banned: boolean; reason: string | null };
}

const LOCAL_STORAGE_TEAM_KEY = "apex_saved_team_name";
const LOCAL_STORAGE_WA_KEY = "apex_saved_whatsapp";

function PhaseADetails({
  events,
  unavailable,
  loading,
  fetchError,
  onSubmit,
  submitting,
  submitError,
  isLoggedIn,
  currentUrl,
  existingRegistration,
  isBookingAdditional,
  onStartAdditionalSlot,
  banInfo,
}: PhaseAProps) {
  const [whatsapp, setWhatsapp] = useState("");
  const [teamName, setTeamName] = useState("");
  const [touched, setTouched] = useState({ whatsapp: false, teamName: false });
  const [captainEmail, setCaptainEmail] = useState("");
  const [hasAutoLoaded, setHasAutoLoaded] = useState(false);
  const [showAutoSavedBadge, setShowAutoSavedBadge] = useState(false);

  useEffect(() => {
    try {
      const savedEmail = localStorage.getItem("apex_saved_email") || "";
      if (savedEmail) setCaptainEmail(savedEmail);
      supabase.auth.getUser().then(({ data }) => {
        if (data.user?.email && !savedEmail) {
          setCaptainEmail(data.user.email);
        }
      });
    } catch {}
  }, []);

  const handleCaptainEmailChange = (val: string) => {
    setCaptainEmail(val);
    try {
      localStorage.setItem("apex_saved_email", val.trim());
    } catch {}
  };

  // Auto-load saved team details & gamer profile on mount (only if not booking an additional slot)
  useEffect(() => {
    try {
      const prof = loadLocalPlayerProfile();
      if (!isBookingAdditional) {
        const savedTeam = localStorage.getItem(LOCAL_STORAGE_TEAM_KEY) || prof.squadName;
        const savedWa = localStorage.getItem(LOCAL_STORAGE_WA_KEY) || prof.whatsapp;
        if (savedTeam) setTeamName(savedTeam);
        if (savedWa) setWhatsapp(savedWa);
        if (savedTeam || savedWa) {
          setHasAutoLoaded(true);
        }
      } else {
        // Pre-fill phone but require a new team name
        const savedWa = localStorage.getItem(LOCAL_STORAGE_WA_KEY) || prof.whatsapp;
        if (savedWa) setWhatsapp(savedWa);
      }
    } catch {
      // LocalStorage unavailable
    }
  }, [isBookingAdditional]);

  const handleTeamNameChange = (val: string) => {
    setTeamName(val);
    setShowAutoSavedBadge(true);
    try {
      localStorage.setItem(LOCAL_STORAGE_TEAM_KEY, val);
    } catch {}
  };

  const handleWhatsappChange = (val: string) => {
    const digits = val.replace(/\D/g, "").slice(0, 10);
    setWhatsapp(digits);
    setShowAutoSavedBadge(true);
    try {
      localStorage.setItem(LOCAL_STORAGE_WA_KEY, digits);
    } catch {}
  };

  const handleClearSaved = () => {
    setTeamName("");
    setWhatsapp("");
    setHasAutoLoaded(false);
    setShowAutoSavedBadge(false);
    try {
      localStorage.removeItem(LOCAL_STORAGE_TEAM_KEY);
      localStorage.removeItem(LOCAL_STORAGE_WA_KEY);
    } catch {}
  };

  const whatsappValid = /^[6-9][0-9]{9}$/.test(whatsapp);
  const teamNameValid = teamName.trim().length >= 2 && teamName.trim().length <= 40;
  const canSubmit = whatsappValid && teamNameValid && events.length > 0 && !submitting && !banInfo?.banned;

  const totalPaise = events.reduce((acc, ev) => acc + effectiveFee(ev), 0);

  if (loading) {
    return (
      <div className="flex flex-col items-center gap-3 py-16">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-slate-200 border-t-[#FFB800]" />
        <p className="text-sm text-slate-500 font-medium">Loading tournament details…</p>
      </div>
    );
  }

  if (fetchError) {
    // No lobby selected (e.g. someone opened /register directly, or the link
    // lost its event ids). Don't strand them on a bare error — send them to the
    // lobby list or to their existing booking instead.
    if (fetchError.startsWith("No tournaments selected")) {
      return (
        <div className="flex flex-col items-center gap-4 py-10 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-[#D97706] text-2xl font-black">
            🎮
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-900">Pick a lobby to get started</h2>
            <p className="mt-1 text-xs text-slate-500 max-w-sm">
              Choose an open scrim or tournament, then come back here to lock your squad and pay.
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Link
              href="/#tournaments"
              className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-6 py-3 text-sm font-black text-slate-950 transition-colors shadow-md text-center"
            >
              Browse open lobbies →
            </Link>
            <Link
              href="/my-tournaments"
              className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-6 py-3 text-sm font-black text-slate-700 transition-colors text-center"
            >
              Already paid? Find my booking
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-center text-sm font-semibold text-red-700">
        {fetchError}
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-[#D97706] text-2xl font-black">
          👤
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-900">Sign in to register</h2>
          <p className="mt-1 text-xs text-slate-500 max-w-sm">
            Sign in to lock your team slot and view your live 3-Match IDP.
          </p>
        </div>
        <Link
          href={`/login?next=${encodeURIComponent(currentUrl)}`}
          className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-6 py-3 text-sm font-black text-slate-950 transition-colors shadow-md"
        >
          Sign In to Continue →
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {banInfo?.banned && (
        <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-xs text-red-900 space-y-1">
          <p className="font-black text-sm text-red-800">🚫 Account / Squad Banned</p>
          <p className="font-semibold">
            You have been restricted from booking tournament lobbies.{banInfo.reason ? ` Reason: ${banInfo.reason}` : ""}
          </p>
        </div>
      )}

      {/* Existing Registration Banner (Prevents Duplicate Registrations with Same Number/Email) */}
      {existingRegistration && !isBookingAdditional && (
        <div className="rounded-2xl border-2 border-emerald-500/30 bg-emerald-50/90 p-5 shadow-sm space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="text-2xl">🛡️</span>
              <div>
                <h3 className="text-sm font-black text-emerald-950 uppercase tracking-wider">
                  You are already registered in this lobby!
                </h3>
                <p className="text-xs text-emerald-700">
                  Your squad is already locked for this tournament.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-[11px] font-black bg-emerald-600 text-white shadow-xs">
              {existingRegistration.pay_status === "approved" || existingRegistration.status === "confirmed"
                ? "✓ Confirmed"
                : "⏳ Verification Pending"}
            </span>
          </div>

          <div className="rounded-xl bg-white border border-emerald-200/80 p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider">Registered Squad</p>
              <p className="text-base font-black text-slate-900 truncate">{existingRegistration.team_name}</p>
              {existingRegistration.event_title && (
                <p className="text-xs font-extrabold text-blue-700">
                  🎮 Lobby: {existingRegistration.event_title}
                </p>
              )}
              {existingRegistration.starts_at && (
                <p className="text-xs font-bold text-slate-800">
                  📅 Date &amp; Time:{" "}
                  {new Date(existingRegistration.starts_at).toLocaleString("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                    hour12: true,
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                  {existingRegistration.start_times ? ` (${existingRegistration.start_times})` : ""}
                </p>
              )}
              <p className="text-xs text-slate-600 font-medium">
                Contact: +91 {existingRegistration.whatsapp.replace("+91", "").slice(-10)}
              </p>
            </div>
            <Link
              href="/my-tournaments"
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors shadow-xs shrink-0"
            >
              View Room ID & Passwords →
            </Link>
          </div>

          <div className="pt-2 border-t border-emerald-200/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-700 font-semibold">
              Want to register an additional squad or lineup in this lobby?
            </p>
            <button
              type="button"
              onClick={onStartAdditionalSlot}
              className="px-4 py-2 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs transition-colors shadow-xs cursor-pointer shrink-0"
            >
              + Book Additional Slot / Second Squad
            </button>
          </div>
        </div>
      )}

      {/* Additional Slot Mode Guidance Banner */}
      {isBookingAdditional && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50/90 p-4 space-y-1.5 text-xs text-amber-950 shadow-xs">
          <p className="font-black flex items-center gap-1.5 text-sm text-amber-900">
            <span>⚡</span>
            <span>Booking Additional Slot (Second Squad)</span>
          </p>
          <p className="text-amber-800 leading-relaxed text-[11px]">
            Each additional squad requires a separate <strong>₹{formatINR(totalPaise)}</strong> entry payment. Enter your second squad&apos;s team name and scan the QR code to submit a <strong>fresh, unique 12-digit UTR</strong>. Re-using the same UTR or payment screenshot will be blocked.
          </p>
        </div>
      )}

      {/* Auto-save notification pill */}
      {!isBookingAdditional && (hasAutoLoaded || showAutoSavedBadge) && (
        <div className="flex items-center justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-800 font-semibold shadow-xs">
          <span className="flex items-center gap-1.5">
            <span>💾</span>
            <span>Progress auto-saved — no need to re-type on reload</span>
          </span>
          <button
            type="button"
            onClick={handleClearSaved}
            className="text-[11px] font-bold text-slate-500 hover:text-rose-600 underline cursor-pointer"
          >
            Clear
          </button>
        </div>
      )}

      {/* Hide the input form if already registered unless user explicitly requested to book an additional slot */}
      {existingRegistration && !isBookingAdditional ? (
        <div className="text-center py-4">
          <p className="text-xs text-slate-500">
            To view credentials, click <strong>View Room ID & Passwords</strong> above, or click <strong>+ Book Additional Slot</strong> to register another team.
          </p>
        </div>
      ) : (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit(whatsapp, teamName);
        }}
        className="space-y-6"
      >
        {/* Section 1: Your team */}
        <div className="space-y-3.5">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-md bg-slate-900 text-white font-black text-xs flex items-center justify-center">
              1
            </span>
            <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Your team
            </h2>
          </div>

          {/* Team Name Input */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700">Team name</label>
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => handleTeamNameChange(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, teamName: true }))}
              placeholder="e.g. Jojo esports"
              maxLength={40}
              className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:text-slate-400 ${
                touched.teamName && !teamNameValid
                  ? "border-red-400 focus:border-red-500"
                  : "border-slate-300 focus:border-blue-600"
              }`}
            />
            {touched.teamName && !teamNameValid && (
              <p className="text-[11px] text-red-500 font-medium">
                Team name must be between 2 and 40 characters.
              </p>
            )}
          </div>

          {/* WhatsApp Number Input */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700">WhatsApp number</label>
            <div className="flex items-center">
              <span className="flex h-[42px] items-center rounded-l-xl border border-r-0 border-slate-300 bg-slate-100 px-3.5 text-sm font-bold text-slate-600">
                +91
              </span>
              <input
                type="tel"
                required
                value={whatsapp}
                onChange={(e) => handleWhatsappChange(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, whatsapp: true }))}
                placeholder="7565432121"
                inputMode="numeric"
                maxLength={10}
                className={`flex-1 rounded-r-xl border bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:text-slate-400 ${
                  touched.whatsapp && !whatsappValid
                    ? "border-red-400 focus:border-red-500"
                    : "border-slate-300 focus:border-blue-600"
                }`}
              />
            </div>
            {touched.whatsapp && !whatsappValid && (
              <p className="text-[11px] text-red-500 font-medium">
                Enter a valid 10-digit Indian mobile number.
              </p>
            )}
            <p className="text-[11px] text-slate-500">
              Your 3-Match IDP &amp; WhatsApp group link are sent here after admin verification.
            </p>
          </div>

          {/* Captain Gmail Input */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Captain Gmail (For Match IDP Email Alerts ✉️)</label>
              <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full font-bold">
                Email Alerts
              </span>
            </div>
            <input
              type="email"
              value={captainEmail}
              onChange={(e) => handleCaptainEmailChange(e.target.value)}
              placeholder="e.g. captain@gmail.com"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-600"
            />
            <p className="text-[11px] text-slate-500">
              When Room ID &amp; Password are released, match credentials will be forwarded directly to your Gmail inbox!
            </p>
          </div>
        </div>

        {/* Section 2: Your lobbies */}
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md bg-slate-900 text-white font-black text-xs flex items-center justify-center">
                2
              </span>
              <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                Your lobbies ({events.length})
              </h2>
            </div>
            <Link href="/" className="text-xs font-bold text-blue-600 hover:underline">
              Change selection
            </Link>
          </div>

          <div className="space-y-2">
            {events.map((ev) => {
              const fee = effectiveFee(ev);
              const slotsLeft = ev.max_slots - ev.filled_slots;
              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 text-sm truncate">{ev.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{formatDate(ev.starts_at)}</p>
                    <p className="text-[11px] text-blue-600 font-bold mt-1">
                      {slotsLeft} slots left
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-base font-black text-slate-900 font-mono">
                      {formatINR(fee)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Total summary */}
          <div className="flex items-center justify-between rounded-xl bg-blue-50/80 border border-blue-200 p-3.5">
            <span className="text-xs font-bold text-blue-900 uppercase tracking-wider">
              Total Entry Fee
            </span>
            <span className="text-xl font-black text-blue-700 font-mono">
              {formatINR(totalPaise)}
            </span>
          </div>
        </div>

        {submitError && (
          <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-600">
            {submitError}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full py-3.5 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-sm transition-all shadow-md shadow-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
        >
          {submitting ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
              <span>Holding your slot…</span>
            </>
          ) : (
            `Continue to payment (${formatINR(totalPaise)})`
          )}
        </button>
      </form>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Countdown hook
// ─────────────────────────────────────────────

function useCountdown(expiresAt: string | null): number {
  const [secondsLeft, setSecondsLeft] = useState<number>(SLOT_HOLD_SECONDS);

  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  return secondsLeft;
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ─────────────────────────────────────────────
// Phase B — Scan & Pay (ONLY QR, NO PERSONAL NAMES)
// ─────────────────────────────────────────────

interface PhaseBProps {
  order: OrderResult;
  events: EvSummary[];
  teamName: string;
  whatsapp?: string;
  userId?: string | null;
  userEmail?: string | null;
  walletBalancePaise?: number;
  onWalletUpdated?: () => void;
  onSubmitted: (utr: string) => void;
  onAutoConfirmed: (utr: string) => void;
  onBack: () => void;
}

declare global {
  interface Window {
    Cashfree?: (opts: { mode: "sandbox" | "production" }) => {
      checkout: (opts: {
        paymentSessionId: string;
        redirectTarget?: "_modal" | "_self" | "_blank";
      }) => Promise<{ error?: { message?: string }; paymentDetails?: unknown }>;
    };
  }
}

function PhaseBPaying({
  order,
  events,
  teamName,
  whatsapp,
  userId,
  userEmail,
  walletBalancePaise = 0,
  onWalletUpdated,
  onSubmitted,
  onAutoConfirmed,
  onBack,
}: PhaseBProps) {
  const [utr, setUtr] = useState("");
  const [utrTouched, setUtrTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [screenshotData, setScreenshotData] = useState<string | null>(null);
  const [detectingUtr, setDetectingUtr] = useState(false);
  const [detectedUtrInfo, setDetectedUtrInfo] = useState<string | null>(null);
  const [utrValidationStatus, setUtrValidationStatus] = useState<"idle" | "checking" | "valid" | "duplicate">("idle");
  const [utrErrorMessage, setUtrErrorMessage] = useState<string | null>(null);
  const [cashfreeBusy, setCashfreeBusy] = useState(false);
  const [cashfreeMsg, setCashfreeMsg] = useState<string | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  // Admin-managed payment QR + UPI ID (falls back to built-in defaults)
  const { qrUrl, upiId } = usePaymentSettings();

  // Restore saved UTR draft across browser reloads
  useEffect(() => {
    try {
      const savedUtr = localStorage.getItem(`apex_draft_utr_${order.order_id}`);
      if (savedUtr) setUtr(savedUtr);
    } catch {}
  }, [order.order_id]);

  const handleUtrChange = (val: string) => {
    const digits = val.replace(/\D/g, "").slice(0, 12);
    setUtr(digits);
    setUtrTouched(true);
    setError(null);
    try {
      localStorage.setItem(`apex_draft_utr_${order.order_id}`, digits);
    } catch {}

    if (digits.length === 12) {
      // 1. Immediate local cache check
      try {
        const existingStr = localStorage.getItem("apex_all_submissions");
        if (existingStr) {
          const list = JSON.parse(existingStr) as Array<{
            utr?: string;
            order_id?: string;
            teamName?: string;
            team_name?: string;
          }>;
          const match = list.find((item) => item.utr === digits && item.order_id !== order.order_id);
          if (match) {
            setUtrValidationStatus("duplicate");
            setUtrErrorMessage(
              `Duplicate UTR: This UTR was already submitted for team "${match.teamName || match.team_name}". Every tournament slot requires a separate payment.`
            );
            return;
          }
        }
      } catch {}

      // 2. Real-time DB RPC check
      setUtrValidationStatus("checking");
      supabase
        .rpc("validate_utr_availability", {
          p_utr: digits,
          p_order_id: order.order_id,
        })
        .then(({ data, error: rpcErr }) => {
          if (!rpcErr && data) {
            if (!data.available) {
              setUtrValidationStatus("duplicate");
              setUtrErrorMessage(
                data.message || "This UTR has already been submitted for another booking. Please make a fresh payment."
              );
            } else {
              setUtrValidationStatus("valid");
              setUtrErrorMessage(null);
            }
          } else {
            // Direct table fallback check
            supabase
              .from("payments")
              .select("order_id, utr, status")
              .eq("utr", digits)
              .neq("order_id", order.order_id)
              .maybeSingle()
              .then(({ data: payData }) => {
                if (payData && payData.status !== "rejected") {
                  setUtrValidationStatus("duplicate");
                  setUtrErrorMessage(
                    "This UTR has already been submitted for another booking. Each tournament slot requires a fresh payment."
                  );
                } else {
                  setUtrValidationStatus("valid");
                  setUtrErrorMessage(null);
                }
              });
          }
        });
    } else {
      setUtrValidationStatus("idle");
      setUtrErrorMessage(null);
    }
  };

  const secondsLeft = useCountdown(order.expires_at);
  const expired = secondsLeft === 0;

  const handlePayWithWallet = async () => {
    if (walletBusy) return;
    setWalletBusy(true);
    setWalletMsg(null);
    try {
      const res = await authFetch("/api/wallet/pay-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.order_id,
          userId: userId || undefined,
          email: userEmail || undefined,
          whatsapp,
          teamName,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.paid) {
        setWalletMsg(data?.message || "Wallet payment could not be completed.");
        setWalletBusy(false);
        return;
      }
      onWalletUpdated?.();
      onAutoConfirmed(data.utr || `WAL_${order.order_id.slice(0, 8)}`);
    } catch (err: unknown) {
      setWalletMsg((err as Error)?.message || "Network error paying with wallet.");
      setWalletBusy(false);
    }
  };

  const handleCashfreePay = async () => {
    if (cashfreeBusy) return;
    setCashfreeBusy(true);
    setCashfreeMsg(null);
    try {
      const savedEmail =
        userEmail ||
        (typeof window !== "undefined" ? localStorage.getItem("apex_saved_email") : null) ||
        "captain@uprisingesport.in";

      const createRes = await fetch("/api/payments/create-cashfree-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.order_id,
          userId: userId || undefined,
          teamName,
          whatsapp,
          email: savedEmail,
        }),
      });
      const createData = await createRes.json();

      if (!createRes.ok || !createData.success || !createData.paymentSessionId) {
        setCashfreeMsg(
          createData.configured === false
            ? "Cashfree keys not yet enabled on server — please use UPI QR & UTR below."
            : createData.message || "Could not launch instant payment. Use UPI QR below."
        );
        setCashfreeBusy(false);
        return;
      }

      // Load Cashfree v3 Web SDK on demand
      if (!window.Cashfree) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load Cashfree checkout SDK"));
          document.body.appendChild(script);
        });
      }

      if (!window.Cashfree) {
        throw new Error("Cashfree checkout SDK unavailable");
      }

      const cf = window.Cashfree({
        mode: createData.mode === "production" ? "production" : "sandbox",
      });
      const result = await cf.checkout({
        paymentSessionId: createData.paymentSessionId,
        redirectTarget: "_modal",
      });

      if (result?.error) {
        setCashfreeMsg(result.error.message || "Payment cancelled or interrupted.");
        setCashfreeBusy(false);
        return;
      }

      // Verify payment status cleanly server-to-server
      const verifyRes = await fetch("/api/payments/verify-cashfree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cfOrderId: createData.cfOrderId,
          orderId: order.order_id,
        }),
      });
      const verifyData = await verifyRes.json();

      if (verifyData.paid) {
        onAutoConfirmed(verifyData.utr || createData.cfOrderId);
      } else {
        setCashfreeMsg(
          verifyData.message ||
            "Payment still processing — wait a moment or check My Tournaments."
        );
      }
    } catch (err: unknown) {
      setCashfreeMsg(
        err instanceof Error ? err.message : "Payment could not be completed. Use UPI QR below."
      );
    } finally {
      setCashfreeBusy(false);
    }
  };

  // Immediately release slot in database when the 10-minute hold window expires (never cancel already-paid orders)
  useEffect(() => {
    if (expired && order.order_id) {
      supabase
        .from("registrations")
        .update({ status: "cancelled" })
        .eq("order_id", order.order_id)
        .neq("status", "confirmed")
        .then(() => {});
      supabase
        .from("orders")
        .update({ status: "cancelled" })
        .eq("id", order.order_id)
        .neq("status", "paid")
        .then(() => {});
      try { localStorage.removeItem("apex_active_booking_session"); } catch {}
    }
  }, [expired, order.order_id]);
  const upiUri = buildUpiUri(order.total_paise, upiId);
  const utrValid = /^\d{12}$/.test(utr);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(upiId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [upiId]);

  const handleAutoDetectUtr = async (imgOverride?: string) => {
    const targetImg = imgOverride || screenshotData;
    if (!targetImg || detectingUtr) return;
    setDetectingUtr(true);
    setDetectedUtrInfo(null);
    try {
      const res = await fetch("/api/ai/verify-payment-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: targetImg,
          expectedAmountRupees: order.total_paise / 100,
        }),
      });
      const data = await res.json();
      if (data.success && data.detectedUtr) {
        const cleanDigits = String(data.detectedUtr).replace(/\D/g, "").slice(0, 12);
        if (cleanDigits.length === 12) {
          handleUtrChange(cleanDigits);
          setDetectedUtrInfo(`✨ Extracted UTR ${cleanDigits} from ${data.appName || "receipt"}!`);
        } else {
          setDetectedUtrInfo("Found partial reference, please verify 12-digit UTR manually.");
        }
      } else {
        setDetectedUtrInfo(data.message || "Please enter the 12-digit UTR manually.");
      }
    } catch {
      setDetectedUtrInfo("Could not scan screenshot. Please enter UTR manually.");
    } finally {
      setDetectingUtr(false);
    }
  };

  const handleScreenshotChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Screenshot image size must be under 5MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const resStr = reader.result;
        setScreenshotData(resStr);
        if (utr.length === 0) {
          handleAutoDetectUtr(resStr);
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = useCallback(async () => {
    if (!utrValid || submitting) return;
    if (utrValidationStatus === "duplicate") {
      setError(utrErrorMessage || "This UTR has already been used for another booking.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const rawDigits = (whatsapp || "").replace(/\D/g, "").slice(-10) || "9999999999";
      let cleanPhone = rawDigits;

      // 0. Primary atomic RPC (with strict anti-duplicate UTR validation)
      for (const ev of events) {
        let { error: rpcErr } = await supabase.rpc("submit_tournament_registration", {
          p_order_id: order.order_id,
          p_event_id: ev.id,
          p_team_name: teamName,
          p_whatsapp: cleanPhone,
          p_utr: utr,
          p_amount_paise: effectiveFee(ev),
          p_screenshot_url: screenshotData || null,
        });

        // Auto-retry with +91 prefix if legacy check constraint is in database
        if (rpcErr && rpcErr.message.includes("orders_whatsapp_check")) {
          cleanPhone = `+91${rawDigits}`;
          const retryRes = await supabase.rpc("submit_tournament_registration", {
            p_order_id: order.order_id,
            p_event_id: ev.id,
            p_team_name: teamName,
            p_whatsapp: cleanPhone,
            p_utr: utr,
            p_amount_paise: effectiveFee(ev),
            p_screenshot_url: screenshotData || null,
          });
          rpcErr = retryRes.error;
        }

        if (rpcErr) {
          if (rpcErr.message.includes("duplicate_utr")) {
            throw new Error(
              rpcErr.message.replace(/^.*duplicate_utr:\s*/, "") ||
              "Duplicate UTR detected: This UTR has already been used for another tournament registration. Each slot requires a separate payment."
            );
          }
          if (rpcErr.message.includes("event_full")) {
            throw new Error(
              rpcErr.message.replace(/^.*event_full:\s*/, "") ||
              "This lobby just got full. Please pick another lobby."
            );
          }
          if (rpcErr.message.includes("orders_whatsapp_check")) {
            console.warn("orders_whatsapp_check legacy DB warning handled gracefully");
          } else {
            throw rpcErr;
          }
        }
      }

      // 1. Ensure order exists in orders table
      try {
        const { error: ordErr } = await supabase.from("orders").upsert({
          id: order.order_id,
          whatsapp: cleanPhone,
          total_paise: order.total_paise,
          status: "pending",
          expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        });
        if (ordErr && ordErr.message.includes("orders_whatsapp_check")) {
          await supabase.from("orders").upsert({
            id: order.order_id,
            whatsapp: `+91${rawDigits}`,
            total_paise: order.total_paise,
            status: "pending",
            expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          });
        }
      } catch {}

      // 2. Ensure registrations exist in registrations table
      try {
        for (const ev of events) {
          const { data: existingRegs } = await supabase
            .from("registrations")
            .select("id")
            .eq("order_id", order.order_id)
            .eq("event_id", ev.id);

          if (existingRegs && existingRegs.length > 0) {
            await supabase
              .from("registrations")
              .update({
                whatsapp: cleanPhone,
                team_name: teamName,
                status: "pending_payment",
                amount_paise: effectiveFee(ev),
              })
              .eq("id", existingRegs[0].id);
          } else {
            await supabase.from("registrations").insert({
              order_id: order.order_id,
              event_id: ev.id,
              whatsapp: cleanPhone,
              team_name: teamName,
              status: "pending_payment",
              amount_paise: effectiveFee(ev),
            });
          }
        }
      } catch {}

      // 2b. Ensure payment exists in payments table (with strict duplicate protection)
      try {
        const { data: existingPay } = await supabase
          .from("payments")
          .select("order_id, status")
          .eq("utr", utr)
          .maybeSingle();

        if (existingPay && existingPay.order_id !== order.order_id && existingPay.status !== "rejected") {
          throw new Error(
            `Duplicate UTR detected: This UTR (${utr}) has already been used for another booking. Every slot requires a fresh payment.`
          );
        }

        if (existingPay) {
          if (existingPay.order_id === order.order_id) {
            await supabase
              .from("payments")
              .update({
                amount_paise: order.total_paise,
                status: "pending_verification",
                screenshot_url: screenshotData || null,
              })
              .eq("utr", utr);
          }
        } else {
          await supabase.from("payments").insert({
            order_id: order.order_id,
            utr: utr,
            amount_paise: order.total_paise,
            status: "pending_verification",
            screenshot_url: screenshotData || null,
          });
        }
      } catch (err: unknown) {
        if ((err as Error)?.message?.includes("Duplicate UTR detected")) {
          throw err;
        }
      }

      // 3. Try submit_order_utr RPC as well
      try {
        await supabase.rpc("submit_order_utr", {
          p_order_id: order.order_id,
          p_utr: utr,
        });
      } catch {}

      // 4. Update events.filled_slots directly so homepage slot count reflects immediately
      try {
        for (const ev of events) {
          const { count } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true })
            .eq("event_id", ev.id)
            .eq("status", "confirmed");
          await supabase.from("events").update({ filled_slots: count || 0 }).eq("id", ev.id);
        }
      } catch {}

      // 5. Store in global shared submissions store (instantly visible in Admin Dashboard & My Tournaments)
      try {
        const existingStr = localStorage.getItem("apex_all_submissions");
        const existing: Array<{ utr: string }> = existingStr ? JSON.parse(existingStr) : [];
        const filtered = existing.filter((item) => item.utr !== utr);
        const newRecord = {
          utr: utr,
          amount_paise: order.total_paise,
          totalPaise: order.total_paise,
          pay_status: "pending_verification",
          status: "pending_verification",
          created_at: new Date().toISOString(),
          submittedAt: new Date().toISOString(),
          order_id: order.order_id,
          whatsapp: cleanPhone.replace("+91", ""),
          phone: cleanPhone,
          teamName: teamName,
          team_name: teamName,
          team_names: [teamName],
          event_titles: events.map((e) => e.title),
          event_ids: events.map((e) => e.id),
          events: events.map((e) => ({
            id: e.id,
            event_id: e.id,
            title: e.title,
            starts_at: e.starts_at,
          })),
          screenshot_url: screenshotData || null,
        };
        filtered.unshift(newRecord as never);
        localStorage.setItem("apex_all_submissions", JSON.stringify(filtered));
        localStorage.setItem("apex_active_booking_session", JSON.stringify(newRecord));
        localStorage.setItem("apex_last_lookup_query", utr);
        localStorage.setItem("apex_last_lookup_mode", "utr");
      } catch {}

      // 6. Save screenshot in local store for host view & persistence
      if (screenshotData) {
        try {
          localStorage.setItem(`apex_payment_ss_${utr}`, screenshotData);
        } catch {}
      }

      // 7. Clean up UTR draft
      try {
        localStorage.removeItem(`apex_draft_utr_${order.order_id}`);
      } catch {}

      // 8. Broadcast storage event & Supabase Realtime notification so Admin receives instant top-bar alert
      try {
        window.dispatchEvent(new Event("storage"));
      } catch {}

      try {
        const payAlertCh = supabase.channel("admin-payment-alerts");
        payAlertCh.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            payAlertCh
              .send({
                type: "broadcast",
                event: "new_payment_submitted",
                payload: {
                  utr,
                  amount_paise: order.total_paise,
                  team_name: teamName,
                  whatsapp: cleanPhone.replace("+91", ""),
                  order_id: order.order_id,
                  event_ids: events.map((e) => e.id),
                  event_titles: events.map((e) => e.title),
                  created_at: new Date().toISOString(),
                },
              })
              .finally(() => {
                setTimeout(() => payAlertCh.unsubscribe(), 1000);
              });
          }
        });
      } catch {}

      onSubmitted(utr);
    } catch (err: unknown) {
      const msg = extractErrorMessage(err);
      if (msg.includes("duplicate_utr") || msg.includes("already been used") || msg.includes("already been submitted")) {
        setUtrValidationStatus("duplicate");
        setUtrErrorMessage(msg);
        setError(msg);
      } else if (msg.includes("order_expired")) {
        setError("Your slot hold expired. Please go back and pick your slot again.");
      } else {
        setError(msg || "Could not submit payment reference.");
      }
      setSubmitting(false);
    }
  }, [utr, utrValid, submitting, utrValidationStatus, utrErrorMessage, order.order_id, order.total_paise, screenshotData, whatsapp, events, teamName, onSubmitted]);

  if (expired) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <span className="text-4xl">⏱️</span>
        <h2 className="text-lg font-black text-red-600">Slot hold expired</h2>
        <p className="text-xs text-slate-500">
          Your reservation expired. Return to the tournament list to re-select your lobby.
        </p>
        <button
          onClick={onBack}
          className="rounded-xl bg-slate-900 text-white font-bold px-5 py-2.5 text-xs"
        >
          ← Return to Tournament List
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 3 Step Instructions */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-black text-[10px] flex items-center justify-center shrink-0">
            1
          </span>
          <span>Scan the QR code below with any UPI app (GPay, PhonePe, Paytm, BHIM).</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-black text-[10px] flex items-center justify-center shrink-0">
            2
          </span>
          <span>Pay exactly {formatINR(order.total_paise)} before the countdown expires.</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-black text-[10px] flex items-center justify-center shrink-0">
            3
          </span>
          <span>Paste the 12-digit UTR below for Admin verification.</span>
        </div>
      </div>

      {order.bonus_discount_paise ? (
        <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-700">
          <span>🎁</span>
          <span>
            Referral bonus applied: −{formatINR(order.bonus_discount_paise)} (2.5% off this booking)
          </span>
        </p>
      ) : null}

      {/* Registrations summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
        <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
          Your reservation
        </p>
        {events.map((ev, i) => (
          <div key={ev.id} className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded bg-slate-900 text-white text-[10px] font-black flex items-center justify-center">
                {i + 1}
              </span>
              <div>
                <p className="font-bold text-slate-900">{teamName}</p>
                <p className="text-slate-500 text-[11px]">{ev.title}</p>
              </div>
            </div>
            <span className="font-black font-mono text-slate-900">
              {formatINR(effectiveFee(ev))}
            </span>
          </div>
        ))}
      </div>

      {/* App Wallet Balance Instant Pay Option */}
      <div className="rounded-3xl border border-amber-300 bg-gradient-to-br from-amber-50 to-white p-4 sm:p-5 space-y-2.5 shadow-sm">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[10px] font-black text-amber-900 uppercase tracking-wider">
              💰 Uprising App Wallet
            </span>
            <p className="text-xs font-bold text-slate-700 mt-1">
              Available Balance:{" "}
              <span className="font-mono font-black text-emerald-700">
                {formatINR(walletBalancePaise)}
              </span>
            </p>
          </div>
          {walletBalancePaise >= order.total_paise ? (
            <button
              type="button"
              onClick={handlePayWithWallet}
              disabled={walletBusy}
              className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs px-4 py-2.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
            >
              {walletBusy ? "Confirming Slot…" : `💰 Pay ${formatINR(order.total_paise)} from Wallet →`}
            </button>
          ) : (
            <Link
              href="/profile"
              className="rounded-xl border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 font-black text-xs px-3 py-2"
            >
              Recharge Wallet in Profile →
            </Link>
          )}
        </div>
        {walletMsg && (
          <p className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
            {walletMsg}
          </p>
        )}
      </div>

      {/* Instant Automated Cashfree Checkout Option (Shown only when Production Cashfree KYC is live) */}
      {CASHFREE_LIVE_ENABLED && (
        <div className="rounded-3xl border-2 border-emerald-400/50 bg-gradient-to-br from-[#0A132C] to-[#0E1D3F] p-5 text-white space-y-3 shadow-lg">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-0.5 text-[10px] font-black text-emerald-300 uppercase tracking-wider">
                ⚡ Instant Auto-Verify
              </span>
              <h3 className="text-base font-black text-white mt-1">
                Pay {formatINR(order.total_paise)} Instantly
              </h3>
              <p className="text-[11px] text-slate-300">
                GPay, PhonePe, Paytm UPI, Cards — auto-confirms slot in seconds with zero admin wait.
              </p>
            </div>
            <span className="text-2xl">⚡</span>
          </div>

          <button
            type="button"
            onClick={handleCashfreePay}
            disabled={cashfreeBusy}
            className="w-full py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm shadow-md transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
          >
            {cashfreeBusy ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                <span>Opening Secure Checkout…</span>
              </>
            ) : (
              <span>⚡ Pay {formatINR(order.total_paise)} via Cashfree →</span>
            )}
          </button>

          {cashfreeMsg && (
            <p className="text-[11px] font-semibold text-amber-200 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
              {cashfreeMsg}
            </p>
          )}
        </div>
      )}

      {/* Payment QR Code Card (ONLY CLEAN QR, NO PERSONAL DETAILS) */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-md flex flex-col items-center gap-4 text-center">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
            AMOUNT TO PAY
          </p>
          <p className="text-3xl font-black text-slate-900 font-mono tracking-tight mt-0.5">
            {formatINR(order.total_paise)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Official UPI Payment QR · Valid for {Math.round(SLOT_HOLD_SECONDS / 60)} minutes
          </p>
        </div>

        {/* Square Clean QR Matrix */}
        <div className="rounded-2xl bg-white p-3 border-2 border-slate-900/10 shadow-inner inline-flex items-center justify-center">
          <img
            src={qrUrl}
            alt="Uprising Esports Payment QR Code"
            className="w-52 h-52 sm:w-60 sm:h-60 object-contain rounded-xl"
          />
        </div>

        {/* Live Timer Pill */}
        <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-mono font-bold text-amber-800">
          <span>QR expires in:</span>
          <span className="font-black text-sm">{formatCountdown(secondsLeft)}</span>
        </div>

        {/* UPI ID Row */}
        <div className="w-full flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
          <p className="font-mono text-xs text-slate-700 truncate">{upiId}</p>
          <button
            type="button"
            onClick={handleCopy}
            className="rounded-lg bg-white border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-50 shadow-xs shrink-0 cursor-pointer"
          >
            {copied ? "Copied ✓" : "Copy UPI"}
          </button>
        </div>

        {/* 1-Tap UPI Apps */}
        <a
          href={upiUri}
          className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs sm:text-sm transition-colors shadow-md shadow-blue-500/20"
        >
          Open UPI App (GPay / PhonePe / Paytm) →
        </a>
      </div>

      {/* Enter 12-Digit UTR */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
        <div>
          <h3 className="text-sm font-black text-slate-900">Enter Payment Reference (UTR)</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            After completing the UPI payment, copy the 12-digit UTR from your app and paste it below:
          </p>
        </div>

        <input
          type="text"
          inputMode="numeric"
          maxLength={12}
          value={utr}
          onChange={(e) => handleUtrChange(e.target.value)}
          onBlur={() => setUtrTouched(true)}
          placeholder="e.g. 542198012345"
          className={`w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none transition-colors ${
            utrValidationStatus === "duplicate"
              ? "border-red-500 bg-red-50/50 focus:border-red-600"
              : utrValidationStatus === "valid"
              ? "border-emerald-500 bg-emerald-50/40 focus:border-emerald-600"
              : "border-slate-300 bg-slate-50 focus:border-blue-600 focus:bg-white"
          }`}
        />

        {/* Real-Time UTR Availability Feedback */}
        {utrValidationStatus === "checking" && (
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 animate-pulse">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
            <span>Verifying UTR uniqueness…</span>
          </div>
        )}

        {utrValidationStatus === "duplicate" && utrErrorMessage && (
          <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-xs text-red-700 space-y-1">
            <p className="font-black flex items-center gap-1.5 text-red-900">
              <span>🚫</span>
              <span>Duplicate UTR Detected</span>
            </p>
            <p className="font-medium leading-relaxed">{utrErrorMessage}</p>
          </div>
        )}

        {utrValidationStatus === "valid" && (
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
            <span>✓</span>
            <span>UTR available and valid for this booking.</span>
          </div>
        )}

        {/* Screenshot Upload for Instant Verification */}
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <span>📸</span>
              <span>Upload Payment Screenshot (Optional · Speeds up Approval)</span>
            </span>
            {screenshotData && (
              <button
                type="button"
                onClick={() => setScreenshotData(null)}
                className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>

          {screenshotData ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={screenshotData}
                    alt="Payment proof"
                    className="h-10 w-10 object-cover rounded-md border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs text-emerald-700 font-black truncate">Screenshot attached ✓</p>
                    <p className="text-[10px] text-slate-500">Fast-tracks approval by tournament hosts</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAutoDetectUtr()}
                  disabled={detectingUtr}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-black text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-50 shadow-2xs"
                >
                  {detectingUtr ? (
                    <span>Scanning…</span>
                  ) : (
                    <>
                      <span>✨</span>
                      <span>Auto-Detect UTR</span>
                    </>
                  )}
                </button>
              </div>
              {detectedUtrInfo && (
                <p className="text-[11px] font-bold text-indigo-700 bg-indigo-50/70 border border-indigo-100 rounded-lg p-2 flex items-center gap-1.5">
                  <span>ℹ️</span>
                  <span>{detectedUtrInfo}</span>
                </p>
              )}
            </div>
          ) : (
            <input
              type="file"
              accept="image/*"
              onChange={handleScreenshotChange}
              className="block w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer"
            />
          )}
        </div>

        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-red-600">
            {error}
          </p>
        )}

        <button
          onClick={handleConfirm}
          disabled={!utrValid || submitting || utrValidationStatus === "duplicate" || utrValidationStatus === "checking"}
          className="w-full py-3.5 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-sm transition-all shadow-md disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
        >
          {submitting ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
              <span>Submitting UTR…</span>
            </>
          ) : (
            "Submit 12-Digit UTR for Verification →"
          )}
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Phase Pending Verification (Strict Gate Before IDP & Group Link)
// ─────────────────────────────────────────────

interface PhasePendingProps {
  utr: string;
  orderId: string;
  events: EvSummary[];
  teamName: string;
  onApproved: () => void;
  onBookAdditional?: () => void;
}

function PhasePendingVerification({
  utr,
  orderId,
  events,
  teamName,
  onApproved,
  onBookAdditional,
}: PhasePendingProps) {
  const [isChecking, setIsChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Awaiting verification by Admin or Owner…");
  const [isRejected, setIsRejected] = useState(false);

  const checkStatus = useCallback(async () => {
    setIsChecking(true);
    try {
      // 0. Check localStorage sync (instant trigger when approved from /admin)
      try {
        const localStatus = localStorage.getItem(`apex_payment_status_${utr}`);
        if (localStatus === "approved") {
          onApproved();
          return;
        }
        if (localStatus === "rejected") {
          setIsRejected(true);
          setStatusMessage("Payment rejected by host. Please contact support.");
          return;
        }
      } catch {}

      // 1. Try public RPC check_payment_status
      const { data: rpcData } = await supabase.rpc("check_payment_status", {
        p_utr: utr,
      });

      if (rpcData && rpcData.found) {
        if (rpcData.status === "approved") {
          onApproved();
          return;
        }
        if (rpcData.status === "rejected") {
          setIsRejected(true);
          setStatusMessage("Payment rejected by host. Please contact support.");
          return;
        }
      }

      // 2. Direct fallback on payments table
      const { data: pay } = await supabase
        .from("payments")
        .select("status")
        .eq("utr", utr)
        .maybeSingle();

      if (pay) {
        if (pay.status === "approved") {
          onApproved();
          return;
        }
        if (pay.status === "rejected") {
          setIsRejected(true);
          setStatusMessage("Payment rejected by host. Please contact support.");
          return;
        }
      }

      // 3. Fallback on registrations table
      const { data: regs } = await supabase
        .from("registrations")
        .select("status")
        .eq("order_id", orderId);

      if (regs && regs.length > 0 && regs.every((r) => r.status === "confirmed")) {
        onApproved();
        return;
      }

      setStatusMessage("Awaiting verification by Admin or Owner…");
    } catch {
      // ignore network hiccup during polling
    } finally {
      setIsChecking(false);
    }
  }, [utr, orderId, onApproved]);

  // Set up auto-poll every 2.5s + Supabase Realtime channel + Storage listener
  useEffect(() => {
    checkStatus();
    const interval = setInterval(checkStatus, 2500);

    const onStorageChange = () => {
      try {
        const s = localStorage.getItem(`apex_payment_status_${utr}`);
        if (s === "approved") onApproved();
        else if (s === "rejected") setIsRejected(true);
      } catch {}
    };
    window.addEventListener("storage", onStorageChange);

    // Realtime postgres listener on payments row
    const channel = supabase
      .channel(`payment-status-${utr}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "payments",
          filter: `utr=eq.${utr}`,
        },
        (payload: { new?: { status?: string } }) => {
          if (payload.new?.status === "approved") {
            onApproved();
          } else if (payload.new?.status === "rejected") {
            setIsRejected(true);
            setStatusMessage("Payment rejected by host.");
          }
        }
      )
      .subscribe();

    return () => {
      clearInterval(interval);
      window.removeEventListener("storage", onStorageChange);
      supabase.removeChannel(channel);
    };
  }, [checkStatus, utr, onApproved]);

  return (
    <div className="space-y-6 text-center">
      {/* Pending Animated Status Card */}
      <div className="flex flex-col items-center gap-3">
        <div className="relative">
          <div className="w-16 h-16 rounded-3xl bg-amber-100 text-amber-700 flex items-center justify-center text-3xl font-black shadow-md">
            ⏳
          </div>
          <span className="absolute -top-1 -right-1 flex h-4 w-4">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-4 w-4 bg-amber-500" />
          </span>
        </div>

        <h2 className="text-2xl font-black text-slate-900">UTR Submitted for Verification</h2>
        <p className="text-xs sm:text-sm text-slate-600 max-w-md">
          Your payment reference has been recorded for Team:{" "}
          <strong className="text-slate-900">{teamName}</strong>.
        </p>

        <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-300 px-3.5 py-1 text-xs font-mono font-bold text-amber-900">
          <span>UTR: {utr}</span>
          <span className="text-amber-500">·</span>
          <span>{isRejected ? "REJECTED" : "PENDING APPROVAL"}</span>
        </div>
      </div>

      {/* Strict Security Gate Box */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5 text-left space-y-3.5 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="text-xl">🔒</span>
          <div>
            <h3 className="text-sm font-black text-amber-950 uppercase tracking-wider">
              Room Details &amp; WhatsApp Group Locked
            </h3>
            <p className="text-xs text-amber-800">
              Only approved payments receive official match credentials.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-white border border-amber-200 p-4 space-y-2 text-xs text-slate-700">
          <p className="font-semibold leading-relaxed">
            Both the <strong>Platform Owner</strong> and <strong>Admins</strong> have been notified
            of your submission. Once they review your transaction:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-slate-600 font-medium">
            <li>This screen will automatically update to <strong>Verified</strong>.</li>
            <li>Your Official Lobby WhatsApp Group Link will be unlocked.</li>
            <li>Your 3-Match Room ID &amp; Password schedule will be revealed.</li>
          </ul>
        </div>
      </div>

      {/* Real-time sync & manual refresh button */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-left">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600 glow-pulse shrink-0" />
          <p className="text-xs font-bold text-slate-700 truncate">{statusMessage}</p>
        </div>

        <button
          type="button"
          onClick={checkStatus}
          disabled={isChecking}
          className="rounded-xl bg-white border border-slate-300 hover:bg-slate-100 px-4 py-2 text-xs font-black text-slate-900 transition-colors shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
        >
          {isChecking ? (
            <>
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-900 border-t-transparent" />
              <span>Checking…</span>
            </>
          ) : (
            <>
              <span>🔄</span>
              <span>Check Status Now</span>
            </>
          )}
        </button>
      </div>

      {/* Host WhatsApp support button for fast approvals */}
      <div className="space-y-2 pt-2">
        <a
          href={`https://wa.me/${SUPPORT_WHATSAPP}?text=Hi+Host,+I+submitted+my+UTR:+${utr}+for+Team:+${encodeURIComponent(
            teamName
          )}.+Please+approve+my+payment.`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs sm:text-sm transition-colors shadow-md"
        >
          <span>💬</span>
          <span>Need Instant Approval? WhatsApp Host (+{SUPPORT_WHATSAPP})</span>
        </a>

        {onBookAdditional && (
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
              } catch {}
              onBookAdditional();
            }}
            className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 py-3 text-xs font-black text-amber-950 transition-colors shadow-xs cursor-pointer mt-1"
          >
            <span>➕</span>
            <span>Book An Additional Slot for This Tournament (Second Squad)</span>
          </button>
        )}

        <Link
          href="/"
          className="inline-block text-xs font-bold text-slate-500 hover:text-slate-800 transition-colors pt-2"
        >
          ← Return to Home (Your UTR is safe &amp; pending)
        </Link>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Phase C — Success (Unlocked After Admin / Owner Approval)
// ─────────────────────────────────────────────

interface PhaseCProps {
  utr: string;
  events: EvSummary[];
  teamName: string;
  onBookAdditional?: () => void;
}

function PhaseCSuccess({ utr, events, teamName, onBookAdditional }: PhaseCProps) {
  return (
    <div className="space-y-6 text-center">
      {/* Success Badge */}
      <div className="flex flex-col items-center gap-3">
        <div className="w-16 h-16 rounded-3xl bg-emerald-100 text-emerald-600 flex items-center justify-center text-3xl font-black shadow-md">
          ✓
        </div>
        <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-black">
          <span>✓</span>
          <span>Your slot has been paid and your slot has been assigned!</span>
        </div>
        <h2 className="text-2xl font-black text-slate-900">Slot Assigned &amp; Paid</h2>
        <p className="text-xs sm:text-sm text-slate-600">
          Verified by Host for Team: <strong className="text-slate-900">{teamName}</strong> · UTR: <span className="font-mono font-bold text-slate-800">{utr}</span>
        </p>
        <div className="pt-1">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold">
            <span>🔒</span>
            <span>Official Slot Number releases when host publishes the official Slot List</span>
          </span>
        </div>
      </div>

      {/* ── Where will IDP be given Box ── */}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 text-left space-y-4 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="text-xl">📍</span>
          <div>
            <h3 className="text-sm font-black text-emerald-950 uppercase tracking-wider">
              Where will your Room ID &amp; Password be given?
            </h3>
            <p className="text-xs text-emerald-800">
              Host releases credentials 15 minutes before every match.
            </p>
          </div>
        </div>

        {/* Step 1: Join Lobby WhatsApp Group */}
        <div className="rounded-xl bg-white border border-emerald-200/80 p-4 space-y-2.5">
          <p className="text-xs font-black text-slate-900">
            1. Join your Official Lobby WhatsApp Group:
          </p>
          <div className="space-y-2">
            {events.map((ev) => {
              const label = extractLobbyLabel(ev.title);
              return ev.whatsapp_group_link ? (
                <a
                  key={ev.id}
                  href={ev.whatsapp_group_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-black font-extrabold text-xs sm:text-sm py-2.5 px-4 transition-all shadow-md"
                >
                  <span className="flex items-center gap-2 truncate">
                    <span>📲</span>
                    <span className="truncate">Join Official {label} WhatsApp Group</span>
                  </span>
                  <span className="text-[10px] bg-black/20 px-2 py-0.5 rounded text-black font-mono shrink-0">
                    {label} Group ↗
                  </span>
                </a>
              ) : (
                <div
                  key={ev.id}
                  className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-500 flex items-center justify-between"
                >
                  <span>{label}: Group link will be shared by host</span>
                  <span className="text-[10px] text-amber-600 font-bold">Pending Host</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Step 2: 3 Matches IDP Schedule */}
        <div className="rounded-xl bg-white border border-emerald-200/80 p-4 space-y-2">
          <p className="text-xs font-black text-slate-900">
            2. 3 Matches = 3 Separate Room IDPs:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
              <p className="font-bold text-blue-700">🎮 Match 1</p>
              <p className="text-[10px] text-slate-500">IDP dropped 15m before</p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
              <p className="font-bold text-blue-700">🎮 Match 2</p>
              <p className="text-[10px] text-slate-500">IDP dropped 15m before</p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
              <p className="font-bold text-blue-700">🎮 Match 3</p>
              <p className="text-[10px] text-slate-500">IDP dropped 15m before</p>
            </div>
          </div>
        </div>
      </div>

      {/* Action links */}
      <div className="space-y-2.5">
        <Link
          href={`/my-tournaments?utr=${utr}`}
          className="flex items-center justify-center gap-2 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] py-3.5 text-sm font-black text-slate-950 transition-colors shadow-md"
        >
          <span>🔑</span>
          <span>View 3-Match IDP Live on Website →</span>
        </Link>

        {onBookAdditional && (
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
              } catch {}
              onBookAdditional();
            }}
            className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 py-3 text-xs font-black text-amber-950 transition-colors shadow-xs cursor-pointer"
          >
            <span>➕</span>
            <span>Book An Additional Slot for This Tournament (Second Squad)</span>
          </button>
        )}

        <Link
          href="/"
          onClick={() => {
            try {
              localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
            } catch {}
          }}
          className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white py-3 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          ← Return to Home (Book Another Lobby)
        </Link>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Inner Page Component
// ─────────────────────────────────────────────

const ACTIVE_SESSION_STORAGE_KEY = "apex_active_booking_session";

function RegisterContent() {
  const device = useDeviceProfile();
  const searchParams = useSearchParams();
  const eventParam = searchParams.get("e") || searchParams.get("event") || searchParams.get("resume") || "";

  const [phase, setPhase] = useState<Phase>("details");
  const [events, setEvents] = useState<EvSummary[]>([]);
  const [unavailableEvents, setUnavailableEvents] = useState<EvSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderResult | null>(null);
  const [teamName, setTeamName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [submittedUtr, setSubmittedUtr] = useState("");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authUserEmail, setAuthUserEmail] = useState<string | null>(null);
  const [walletBalancePaise, setWalletBalancePaise] = useState(0);
  const [banInfo, setBanInfo] = useState<{ banned: boolean; reason: string | null }>({ banned: false, reason: null });
  const [currentUrl, setCurrentUrl] = useState("/register");
  const [existingRegistration, setExistingRegistration] = useState<{
    team_name: string;
    whatsapp: string;
    status: string;
    pay_status?: string;
    order_id?: string;
    event_title?: string;
    starts_at?: string;
    start_times?: string | null;
    registered_at?: string;
  } | null>(null);
  const [isBookingAdditional, setIsBookingAdditional] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setCurrentUrl(window.location.pathname + window.location.search);
      const sp = new URLSearchParams(window.location.search);
      const cfOrderId = sp.get("cf_order_id");
      const orderIdParam = sp.get("order_id");
      if (cfOrderId && orderIdParam) {
        fetch("/api/payments/verify-cashfree", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cfOrderId, orderId: orderIdParam }),
        })
          .then((r) => r.json())
          .then((d) => {
            if (d?.paid) {
              setSubmittedUtr(d.utr || cfOrderId);
              setPhase("confirmed");
            }
          })
          .catch(() => {});
      }
    }
  }, []);

  // Restore active booking session across browser reloads ONLY if it matches the currently selected lobby(s)
  useEffect(() => {
    try {
      const requestedIds = eventParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const savedIds: string[] = Array.isArray(parsed.event_ids) ? parsed.event_ids : [];
        const matchesRequested =
          requestedIds.length === 0 ||
          (savedIds.length > 0 && requestedIds.every((id) => savedIds.includes(id)));

        if (!matchesRequested) {
          // User clicked a DIFFERENT lobby from Home — start fresh checkout instead of showing old booking!
          return;
        }

        if (parsed.utr && (parsed.phase === "pending_verification" || parsed.phase === "confirmed")) {
          setSubmittedUtr(parsed.utr);
          if (parsed.order_id) {
            setOrder({
              order_id: parsed.order_id,
              expires_at: parsed.expires_at,
              total_paise: parsed.total_paise,
            });
          }
          if (parsed.team_name) setTeamName(parsed.team_name);
          if (parsed.whatsapp) setWhatsapp(parsed.whatsapp);
          setPhase(parsed.phase);
        } else if (parsed.order_id && parsed.phase === "paying") {
          const isExpired = new Date(parsed.expires_at).getTime() < Date.now();
          if (!isExpired) {
            setOrder({
              order_id: parsed.order_id,
              expires_at: parsed.expires_at,
              total_paise: parsed.total_paise,
            });
            if (parsed.team_name) setTeamName(parsed.team_name);
            if (parsed.whatsapp) setWhatsapp(parsed.whatsapp);
            setPhase("paying");
          } else {
            localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          }
        }
      }
    } catch {}
  }, [eventParam]);

  // Check if current user or saved mobile is already registered in this event
  useEffect(() => {
    if (events.length === 0) return;
    const targetEventId = events[0].id;

    // 1. Check local storage cache
    try {
      const localSubsStr = localStorage.getItem("apex_all_submissions");
      if (localSubsStr) {
        const localSubs = JSON.parse(localSubsStr) as Array<{
          event_ids?: string[];
          events?: Array<{ id?: string }>;
          teamName?: string;
          team_name?: string;
          whatsapp?: string;
          phone?: string;
          status?: string;
          pay_status?: string;
          order_id?: string;
          submittedAt?: string;
          created_at?: string;
        }>;
        const match = localSubs.find((s) =>
          (Array.isArray(s.event_ids) && s.event_ids.includes(targetEventId)) ||
          (Array.isArray(s.events) && s.events.some((e) => e.id === targetEventId))
        );
        if (match) {
          setExistingRegistration({
            team_name: match.teamName || match.team_name || "Your Squad",
            whatsapp: match.whatsapp || match.phone || "",
            status: match.status || "pending_verification",
            pay_status: match.pay_status || "pending_verification",
            order_id: match.order_id,
            event_title: events[0].title,
            starts_at: events[0].starts_at,
            start_times: events[0].start_times,
            registered_at: match.submittedAt || match.created_at,
          });
        }
      }
    } catch {}

    // 2. Check Supabase database via RPC
    const savedWa = typeof window !== "undefined" ? localStorage.getItem(LOCAL_STORAGE_WA_KEY) : null;
    supabase.auth.getUser().then(({ data }) => {
      const userId = data.user?.id || null;
      if (savedWa || userId) {
        supabase
          .rpc("check_existing_registration", {
            p_event_id: targetEventId,
            p_whatsapp: savedWa || null,
            p_user_id: userId,
          })
          .then(({ data: checkData, error }) => {
            if (!error && checkData && checkData.registered) {
              setExistingRegistration({
                team_name: checkData.team_name,
                whatsapp: checkData.whatsapp,
                status: checkData.status,
                pay_status: checkData.pay_status,
                order_id: checkData.order_id,
                event_title: events[0].title,
                starts_at: events[0].starts_at,
                start_times: events[0].start_times,
              });
            }
          });
      }
    });
  }, [events]);

  const handleStartAdditionalSlot = useCallback(() => {
    setIsBookingAdditional(true);
    setPhase("details");
    setOrder(null);
    setSubmittedUtr("");
    setTeamName("");
    try {
      localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      localStorage.removeItem(LOCAL_STORAGE_TEAM_KEY);
    } catch {}
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const refreshWalletAndBan = useCallback(async (uid?: string | null, uemail?: string | null, uwa?: string | null) => {
    const p = new URLSearchParams();
    if (uid) p.set("userId", uid);
    if (uemail) p.set("email", uemail);
    if (uwa) p.set("whatsapp", uwa);
    if (!p.toString()) return;
    try {
      const res = await authFetch(`/api/wallet?${p.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (data?.success) {
        setWalletBalancePaise(Number(data.balancePaise) || 0);
        setBanInfo({ banned: Boolean(data.banned), reason: data.banReason || null });
      }
    } catch {}
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setIsLoggedIn(Boolean(data.user));
      setAuthUserId(data.user?.id || null);
      setAuthUserEmail(data.user?.email || null);
      const savedWa = typeof window !== "undefined" ? localStorage.getItem(LOCAL_STORAGE_WA_KEY) : null;
      refreshWalletAndBan(data.user?.id, data.user?.email, savedWa);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_ev, session) => {
      setIsLoggedIn(Boolean(session?.user));
      setAuthUserId(session?.user?.id || null);
      setAuthUserEmail(session?.user?.email || null);
    });
    return () => listener.subscription.unsubscribe();
  }, [refreshWalletAndBan]);

  useEffect(() => {
    let rawIds = eventParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawIds.length === 0) {
      try {
        const saved = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed.event_ids) && parsed.event_ids.length > 0) {
            rawIds = parsed.event_ids;
          }
        }
      } catch {}
    }

    if (rawIds.length === 0) {
      setLoading(false);
      setFetchError("No tournaments selected. Please choose a lobby from the homepage.");
      return;
    }

    setLoading(true);
    setFetchError(null);

    supabase
      .from("events")
      .select(
        "id, kind, title, starts_at, start_times, entry_fee_paise, early_bird_fee_paise, early_bird_slots, max_slots, filled_slots, status, is_published, archived_at, whatsapp_group_link"
      )
      .in("id", rawIds)
      .then(({ data, error }) => {
        setLoading(false);
        if (error) {
          setFetchError(error.message);
          return;
        }
        const rows = (data as EvSummary[]) || [];
        const bookable = rows.filter(isEventBookable);
        const nonBookable = rows.filter((ev) => !isEventBookable(ev));
        setEvents(bookable);
        setUnavailableEvents(nonBookable);
      });
  }, [eventParam]);

  const handleHoldSlot = useCallback(
    async (whatsapp: string, team: string) => {
      if (events.length === 0 || submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      setTeamName(team);
      setWhatsapp(whatsapp);

      try {
        const rawDigits = (whatsapp || "").replace(/\D/g, "").slice(-10) || "9999999999";
        let cleanPhone = rawDigits;
        let orderId: string | null = null;
        let expiresAt: string | null = null;
        let totalPaise: number = events.reduce((acc, ev) => acc + effectiveFee(ev), 0);
        let fullMsg: string | null = null;

        // Strategy 1: Try canonical create_order RPC
        try {
          const { data: ordData, error: ordError } = await supabase.rpc("create_order", {
            p_whatsapp: cleanPhone,
            p_events: events.map((ev) => ev.id),
            p_teams: events.map(() => team),
          });
          if (ordError?.message.includes("event_full")) {
            fullMsg = ordError.message.replace(/^.*event_full:\s*/, "");
          } else if (!ordError && ordData) {
            const d = ordData as { order_id?: string; id?: string; expires_at?: string; total_paise?: number };
            orderId = d.order_id || d.id || null;
            expiresAt = d.expires_at || null;
            if (d.total_paise) totalPaise = d.total_paise;
          }
        } catch {
          // fallback to next strategy
        }

        // Strategy 2: Try create_registration_order RPC
        if (!orderId && !fullMsg) {
          try {
            const { data: regData, error: regError } = await supabase.rpc("create_registration_order", {
              p_event_ids: events.map((e) => e.id),
              p_whatsapp: cleanPhone,
              p_team_name: team,
            });
            if (regError?.message.includes("event_full")) {
              fullMsg = regError.message.replace(/^.*event_full:\s*/, "");
            } else if (!regError && regData) {
              const d = regData as { order_id?: string; id?: string; expires_at?: string; total_paise?: number };
              orderId = d.order_id || d.id || null;
              expiresAt = d.expires_at || null;
              if (d.total_paise) totalPaise = d.total_paise;
            }
          } catch {
            // fallback to next strategy
          }
        }

        // A full lobby must NOT fall through to the direct-insert path (that would oversell).
        if (fullMsg) {
          throw new Error(fullMsg || "This lobby is already full. Please pick another lobby.");
        }

        // Strategy 3: Direct table insert fallback
        if (!orderId) {
          const generatedId =
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          const expiry = new Date(Date.now() + 10 * 60 * 1000).toISOString();

          try {
            let { data: insOrder, error: insOrderErr } = await supabase
              .from("orders")
              .insert({
                id: generatedId,
                whatsapp: cleanPhone,
                total_paise: totalPaise,
                status: "pending",
                expires_at: expiry,
              })
              .select("id, expires_at, total_paise")
              .single();

            if (insOrderErr && insOrderErr.message.includes("orders_whatsapp_check")) {
              cleanPhone = `+91${rawDigits}`;
              const retryOrder = await supabase
                .from("orders")
                .insert({
                  id: generatedId,
                  whatsapp: cleanPhone,
                  total_paise: totalPaise,
                  status: "pending",
                  expires_at: expiry,
                })
                .select("id, expires_at, total_paise")
                .single();
              insOrder = retryOrder.data;
              insOrderErr = retryOrder.error;
            }

            if (!insOrderErr && insOrder) {
              orderId = insOrder.id;
              expiresAt = insOrder.expires_at;
              totalPaise = insOrder.total_paise;

              const regRows = events.map((ev) => ({
                order_id: generatedId,
                event_id: ev.id,
                whatsapp: cleanPhone,
                team_name: team,
                status: "pending_payment",
                amount_paise: effectiveFee(ev),
              }));

              await supabase.from("registrations").insert(regRows);
            }
          } catch {
            // direct table insert failed, will use client session
          }

          // Guaranteed client session fallback if database policy restricts direct inserts
          if (!orderId) {
            orderId = generatedId;
            expiresAt = expiry;
          }
        }

        // Referral bonus discount (2.5% of the order, drawn from non-withdrawable
        // bonus credit). Idempotent; a no-op for guests or zero bonus.
        let bonusDiscountPaise = 0;
        if (orderId) {
          try {
            const { data: bonusRes } = await supabase.rpc("apply_referral_bonus_to_order", {
              p_order_id: orderId,
            });
            const bd = bonusRes as
              | { success?: boolean; applied_paise?: number; total_paise?: number }
              | null;
            if (bd && typeof bd.total_paise === "number") totalPaise = bd.total_paise;
            if (bd && typeof bd.applied_paise === "number") bonusDiscountPaise = bd.applied_paise;
          } catch {
            // Bonus is a bonus — it must never block a booking.
          }
        }

        const newOrder = {
          order_id: orderId,
          expires_at: expiresAt || new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          total_paise: totalPaise,
          bonus_discount_paise: bonusDiscountPaise,
        };
        setOrder(newOrder);
        setPhase("paying");

        try {
          localStorage.setItem(
            ACTIVE_SESSION_STORAGE_KEY,
            JSON.stringify({
              ...newOrder,
              team_name: team,
              whatsapp,
              phase: "paying",
              event_ids: events.map((e) => e.id),
            })
          );
        } catch {}

        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch (err: unknown) {
        setSubmitError(extractErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
    },
    [events, submitting]
  );

  const handleUtrSubmitted = useCallback((utr: string) => {
    setSubmittedUtr(utr);
    setPhase("pending_verification");
    try {
      const saved = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : {};
      localStorage.setItem(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify({ ...parsed, utr, phase: "pending_verification" })
      );
    } catch {}
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handlePaymentApproved = useCallback(() => {
    setPhase("confirmed");
    try {
      const saved = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : {};
      localStorage.setItem(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify({ ...parsed, phase: "confirmed" })
      );
    } catch {}
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleBack = useCallback(() => {
    if (order?.order_id) {
      try {
        supabase.from("registrations").update({ status: "cancelled" }).eq("order_id", order.order_id).then(() => {});
        supabase.from("orders").update({ status: "cancelled" }).eq("id", order.order_id).then(() => {});
      } catch {}
    }
    setPhase("details");
    setOrder(null);
    setSubmittedUtr("");
    setSubmitError(null);
    try {
      localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    } catch {}
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [order]);

  return (
    <div className={`min-h-screen flex flex-col ${device.isNativeApp ? "bg-[#060B19]" : "bg-[#F4F6FB]"}`}>
      {/* Top Navbar (Web Only; Native App uses NativeAppShell Header) */}
      <header className="upr-web-only sticky top-0 z-30 border-b border-white/10 upr-glass-nav text-white safe-top">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 sm:px-4 py-3 min-w-0">
          <Link href="/" className="upr-logo-wrap flex items-center gap-2 font-black text-base sm:text-lg min-w-0 shrink">
            <img
              src="/uprising-logo.jpg"
              alt={`${ORG_NAME} Logo`}
              className="upr-logo-motion w-7 h-7 rounded-lg object-cover border border-amber-400/40 shrink-0"
            />
            <span className="upr-logo-brand truncate">{ORG_NAME}</span>
          </Link>
          <div className="flex items-center gap-2 shrink-0">
            <PlayerNotificationBell />
            <Link
              href="/"
              onClick={() => {
                if (order?.order_id && phase === "paying") {
                  supabase.from("registrations").update({ status: "cancelled" }).eq("order_id", order.order_id).then(() => {});
                  supabase.from("orders").update({ status: "cancelled" }).eq("id", order.order_id).then(() => {});
                  try { localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY); } catch {}
                }
              }}
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span className="sm:hidden">← Lobbies</span>
              <span className="hidden sm:inline">← Back to tournaments</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Registration Content */}
      <main className="flex-1 py-8 sm:py-12 px-4">
        <div className="max-w-xl mx-auto space-y-6">
          <StepIndicator phase={phase} />

          {/* White Card Container */}
          <div className="rounded-3xl border border-slate-200/90 bg-white p-6 sm:p-8 shadow-xl">
            {phase === "details" && (
              <PhaseADetails
                events={events}
                unavailable={unavailableEvents}
                loading={loading}
                fetchError={fetchError}
                onSubmit={handleHoldSlot}
                submitting={submitting}
                submitError={submitError}
                isLoggedIn={isLoggedIn}
                currentUrl={currentUrl}
                existingRegistration={existingRegistration}
                isBookingAdditional={isBookingAdditional}
                onStartAdditionalSlot={handleStartAdditionalSlot}
                banInfo={banInfo}
              />
            )}

            {phase === "paying" && order && (
              <PhaseBPaying
                order={order}
                events={events}
                teamName={teamName}
                whatsapp={whatsapp}
                userId={authUserId}
                userEmail={authUserEmail}
                walletBalancePaise={walletBalancePaise}
                onWalletUpdated={() => refreshWalletAndBan(authUserId, authUserEmail, whatsapp)}
                onSubmitted={handleUtrSubmitted}
                onAutoConfirmed={(refUtr) => {
                  setSubmittedUtr(refUtr);
                  handlePaymentApproved();
                }}
                onBack={handleBack}
              />
            )}

            {phase === "pending_verification" && order && (
              <PhasePendingVerification
                utr={submittedUtr}
                orderId={order.order_id}
                events={events}
                teamName={teamName}
                onApproved={handlePaymentApproved}
                onBookAdditional={handleStartAdditionalSlot}
              />
            )}

            {phase === "confirmed" && (
              <PhaseCSuccess
                utr={submittedUtr}
                events={events}
                teamName={teamName}
                onBookAdditional={handleStartAdditionalSlot}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-slate-300 border-t-[#FFB800]" />
        </div>
      }
    >
      <RegisterContent />
    </Suspense>
  );
}
