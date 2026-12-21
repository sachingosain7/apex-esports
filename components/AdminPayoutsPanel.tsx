"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

// ─────────────────────────────────────────────────────────────────────────────
// Phase 3.1 — Admin prize payout panel (approval-gated).
//
// Admin picks a lobby → the panel previews the computed prize list from the
// published standings → "Approve & Pay" credits each winner via the atomic
// wallet path (server route). Every payout is idempotent, so a double-click
// can never double-pay (already-paid winners report as such).
//
// Mounted by the integrator inside the admin dashboard; the adminToken prop
// carries the signed-in admin's Supabase access token (Bearer).
// ─────────────────────────────────────────────────────────────────────────────

type EventOption = {
  id: string;
  title: string;
  starts_at: string | null;
};

type ReviewRow = {
  placement: number;
  teamName: string;
  playerKey: string | null;
  whatsapp: string;
  prizePaise: number;
  alreadyPaid: boolean;
  paidAt: string | null;
};

type PreviewResponse = {
  success: boolean;
  message?: string;
  standingsReady?: boolean;
  event?: { id: string; title: string; prizePoolPaise: number };
  payouts?: ReviewRow[];
  totalPaise?: number;
  unpaidPaise?: number;
};

type PayoutResult = {
  placement: number;
  teamName: string;
  playerKey?: string | null;
  amountPaise?: number;
  status: "paid" | "already_paid" | "failed";
  reference?: string;
  balancePaise?: number;
  message?: string;
};

type DistributeResponse = {
  success: boolean;
  message?: string;
  paid?: number;
  alreadyPaid?: number;
  failed?: number;
  totalCreditedPaise?: number;
  results?: PayoutResult[];
};

interface AdminPayoutsPanelProps {
  adminToken: string;
  showToast?: (m: string, t: "success" | "error") => void;
}

const fmtINR = (paise: number) =>
  `₹${(Math.round(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉", 4: "🏅" };

function toIstDate(iso: string | null): string {
  if (!iso) return "Date TBA";
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export function AdminPayoutsPanel({ adminToken, showToast }: AdminPayoutsPanelProps) {
  const [events, setEvents] = useState<EventOption[]>([]);
  const [eventId, setEventId] = useState("");
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<DistributeResponse | null>(null);

  const toast = useCallback(
    (m: string, t: "success" | "error") => {
      showToast?.(m, t);
    },
    [showToast]
  );

  const loadEvents = useCallback(async () => {
    // Await the query first so the effect that calls this never sets state
    // synchronously (avoids a cascading render on mount).
    let list: EventOption[] = [];
    try {
      const { data } = await supabase
        .from("events")
        .select("id, title, starts_at")
        .neq("status", "archived")
        .order("starts_at", { ascending: false })
        .limit(60);
      list = (data as EventOption[]) || [];
    } catch {
      toast("Could not load lobbies", "error");
    }
    setEvents(list);
    setEventId((prev) => prev || list[0]?.id || "");
    setLoadingEvents(false);
  }, [toast]);

  const loadPreview = useCallback(
    async (id: string) => {
      if (!id || !adminToken) {
        setPreview(null);
        return;
      }
      setLoadingPreview(true);
      setLastResult(null);
      try {
        const res = await fetch(`/api/admin/distribute-prizes?eventId=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          cache: "no-store",
        });
        const data = (await res.json()) as PreviewResponse;
        if (!data?.success) {
          setPreview(null);
          toast(data?.message || "Could not load prize preview", "error");
          return;
        }
        setPreview(data);
      } catch {
        setPreview(null);
        toast("Error loading prize preview", "error");
      } finally {
        setLoadingPreview(false);
      }
    },
    [adminToken, toast]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (eventId) loadPreview(eventId);
  }, [eventId, loadPreview]);

  const handleApprovePay = async () => {
    if (!eventId || !adminToken) return;
    setBusy(true);
    setLastResult(null);
    try {
      const res = await fetch("/api/admin/distribute-prizes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ eventId, confirmAll: true }),
      });
      const data = (await res.json()) as DistributeResponse;
      if (!data?.success) {
        toast(data?.message || "Payout failed", "error");
        return;
      }
      setLastResult(data);
      toast(data.message || "Payouts processed", data.failed ? "error" : "success");
      loadPreview(eventId);
    } catch {
      toast("Error processing payouts", "error");
    } finally {
      setBusy(false);
    }
  };

  const rows = preview?.payouts || [];
  const unpaidCount = rows.filter((r) => !r.alreadyPaid).length;
  const canPay = Boolean(adminToken) && unpaidCount > 0 && !busy;

  return (
    <div className="space-y-5 motion-reduce:transition-none">
      {/* Header */}
      <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-5 sm:p-6">
        <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#FFB800]">
          Automated Payouts · Approval-Gated
        </p>
        <h2 className="mt-1 text-xl font-black text-white">🏆 Prize Payout Console</h2>
        <p className="mt-1 text-xs text-slate-300 max-w-xl">
          Preview the prizes computed from each lobby&apos;s published standings, then approve to credit
          winners&apos; wallets atomically. Payouts are idempotent — approving twice never double-pays.
        </p>
      </div>

      {!adminToken && (
        <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 text-xs font-semibold text-amber-200">
          ⚠️ Missing admin session token — sign in as an admin to review and pay prizes.
        </div>
      )}

      {/* Event picker */}
      <div className="rounded-2xl border border-white/10 bg-[#0A1128] p-4 sm:p-5 space-y-3">
        <label className="block text-[11px] font-black uppercase tracking-wider text-slate-400">
          Select Lobby / Tournament
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            disabled={loadingEvents || events.length === 0}
            className="w-full rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-sm font-bold text-white outline-none focus:border-[#FFB800] disabled:opacity-50"
          >
            {events.length === 0 && <option value="">{loadingEvents ? "Loading lobbies…" : "No lobbies found"}</option>}
            {events.map((ev) => (
              <option key={ev.id} value={ev.id} className="text-slate-900">
                {ev.title || "Uprising Scrims Lobby"} · {toIstDate(ev.starts_at)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => loadPreview(eventId)}
            disabled={!eventId || loadingPreview}
            className="shrink-0 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-black text-white cursor-pointer disabled:opacity-40 motion-reduce:transition-none transition-colors"
          >
            {loadingPreview ? "Loading…" : "↻ Refresh Review"}
          </button>
        </div>
      </div>

      {/* Review list */}
      {loadingPreview ? (
        <div className="space-y-2">
          <div className="h-20 rounded-2xl bg-white/5 animate-pulse motion-reduce:animate-none" />
          <div className="h-20 rounded-2xl bg-white/5 animate-pulse motion-reduce:animate-none" />
        </div>
      ) : preview?.event ? (
        rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/5 p-10 text-center space-y-1">
            <p className="text-2xl">📊</p>
            <p className="font-black text-white">
              {preview.standingsReady ? "No prize placements to pay" : "Standings not published yet"}
            </p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              {preview.standingsReady
                ? "This lobby's prize distribution has no winning placements, or all winners are already paid."
                : "Publish this lobby's points table first — prizes are computed from the published standings."}
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-[#0A1128] overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
              <div>
                <p className="font-black text-sm text-white">{preview.event.title}</p>
                <p className="text-[11px] text-slate-400">
                  Computed prize pool: {fmtINR(preview.event.prizePoolPaise)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">To pay</p>
                <p className="font-mono font-black text-[#FFB800]">{fmtINR(preview.unpaidPaise || 0)}</p>
              </div>
            </div>

            <div className="divide-y divide-white/5">
              {rows.map((r) => (
                <div
                  key={`${r.placement}-${r.teamName}`}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-lg shrink-0">{MEDAL[r.placement] || `#${r.placement}`}</span>
                    <div className="min-w-0">
                      <p className="font-black text-sm text-white truncate">
                        <span className="text-slate-400 font-mono mr-1.5">#{r.placement}</span>
                        {r.teamName}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500 truncate">
                        {r.playerKey || (r.whatsapp ? `+91 ${r.whatsapp}` : "Wallet not resolved")}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-black text-sm text-[#FFB800]">{fmtINR(r.prizePaise)}</span>
                    {r.alreadyPaid ? (
                      <span className="rounded-full bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 text-[10px] font-black uppercase">
                        Already paid
                      </span>
                    ) : (
                      <span className="rounded-full bg-white/10 text-slate-300 px-2.5 py-0.5 text-[10px] font-black uppercase">
                        Pending
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/10 px-4 py-4">
              <p className="text-xs text-slate-400">
                {unpaidCount} winner{unpaidCount === 1 ? "" : "s"} ready · {fmtINR(preview.unpaidPaise || 0)} total
              </p>
              <button
                type="button"
                onClick={handleApprovePay}
                disabled={!canPay}
                className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 px-6 py-3 text-xs font-black cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed motion-reduce:transition-none transition-colors"
              >
                {busy ? "Processing payouts…" : `✅ Approve & Pay ${fmtINR(preview.unpaidPaise || 0)}`}
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-dashed border-white/15 bg-white/5 p-10 text-center text-xs text-slate-400">
          Select a lobby to review its computed prize payouts.
        </div>
      )}

      {/* Per-winner result summary */}
      {lastResult && (
        <div className="rounded-2xl border border-white/10 bg-[#0A1128] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-black text-sm text-white">Payout Summary</p>
            <span className="rounded-full bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 text-[10px] font-black uppercase">
              {lastResult.paid || 0} paid
            </span>
            <span className="rounded-full bg-white/10 text-slate-300 px-2.5 py-0.5 text-[10px] font-black uppercase">
              {lastResult.alreadyPaid || 0} already paid
            </span>
            {Boolean(lastResult.failed) && (
              <span className="rounded-full bg-red-500/20 text-red-300 px-2.5 py-0.5 text-[10px] font-black uppercase">
                {lastResult.failed} failed
              </span>
            )}
            <span className="ml-auto font-mono font-black text-[#FFB800]">
              {fmtINR(lastResult.totalCreditedPaise || 0)} credited
            </span>
          </div>

          <div className="space-y-2">
            {(lastResult.results || []).map((r) => (
              <div
                key={`res-${r.placement}-${r.teamName}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-black text-white truncate">
                    <span className="text-slate-400 font-mono mr-1.5">#{r.placement}</span>
                    {r.teamName}
                  </p>
                  {r.message && <p className="text-[10px] text-slate-400 truncate">{r.message}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {typeof r.amountPaise === "number" && r.amountPaise > 0 && (
                    <span className="font-mono text-xs font-bold text-slate-300">{fmtINR(r.amountPaise)}</span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                      r.status === "paid"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : r.status === "already_paid"
                        ? "bg-amber-400/20 text-amber-300"
                        : "bg-red-500/20 text-red-300"
                    }`}
                  >
                    {r.status === "paid" ? "✓ Paid" : r.status === "already_paid" ? "Already paid" : "✕ Failed"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
