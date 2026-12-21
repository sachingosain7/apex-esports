"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SITE_URL, SUPPORT_WHATSAPP } from "@/lib/config";
import { buildVoiceShareText, shareContent } from "@/lib/share";
import { MatchIDPSection } from "@/components/MatchIDPSection";
import { PublicPointsTableModal } from "@/components/PublicPointsTableModal";
import { LobbyCommsHub } from "@/components/LobbyCommsHub";
import PlayerTicketsPanel from "@/components/PlayerTicketsPanel";
import { PlayerNotificationBell } from "@/components/PlayerNotificationBell";
import { isCompletedLobbyRemovedAfter3Am } from "@/lib/lobbyLifecycle";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";
import {
  formatDateChipLabel,
  getIstDateKey,
  getTodayIstDateKey,
} from "@/lib/dateFilter";
import Link from "next/link";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type Registration = {
  registration_id: string;
  event_id: string;
  event_title: string;
  starts_at: string;
  idp_times: string | null;
  start_times: string | null;
  room_id: string | null;
  room_password: string | null;
  whatsapp_group_link: string | null;
  team_name: string;
  slot_number?: number;
  status: string;
  amount_paise: number;
  registered_at: string;
  whatsapp?: string | null;
  is_slot_list_published?: boolean;
  slot_list_image_url?: string | null;
  event_kind?: string | null;
  event_status?: string | null;
  archived_at?: string | null;
  isPast?: boolean;
};

type SearchMode = "utr" | "whatsapp";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const toIST = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

// ─────────────────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
      <div className="flex items-start justify-between">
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
  isLatest = false,
  onRefresh,
}: {
  reg: Registration;
  isLatest?: boolean;
  onRefresh?: () => void;
}) {
  const [showPoster, setShowPoster] = useState(false);
  const [commsOpen, setCommsOpen] = useState<false | "general" | "private" | "voice">(false);
  const isConfirmed = reg.status.toLowerCase() === "confirmed" || reg.status.toLowerCase() === "approved";

  return (
    <div
      className={`rounded-3xl border bg-white text-slate-900 p-5 sm:p-6 space-y-4 shadow-sm ${
        reg.isPast
          ? "border-slate-200 opacity-85"
          : isLatest
          ? "border-amber-300 ring-2 ring-amber-400/25 shadow-md"
          : "border-slate-200"
      }`}
    >
      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap mb-1.5">
            {isLatest && !reg.isPast && (
              <span className="rounded-full bg-[#FFB800] text-slate-950 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shadow-2xs">
                🆕 Latest Booking
              </span>
            )}
            {reg.isPast && (
              <span className="rounded-full bg-slate-200 text-slate-700 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider">
                🏁 Past Match
              </span>
            )}
            {isConfirmed &&
              (reg.is_slot_list_published && reg.slot_number ? (
                <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-black text-indigo-900 font-mono shadow-2xs">
                  🎯 Official Slot #{reg.slot_number}
                </span>
              ) : (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-black text-emerald-800">
                  ✓ Slot Assigned &amp; Paid (Slot # releases when published)
                </span>
              ))}
            {reg.is_slot_list_published && reg.slot_list_image_url && (
              <button
                type="button"
                onClick={() => setShowPoster(true)}
                className="rounded-full border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-900 px-2.5 py-0.5 text-xs font-extrabold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
              >
                <span>🖼️</span>
                <span>View Slot List Poster</span>
              </button>
            )}
            <span className="text-xs font-bold text-slate-500">
              Team: <strong className="text-slate-900">{reg.team_name}</strong>
            </span>
          </div>
          <h3 className="text-lg font-black text-slate-900 leading-snug">{reg.event_title}</h3>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-600 font-semibold">
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-slate-800 font-bold">
              <span>📅 Match:</span>
              <span>{toIST(reg.starts_at)} IST</span>
            </span>
            {reg.registered_at && (
              <span className="text-[11px] text-slate-400">
                Booked: {toIST(reg.registered_at)}
              </span>
            )}
          </div>
        </div>

        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-black tracking-wider border ${
            isConfirmed
              ? "border-emerald-300 bg-emerald-100 text-emerald-800"
              : "border-amber-300 bg-amber-100 text-amber-800"
          }`}
        >
          {isConfirmed ? "✓ CONFIRMED" : "⏳ PENDING VERIFICATION"}
        </span>
      </div>

      {/* ── Pending Verification Notice Banner ── */}
      {!isConfirmed && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 font-black text-xs sm:text-sm">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping" />
              <span>Awaiting Admin Payment Approval</span>
            </div>
            {onRefresh && (
              <RefreshCircleButton
                onRefresh={onRefresh}
                tone="gold"
                title="Refresh payment & IDP status"
              />
            )}
          </div>
          <p className="text-xs text-amber-800 leading-relaxed">
            Your slot for <strong>Team {reg.team_name}</strong> is reserved! Once admin reviews and confirms your payment reference, official Match ID, Password, and WhatsApp group link will unlock automatically below.
          </p>
          <div className="pt-1">
            <a
              href={`https://wa.me/${SUPPORT_WHATSAPP}?text=Hi%20Host,%20please%20verify%20my%20payment%20for%20Team%20${encodeURIComponent(reg.team_name)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2 px-3 transition-colors shadow-xs"
            >
              <span>💬 Contact Host on WhatsApp</span>
            </a>
          </div>
        </div>
      )}

      {/* ── 3-Match IDP & Lobby WhatsApp Group Section ── */}
      <MatchIDPSection
        eventId={reg.event_id}
        title={reg.event_title}
        roomId={reg.room_id}
        roomPassword={reg.room_password}
        whatsappGroupLink={reg.whatsapp_group_link}
        idpTimes={reg.idp_times}
        startTimes={reg.start_times}
        slotNumber={reg.slot_number}
        isConfirmed={isConfirmed}
        isSlotListPublished={Boolean(reg.is_slot_list_published)}
        teamName={reg.team_name}
        whatsapp={reg.whatsapp}
      />

      {/* ── Discord-Style Match Server Card (Verified Slot Holders Only) ── */}
      {isConfirmed ? (
        <div className="rounded-2xl border border-[#5865F2]/40 bg-[#1E1F22] p-4 text-white space-y-3 shadow-md">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded bg-[#5865F2] text-white text-[10px] font-black uppercase tracking-wider">
                  Discord Match Server
                </span>
                {reg.slot_number && (
                  <span className="px-2 py-0.5 rounded bg-[#FFB800] text-slate-950 text-[10px] font-black font-mono">
                    Slot #{reg.slot_number}
                  </span>
                )}
              </div>
              <h4 className="text-sm sm:text-base font-black text-white mt-1">
                Match Chat, Private Host DM &amp; Open Voice Lounge
              </h4>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                #general-chat · 🔒 Private Host DM (Gallery Photos) · 🔊 Open Discord Voice by Slot #
              </p>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
              <button
                type="button"
                onClick={() =>
                  shareContent({
                    title: `${reg.event_title} — Voice Chat`,
                    text: buildVoiceShareText({
                      lobbyTitle: reg.event_title,
                      eventId: reg.event_id,
                      channelTab: "voice",
                    }),
                    url: `${SITE_URL}/comms?event=${encodeURIComponent(reg.event_id)}&tab=voice`,
                  })
                }
                className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                title="Share direct voice chat invite link with teammates"
              >
                <span>📤</span>
                <span>Share Voice</span>
              </button>
              <button
                type="button"
                onClick={() => setCommsOpen("general")}
                className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm"
              >
                <span>💬</span>
                <span>Open Match Discord</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-white/10">
            <button
              type="button"
              onClick={() => setCommsOpen("general")}
              className="py-2 px-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] text-[11px] font-black text-slate-200 cursor-pointer truncate"
            >
              # General Chat
            </button>
            <button
              type="button"
              onClick={() => setCommsOpen("private")}
              className="py-2 px-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] text-[11px] font-black text-indigo-200 cursor-pointer truncate"
            >
              🔒 Host DM
            </button>
            <button
              type="button"
              onClick={() => setCommsOpen("voice")}
              className="py-2 px-2 rounded-lg bg-[#23A55A] hover:bg-[#1e8e4c] text-[11px] font-black text-white cursor-pointer truncate"
            >
              🔊 Join Voice
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-600">
          <span className="text-base">🔒</span>
          <span>
            <strong>Match Lobby Chat &amp; Voice Room:</strong> Unlocks automatically once your slot payment is confirmed for this lobby.
          </span>
        </div>
      )}

      {/* ── Slot Shift & Support Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-1 border-t border-slate-100 text-xs">
        <span className="text-[11px] text-slate-500 font-medium">
          Need to shift your slot number or match timing?
        </span>
        <a
          href={`https://wa.me/${SUPPORT_WHATSAPP}?text=Hi+Host,+I+want+to+request+a+slot+shift+for+Team+${encodeURIComponent(
            reg.team_name
          )}+in+${encodeURIComponent(reg.event_title)}.+Current+Slot:+${reg.slot_number || "Assigned"}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 transition-colors shadow-2xs cursor-pointer"
        >
          <span>🔄</span>
          <span>Request Slot Shift with Host</span>
        </a>
      </div>

      {/* ── Match-Exclusive Comms Drawer/Modal ── */}
      {commsOpen && isConfirmed && (
        <LobbyCommsHub
          eventId={reg.event_id}
          eventTitle={reg.event_title}
          mode="player"
          registrationId={reg.registration_id}
          teamName={reg.team_name}
          slotNumber={reg.slot_number}
          isConfirmed={isConfirmed}
          defaultTab={commsOpen}
          onClose={() => setCommsOpen(false)}
        />
      )}

      {/* ── Official Slot List Poster Lightbox Modal ── */}
      {showPoster && reg.slot_list_image_url && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="relative max-w-2xl w-full bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800 bg-slate-950/80">
              <div className="flex items-center gap-2">
                <span>🖼️</span>
                <span className="text-xs sm:text-sm font-black text-white">Official Slot List Graphic</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPoster(false)}
                className="h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm font-bold transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-3 overflow-auto flex-1 flex items-center justify-center bg-black/40">
              <img
                src={reg.slot_list_image_url}
                alt="Official Slot List Poster"
                className="max-h-[75vh] w-auto object-contain rounded-xl shadow-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Page Component
// ─────────────────────────────────────────────────────────────────────────────

export default function MyTournamentsPage() {
  const device = useDeviceProfile();
  const [mode, setMode] = useState<SearchMode>("utr");
  const [utrInput, setUtrInput] = useState("");
  const [waInput, setWaInput] = useState("");
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authWhatsapp, setAuthWhatsapp] = useState<string | null>(null);

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [results, setResults] = useState<Registration[] | null>(null);
  const [showPastHistory, setShowPastHistory] = useState(false);
  const [pastDateFilter, setPastDateFilter] = useState<string>(() => getTodayIstDateKey());
  const [pastFilterAllDates, setPastFilterAllDates] = useState(false);
  const [pointsModalOpen, setPointsModalOpen] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserEmail(data.user?.email ?? null);
      const meta = data.user?.user_metadata;
      if (meta?.whatsapp) setAuthWhatsapp(meta.whatsapp as string);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_ev, session) => {
      setUserEmail(session?.user?.email ?? null);
      const meta = session?.user?.user_metadata;
      if (meta?.whatsapp) setAuthWhatsapp(meta.whatsapp as string);
      else setAuthWhatsapp(null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const performLookup = useCallback(
    async (utr: string | null, whatsapp: string | null) => {
      setLoading(true);
      setLookupError(null);
      setResults(null);

      let rows: Registration[] = [];

      // Tier 1: Try database RPC lookup_my_tournaments
      try {
        const { data, error } = await supabase.rpc("lookup_my_tournaments", {
          p_utr: utr ?? null,
          p_whatsapp: whatsapp ?? null,
        });
        if (!error && data && Array.isArray(data)) {
          rows = (data as Registration[]) ?? [];
        }
      } catch {}

      // Tier 2: Direct Supabase Queries Fallback
      if (rows.length === 0) {
        try {
          if (utr) {
            // Find in payments table
            const { data: payRows } = await supabase
              .from("payments")
              .select("order_id, utr, status, amount_paise, created_at")
              .eq("utr", utr);

            if (payRows && payRows.length > 0) {
              const orderIds = payRows.map((p) => p.order_id).filter(Boolean);
              const { data: regRows } = await supabase
                .from("registrations")
                .select("id, event_id, order_id, team_name, whatsapp, status, amount_paise, created_at")
                .in("order_id", orderIds);

              if (regRows && regRows.length > 0) {
                const eventIds = Array.from(new Set(regRows.map((r) => r.event_id)));
                const { data: evRows } = await supabase
                  .from("events")
                  .select("id, kind, status, archived_at, title, starts_at, idp_times, start_times, room_id, room_password, whatsapp_group_link, is_slot_list_published, slot_range_start, custom_slot_assignments, slot_list_image_url")
                  .in("id", eventIds);

                const evMap = new Map((evRows || []).map((e) => [e.id, e]));

                rows = regRows.map((r, i) => {
                  const ev = evMap.get(r.event_id);
                  const pay = payRows.find((p) => p.order_id === r.order_id);
                  const isApproved = pay?.status === "approved" || r.status === "confirmed";
                  const customSlots = (ev?.custom_slot_assignments as Record<string, number>) || {};
                  const startSlot = (ev?.slot_range_start as number) || 5;
                  const isSlotPub = Boolean(ev?.is_slot_list_published);
                  const computedSlot = isSlotPub
                    ? (r as { slot_number?: number | null }).slot_number || customSlots[r.id] || customSlots[r.team_name] || (startSlot + i)
                    : undefined;

                  return {
                    registration_id: r.id,
                    event_id: r.event_id,
                    event_title: ev?.title || "Uprising Scrims Lobby",
                    starts_at: ev?.starts_at || new Date().toISOString(),
                    idp_times: ev?.idp_times || null,
                    start_times: ev?.start_times || null,
                    room_id: isApproved ? ev?.room_id || null : null,
                    room_password: isApproved ? ev?.room_password || null : null,
                    whatsapp_group_link: isApproved ? ev?.whatsapp_group_link || null : null,
                    team_name: r.team_name,
                    slot_number: computedSlot,
                    is_slot_list_published: isSlotPub,
                    slot_list_image_url: ev?.slot_list_image_url || null,
                    status: isApproved ? "confirmed" : "pending_verification",
                    amount_paise: r.amount_paise || pay?.amount_paise || 3000,
                    registered_at: r.created_at,
                    whatsapp: r.whatsapp,
                    event_kind: ev?.kind || null,
                    event_status: ev?.status || null,
                    archived_at: ev?.archived_at || null,
                  };
                });
              }
            }
          } else if (whatsapp) {
            // Find in registrations/orders by phone
            const rawPhone = whatsapp.replace(/\D/g, "");
            const last10 = rawPhone.slice(-10);
            const phoneVariants = [rawPhone, `+${rawPhone}`, `+91${last10}`, `91${last10}`, last10];

            const { data: regRows } = await supabase
              .from("registrations")
              .select("id, event_id, order_id, team_name, whatsapp, status, amount_paise, created_at")
              .in("whatsapp", phoneVariants);

            if (regRows && regRows.length > 0) {
              const orderIds = regRows.map((r) => r.order_id).filter(Boolean);
              let payOrderMap = new Map();
              if (orderIds.length > 0) {
                const { data: payRows } = await supabase
                  .from("payments")
                  .select("order_id, status")
                  .in("order_id", orderIds);
                if (payRows) {
                  payOrderMap = new Map(payRows.map((p) => [p.order_id, p.status]));
                }
              }

              // Only show if payment was submitted or confirmed
              const validRegs = regRows.filter(
                (r) => r.status === "confirmed" || payOrderMap.has(r.order_id)
              );
              if (validRegs.length === 0) return;

              const eventIds = Array.from(new Set(validRegs.map((r) => r.event_id)));
              const { data: evRows } = await supabase
                .from("events")
                .select("id, kind, status, archived_at, title, starts_at, idp_times, start_times, room_id, room_password, whatsapp_group_link, is_slot_list_published, slot_range_start, custom_slot_assignments, slot_list_image_url")
                .in("id", eventIds);

              const evMap = new Map((evRows || []).map((e) => [e.id, e]));

              rows = validRegs.map((r, i) => {
                const ev = evMap.get(r.event_id);
                const payStatus = payOrderMap.get(r.order_id);
                const isConfirmed = r.status === "confirmed" || payStatus === "approved";
                const customSlots = (ev?.custom_slot_assignments as Record<string, number>) || {};
                const startSlot = (ev?.slot_range_start as number) || 5;
                const isSlotPub = Boolean(ev?.is_slot_list_published);
                const computedSlot = isSlotPub
                  ? (r as { slot_number?: number | null }).slot_number || customSlots[r.id] || customSlots[r.team_name] || (startSlot + i)
                  : undefined;

                return {
                  registration_id: r.id,
                  event_id: r.event_id,
                  event_title: ev?.title || "Uprising Scrims Lobby",
                  starts_at: ev?.starts_at || new Date().toISOString(),
                  idp_times: ev?.idp_times || null,
                  start_times: ev?.start_times || null,
                  room_id: isConfirmed ? ev?.room_id || null : null,
                  room_password: isConfirmed ? ev?.room_password || null : null,
                  whatsapp_group_link: isConfirmed ? ev?.whatsapp_group_link || null : null,
                  team_name: r.team_name,
                  slot_number: computedSlot,
                  is_slot_list_published: isSlotPub,
                  slot_list_image_url: ev?.slot_list_image_url || null,
                  status: isConfirmed ? "confirmed" : "pending_verification",
                  amount_paise: r.amount_paise || 3000,
                  registered_at: r.created_at,
                  whatsapp: r.whatsapp,
                  event_kind: ev?.kind || null,
                  event_status: ev?.status || null,
                  archived_at: ev?.archived_at || null,
                };
              });
            }
          }
        } catch (e) {
          console.error("Direct fallback error:", e);
        }
      }

      // If no valid registrations found in database, rows remains empty.
      // We strictly do NOT fabricate phantom tournament cards or leak room credentials from client localStorage.

      // Check payment status from payments table for any pending items
      if (utr && rows.length > 0) {
        try {
          const { data: pay } = await supabase
            .from("payments")
            .select("status")
            .eq("utr", utr)
            .maybeSingle();
          if (pay && pay.status === "approved") {
            rows = rows.map((r) => ({ ...r, status: "confirmed" }));
          } else if (pay && pay.status !== "approved") {
            rows = rows.map((r) => ({ ...r, status: "pending_verification" }));
          }
        } catch {}
      }

      // Enrich with event lifecycle metadata (so past/3AM-removed lobbies separate cleanly from today's!)
      if (rows.length > 0) {
        try {
          const evIds = Array.from(new Set(rows.map((r) => r.event_id).filter(Boolean)));
          const { data: evMeta } = await supabase
            .from("events")
            .select("id, kind, status, archived_at")
            .in("id", evIds);
          const metaMap = new Map((evMeta || []).map((m) => [m.id, m]));
          const nowMs = Date.now();
          rows = rows.map((r) => {
            const meta = metaMap.get(r.event_id);
            const evKind = meta?.kind ?? r.event_kind ?? "scrim";
            const evStatus = meta?.status ?? r.event_status ?? "open";
            const evArchived = meta?.archived_at ?? r.archived_at ?? null;
            const startMs = new Date(r.starts_at).getTime();
            const removed3Am = isCompletedLobbyRemovedAfter3Am(
              {
                id: r.event_id,
                kind: evKind,
                status: evStatus,
                starts_at: r.starts_at,
                archived_at: evArchived,
              },
              nowMs
            );
            const concludedOlder =
              evStatus === "completed" ||
              evStatus === "cancelled" ||
              (!Number.isNaN(startMs) && evStatus !== "live" && nowMs - startMs > 3 * 60 * 60 * 1000 && evKind !== "league");
            return {
              ...r,
              event_kind: evKind,
              event_status: evStatus,
              archived_at: evArchived,
              isPast: Boolean(evArchived) || removed3Am || concludedOlder,
            };
          });
        } catch {}
      }

      setLoading(false);

      if (rows.length === 0) {
        setLookupError("No active registrations found for this reference. Please check the UTR or phone number.");
        return;
      }

      // Sort NEWEST / ACTIVE first so today's latest booking is strictly ON TOP!
      rows.sort((a, b) => {
        if (Boolean(a.isPast) !== Boolean(b.isPast)) return a.isPast ? 1 : -1;
        const regDiff = new Date(b.registered_at || b.starts_at).getTime() - new Date(a.registered_at || a.starts_at).getTime();
        if (regDiff !== 0) return regDiff;
        return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
      });
      setResults(rows);

      // Persist last lookup query across browser reloads
      try {
        const queryToSave = utr || (whatsapp ? whatsapp.replace(/^91/, "") : "");
        if (queryToSave) {
          localStorage.setItem("apex_last_lookup_query", queryToSave);
          localStorage.setItem("apex_last_lookup_mode", utr ? "utr" : "whatsapp");
        }
      } catch {}
    },
    []
  );

  // Check URL query parameter (e.g. ?q=... or ?utr=...) or cached search from previous session
  useEffect(() => {
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      let q = urlParams.get("q") || urlParams.get("utr");
      let savedMode: SearchMode = "utr";

      // If no URL parameter, restore from localStorage so page reload preserves the booking card
      if (!q) {
        try {
          const cachedQ = localStorage.getItem("apex_last_lookup_query");
          const cachedMode = localStorage.getItem("apex_last_lookup_mode") as SearchMode | null;
          if (cachedQ) {
            q = cachedQ;
            if (cachedMode === "whatsapp" || cachedMode === "utr") {
              savedMode = cachedMode;
            }
          } else {
            // Auto-detect from active booking session or submissions
            const activeRaw = localStorage.getItem("apex_active_booking_session");
            const allSubsRaw = localStorage.getItem("apex_all_submissions");
            if (activeRaw) {
              try {
                const act = JSON.parse(activeRaw);
                if (act.utr) {
                  q = act.utr;
                  savedMode = "utr";
                }
              } catch {}
            }
            if (!q && allSubsRaw) {
              try {
                const subs = JSON.parse(allSubsRaw);
                if (Array.isArray(subs) && subs.length > 0 && subs[0].utr) {
                  q = subs[0].utr;
                  savedMode = "utr";
                }
              } catch {}
            }
          }
        } catch {}
      }

      if (q) {
        const cleaned = q.replace(/\D/g, "");
        if (cleaned.length === 12) {
          setMode("utr");
          setUtrInput(cleaned);
          performLookup(cleaned, null);
        } else if (cleaned.length === 10) {
          setMode("whatsapp");
          setWaInput(cleaned);
          performLookup(null, "91" + cleaned);
        } else if (savedMode === "utr") {
          setMode("utr");
          setUtrInput(cleaned);
          if (cleaned.length >= 6) performLookup(cleaned, null);
        }
      }
    }

    const handleSync = () => {
      try {
        const cachedQ = localStorage.getItem("apex_last_lookup_query");
        if (cachedQ && cachedQ !== utrInput) {
          const cleaned = cachedQ.replace(/\D/g, "");
          if (cleaned.length === 12) {
            setMode("utr");
            setUtrInput(cleaned);
            performLookup(cleaned, null);
          }
        }
      } catch {}
    };
    window.addEventListener("storage", handleSync);
    window.addEventListener("focus", handleSync);
    return () => {
      window.removeEventListener("storage", handleSync);
      window.removeEventListener("focus", handleSync);
    };
  }, [performLookup]);

  // Auto-lookup if user has registered WhatsApp in metadata
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (authWhatsapp && !autoLoaded.current) {
      autoLoaded.current = true;
      performLookup(null, authWhatsapp);
    }
  }, [authWhatsapp, performLookup]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setFieldError(null);

      if (mode === "utr") {
        const cleaned = utrInput.replace(/\D/g, "");
        if (cleaned.length !== 12) {
          setFieldError("UTR must be exactly 12 digits.");
          return;
        }
        await performLookup(cleaned, null);
      } else {
        const cleaned = waInput.replace(/\D/g, "");
        if (cleaned.length !== 10) {
          setFieldError("Please enter a valid 10-digit WhatsApp number.");
          return;
        }
        await performLookup(null, "91" + cleaned);
      }
    },
    [mode, utrInput, waInput, performLookup]
  );

  return (
    <div
      className={`min-h-screen flex flex-col pb-24 ${
        device.isNativeApp ? "bg-[#060B19] text-slate-100" : "bg-[#F4F6FB] text-slate-900"
      }`}
    >
      {/* ── Navbar (Web Only; Native App uses NativeAppShell Header) ── */}
      <header className="upr-web-only sticky top-0 z-30 border-b border-white/10 upr-glass-nav text-white w-full safe-top">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 sm:px-6 py-3 min-w-0">
          <Link href="/" className="upr-logo-wrap flex items-center gap-2 font-black text-sm sm:text-lg min-w-0 shrink">
            <img
              src="/uprising-logo.jpg"
              alt={`${ORG_NAME} Logo`}
              className="upr-logo-motion w-7 h-7 rounded-lg object-cover border border-amber-400/40 shrink-0"
            />
            <span className="upr-logo-brand truncate">{ORG_NAME}</span>
          </Link>

          <nav className="flex items-center gap-1.5 sm:gap-3 text-xs sm:text-sm font-semibold shrink-0">
            <PlayerNotificationBell />
            <button
              type="button"
              onClick={() => setPointsModalOpen(true)}
              className="upr-shine rounded-lg border border-blue-400/40 bg-blue-500/20 hover:bg-blue-500/30 text-blue-200 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1 cursor-pointer shadow-xs shrink-0 whitespace-nowrap"
              title="View Live Standings & Points Table"
            >
              <span>📊</span>
              <span className="hidden xs:inline">Points Table</span>
            </button>
            <Link
              href="/"
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-[11px] sm:text-xs text-slate-200 hover:text-white transition-colors shrink-0 whitespace-nowrap"
            >
              Home
            </Link>
            {userEmail ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <Link
                  href="/profile"
                  className="hidden sm:inline-block rounded-full border border-white/20 bg-white/10 hover:bg-white/20 px-3 py-1 text-xs text-white truncate max-w-[140px] transition-colors"
                  title={userEmail}
                >
                  {userEmail}
                </Link>
                <Link
                  href="/profile"
                  className="sm:hidden rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-white"
                  title={userEmail}
                >
                  👤
                </Link>
                <button
                  type="button"
                  onClick={async () => {
                    await supabase.auth.signOut();
                    window.location.reload();
                  }}
                  className="text-[11px] sm:text-xs text-rose-300 hover:text-white font-bold px-2 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  title="Sign out"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <Link
                href="/login"
                className="upr-shine rounded-lg bg-[#FFB800] hover:bg-[#F59E0B] px-3 py-1.5 text-[11px] sm:text-xs font-black text-slate-950 shrink-0 whitespace-nowrap"
              >
                Sign In
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-12 space-y-6 sm:space-y-8">
        {/* ── Title Banner ── */}
        <div className="text-center space-y-2">
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold ${
              device.isNativeApp
                ? "border-amber-400/35 bg-amber-400/15 text-[#FFB800]"
                : "border-blue-200 bg-blue-50 text-blue-700"
            }`}
          >
            <span>🔑 LIVE 3-MATCH IDP PORTAL</span>
          </div>
          <h1
            className={`text-2xl sm:text-4xl font-black tracking-tight ${
              device.isNativeApp ? "text-white" : "text-slate-900"
            }`}
          >
            Find Your Room Credentials
          </h1>
          <p
            className={`text-xs sm:text-sm max-w-md mx-auto ${
              device.isNativeApp ? "text-slate-300" : "text-slate-500"
            }`}
          >
            Enter your 12-digit UPI UTR or WhatsApp number to unlock your 3-Match Room ID,
            Password &amp; Official Lobby WhatsApp Group.
          </p>
        </div>

        {/* ── Lookup Form Card ── */}
        <div className="rounded-3xl border border-slate-200/90 bg-white p-5 sm:p-8 shadow-xl space-y-5 text-slate-900">
          {/* Mode Toggle */}
          <div className="flex rounded-2xl bg-slate-100 p-1">
            <button
              onClick={() => {
                setMode("utr");
                setFieldError(null);
              }}
              className={`flex-1 rounded-xl py-2.5 text-xs sm:text-sm font-bold transition-all ${
                mode === "utr"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Search by UTR
            </button>
            <button
              onClick={() => {
                setMode("whatsapp");
                setFieldError(null);
              }}
              className={`flex-1 rounded-xl py-2.5 text-xs sm:text-sm font-bold transition-all ${
                mode === "whatsapp"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Search by WhatsApp
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {mode === "utr" ? (
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">
                  12-Digit UTR Number
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={utrInput}
                  onChange={(e) => {
                    setUtrInput(e.target.value.replace(/\D/g, "").slice(0, 12));
                    if (fieldError) setFieldError(null);
                  }}
                  placeholder="e.g. 542198012345"
                  maxLength={12}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors"
                />
                <p className="text-[11px] text-slate-500">
                  Found on your GPay / PhonePe / Paytm payment receipt.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">
                  10-Digit WhatsApp Number
                </label>
                <div className="flex items-center">
                  <span className="flex h-[42px] items-center rounded-l-xl border border-r-0 border-slate-300 bg-slate-100 px-3.5 text-sm font-bold text-slate-600">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={waInput}
                    onChange={(e) => {
                      setWaInput(e.target.value.replace(/\D/g, "").slice(0, 10));
                      if (fieldError) setFieldError(null);
                    }}
                    placeholder="7565432121"
                    maxLength={10}
                    className="flex-1 rounded-r-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Number entered during tournament checkout.
                </p>
              </div>
            )}

            {fieldError && (
              <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-red-600">
                {fieldError}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-sm transition-all shadow-md shadow-amber-500/20 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
                  <span>Fetching credentials…</span>
                </>
              ) : (
                "Unlock My 3-Match IDP & WhatsApp Group →"
              )}
            </button>
          </form>
        </div>

        {/* ── Lookup Error ── */}
        {lookupError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs sm:text-sm text-red-700 font-semibold flex items-start gap-2">
            <span>⚠️</span>
            <div>
              <p>{lookupError}</p>
              <a
                href={`https://wa.me/${SUPPORT_WHATSAPP}?text=Hi+Uprising+Esports,+I+need+help+finding+my+slot.`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-700 font-bold underline mt-1 inline-block"
              >
                Chat with host on WhatsApp →
              </a>
            </div>
          </div>
        )}

        {/* ── Skeletons while Loading ── */}
        {loading && (
          <div className="space-y-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        )}

        {/* ── Results ── */}
        {!loading && results !== null && (
          <div className="space-y-5">
            {results.length === 0 ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center space-y-3 shadow-sm">
                <span className="text-4xl">🔍</span>
                <h3 className="text-lg font-black text-slate-900">No active bookings found</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  We couldn&apos;t find an active registration with this reference. If you recently paid, please allow up to 2 minutes or reach out to WhatsApp support.
                </p>
                <div className="pt-2 flex justify-center gap-3">
                  <Link
                    href="/"
                    className="rounded-xl bg-[#FFB800] text-slate-950 font-bold px-5 py-2 text-xs"
                  >
                    Browse Tournaments
                  </Link>
                  <a
                    href={`https://wa.me/${SUPPORT_WHATSAPP}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-xl border border-slate-300 text-slate-700 font-bold px-4 py-2 text-xs hover:bg-slate-50"
                  >
                    WhatsApp Support
                  </a>
                </div>
              </div>
            ) : (
              (() => {
                const activeRegs = results.filter((r) => !r.isPast);
                const pastRegs = results.filter((r) => r.isPast);

                return (
                  <div className="space-y-5">
                    {activeRegs.length > 0 ? (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <h2
                            className={`text-base font-black uppercase tracking-wider ${
                              device.isNativeApp ? "text-white" : "text-slate-900"
                            }`}
                          >
                            Active &amp; Upcoming Lobbies ({activeRegs.length})
                          </h2>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full font-bold">
                              ✓ Latest on Top
                            </span>
                            <RefreshCircleButton
                              onRefresh={() =>
                                mode === "utr"
                                  ? performLookup(utrInput, null)
                                  : performLookup(null, waInput)
                              }
                              loading={loading}
                              tone={device.isNativeApp ? "dark" : "light"}
                              title="Refresh bookings, slots & IDPs"
                            />
                          </div>
                        </div>

                        {activeRegs.map((reg, idx) => (
                          <RegistrationCard
                            key={reg.registration_id}
                            reg={reg}
                            isLatest={idx === 0}
                            onRefresh={() => {
                              if (mode === "utr") performLookup(utrInput, null);
                              else performLookup(null, waInput);
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 font-semibold flex items-center justify-between gap-3 flex-wrap">
                        <span>
                          No active/upcoming matches right now. Showing your past concluded bookings below.
                        </span>
                        <Link
                          href="/#tournaments"
                          className="rounded-lg bg-[#0A1128] text-white font-black px-3.5 py-1.5 text-xs shrink-0"
                        >
                          Book Today&apos;s Lobby →
                        </Link>
                      </div>
                    )}

                    {pastRegs.length > 0 && (
                      <div className="space-y-3 pt-2 border-t border-slate-200">
                        <button
                          type="button"
                          onClick={() => setShowPastHistory((v) => !v)}
                          className="w-full rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-3 flex items-center justify-between text-xs font-extrabold text-slate-600 cursor-pointer transition-colors"
                        >
                          <span>
                            📂 Past / Completed Match History ({pastRegs.length}) — Old IDPs separated
                          </span>
                          <span>{showPastHistory || activeRegs.length === 0 ? "Hide ▲" : "View ▼"}</span>
                        </button>

                        {(showPastHistory || activeRegs.length === 0) && (() => {
                          const pastDates = Array.from(
                            new Set([
                              getTodayIstDateKey(),
                              ...pastRegs.map((r) => getIstDateKey(r.starts_at)).filter(Boolean),
                              pastDateFilter,
                            ])
                          ).sort((a, b) => b.localeCompare(a));

                          const visiblePast = pastFilterAllDates
                            ? pastRegs
                            : pastRegs.filter((r) => getIstDateKey(r.starts_at) === pastDateFilter);

                          return (
                            <div className="space-y-3">
                              {/* Date selector for Past History (Defaults to Today IST) */}
                              <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2 text-slate-900">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-600">
                                    📅 Past History Date
                                  </span>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPastDateFilter(getTodayIstDateKey());
                                        setPastFilterAllDates(false);
                                      }}
                                      className={`rounded-lg px-2.5 py-1 text-[11px] font-black cursor-pointer ${
                                        !pastFilterAllDates && pastDateFilter === getTodayIstDateKey()
                                          ? "bg-[#FFB800] text-slate-950"
                                          : "bg-slate-100 text-slate-700"
                                      }`}
                                    >
                                      Today
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPastFilterAllDates(true)}
                                      className={`rounded-lg px-2.5 py-1 text-[11px] font-black cursor-pointer ${
                                        pastFilterAllDates
                                          ? "bg-indigo-600 text-white"
                                          : "bg-slate-100 text-slate-700"
                                      }`}
                                    >
                                      All ({pastRegs.length})
                                    </button>
                                    <input
                                      type="date"
                                      value={pastDateFilter}
                                      onChange={(e) => {
                                        if (!e.target.value) return;
                                        setPastDateFilter(e.target.value);
                                        setPastFilterAllDates(false);
                                      }}
                                      className="rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-900 outline-none"
                                    />
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                                  {pastDates.map((dk) => {
                                    const cnt = pastRegs.filter((r) => getIstDateKey(r.starts_at) === dk).length;
                                    const active = !pastFilterAllDates && pastDateFilter === dk;
                                    return (
                                      <button
                                        key={dk}
                                        type="button"
                                        onClick={() => {
                                          setPastDateFilter(dk);
                                          setPastFilterAllDates(false);
                                        }}
                                        className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-bold cursor-pointer flex items-center gap-1 ${
                                          active
                                            ? "bg-[#0A1128] text-[#FFB800] font-black"
                                            : "bg-slate-100 text-slate-700"
                                        }`}
                                      >
                                        <span>{formatDateChipLabel(dk)}</span>
                                        <span className="opacity-80">({cnt})</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {visiblePast.length === 0 ? (
                                <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2 text-slate-900">
                                  <p className="text-xs font-bold text-slate-600">
                                    No past matches found for {formatDateChipLabel(pastDateFilter)}.
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setPastFilterAllDates(true)}
                                    className="rounded-xl bg-indigo-600 text-white font-black px-4 py-1.5 text-xs cursor-pointer"
                                  >
                                    Show All Past Matches ({pastRegs.length})
                                  </button>
                                </div>
                              ) : (
                                visiblePast.map((reg) => (
                                  <RegistrationCard
                                    key={reg.registration_id}
                                    reg={reg}
                                    onRefresh={() => {
                                      if (mode === "utr") performLookup(utrInput, null);
                                      else performLookup(null, waInput);
                                    }}
                                  />
                                ))
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        )}
      </main>

      {/* ── Support & Disputes — raise/track an issue (Phase 3.2) ── */}
      <section className="mx-auto w-full max-w-3xl px-3 sm:px-6 pb-10">
        <div className="rounded-3xl border border-white/10 bg-[#0A1128] p-4 sm:p-5 shadow-xl">
          <PlayerTicketsPanel
            title="Raise an issue / Dispute"
            user={{ email: userEmail, whatsapp: waInput.replace(/\D/g, "").slice(-10) || null }}
          />
        </div>
      </section>

      {/* ── Points Table Modal ── */}
      {pointsModalOpen && (
        <PublicPointsTableModal onClose={() => setPointsModalOpen(false)} />
      )}
    </div>
  );
}
