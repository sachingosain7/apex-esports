"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * Admin → "Today at a glance".
 *
 * One screen answering "what needs me right now?": which lobbies started without a
 * Room ID, UTRs waiting for approval, payouts owed, unpaid seats about to expire —
 * instead of hopping across five tabs to find out.
 *
 * Data comes from /api/admin/ops-overview (service-role, admin-guarded), so it stays
 * correct once RLS on events/registrations/payments is tightened.
 */

type OpsTabTarget = "payments" | "lobbies" | "users_wallet" | "slots";

type Attention = {
  key: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  actionTab: OpsTabTarget;
};

type LobbyRow = {
  id: string;
  title: string;
  kind: string;
  mode: string | null;
  status: string;
  startsAt: string;
  startsInMs: number;
  filledSlots: number;
  maxSlots: number;
  fillPct: number;
  confirmedTeams: number;
  idpReleased: boolean;
  whatsappGroupSet: boolean;
  pendingPayments: number;
  pendingPaise: number;
  awaitingIdp: boolean;
};

type OpsData = {
  generatedAt: string;
  window: { startIso: string; endIso: string };
  usingServiceRole: boolean;
  totals: {
    lobbiesToday: number;
    lobbiesLive: number;
    squadsToday: number;
    seatsOfferedToday: number;
    revenueTodayPaise: number;
    paymentsPendingCount: number;
    paymentsPendingPaise: number;
    unattributedPending: number;
    withdrawalsPendingCount: number | null;
    withdrawalsPendingPaise: number | null;
    activeBans: number | null;
    unpaidOrders: number;
    ordersExpiringSoon: number;
    awaitingIdpLobbies: number;
  };
  attention: Attention[];
  startingSoon: {
    id: string;
    title: string;
    startsInMs: number;
    idpReleased: boolean;
    filledSlots: number;
    maxSlots: number;
  }[];
  lobbies: LobbyRow[];
};

function inr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function istTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function relative(ms: number): string {
  const mins = Math.round(Math.abs(ms) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return ms >= 0 ? `in ${mins}m` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return ms >= 0 ? `in ${hrs}h ${rem}m` : `${hrs}h ${rem}m ago`;
}

const SEVERITY_STYLES: Record<Attention["severity"], string> = {
  critical: "border-rose-300 bg-rose-50",
  warning: "border-amber-300 bg-amber-50",
  info: "border-slate-200 bg-white",
};

const SEVERITY_DOT: Record<Attention["severity"], string> = {
  critical: "bg-rose-500",
  warning: "bg-amber-500",
  info: "bg-slate-400",
};

const STATUS_STYLES: Record<string, string> = {
  open: "bg-emerald-100 text-emerald-800 border-emerald-300",
  live: "bg-rose-100 text-rose-800 border-rose-300",
  completed: "bg-slate-100 text-slate-700 border-slate-300",
  cancelled: "bg-slate-100 text-slate-500 border-slate-300",
};

export function AdminOpsDashboard({
  onNavigate,
  showToast,
}: {
  onNavigate: (tab: OpsTabTarget) => void;
  showToast: (m: string, t: "success" | "error") => void;
}) {
  const [data, setData] = useState<OpsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(
    async (silent: boolean) => {
      try {
        // Session lookup happens first so the first setState in this flow is never
        // synchronous with the effect body that calls it.
        const { data: sessionRes } = await supabase.auth.getSession();
        if (!silent) setRefreshing(true);
        const token = sessionRes.session?.access_token;
        if (!token) {
          if (mountedRef.current) {
            setError("Your session expired. Please sign in again.");
            setLoading(false);
          }
          return;
        }
        const res = await fetch("/api/admin/ops-overview", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          throw new Error(body?.message || `Request failed (${res.status})`);
        }
        const json = (await res.json()) as OpsData;
        if (!mountedRef.current) return;
        setData(json);
        setError(null);
      } catch (e) {
        if (!mountedRef.current) return;
        const msg = e instanceof Error ? e.message : "Could not load today's ops snapshot.";
        setError(msg);
        if (silent) showToast(msg, "error");
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    mountedRef.current = true;
    // Fetch-on-mount, then poll. Every setState inside load() runs after an await,
    // so nothing here re-renders synchronously with this effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(false);
    const timer = setInterval(() => load(true), 60_000);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-9 h-9 border-2 border-slate-300 border-t-[#FFB800] rounded-full animate-spin" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-6 max-w-lg">
        <p className="text-sm font-black text-rose-700 mb-1">Could not load today&apos;s ops</p>
        <p className="text-xs text-slate-600 mb-4">{error}</p>
        <button
          onClick={() => load(false)}
          className="px-4 py-2 rounded-xl text-xs font-black bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const t = data.totals;
  const hasAttention = data.attention.length > 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight">Today at a glance</h1>
          <p className="text-[11px] font-medium text-slate-500 mt-0.5">
            Ops day {istTime(data.window.startIso)} → {istTime(data.window.endIso)} IST · updated{" "}
            {istTime(data.generatedAt)} IST
          </p>
        </div>
        <button
          onClick={() => load(false)}
          disabled={refreshing}
          className="px-3.5 py-2 rounded-xl text-xs font-black bg-white border border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition-colors disabled:opacity-60 cursor-pointer flex items-center gap-2"
        >
          <span className={refreshing ? "animate-spin inline-block" : "inline-block"}>⟳</span>
          {refreshing ? "Refreshing" : "Refresh"}
        </button>
      </div>

      {!data.usingServiceRole && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3">
          <p className="text-xs font-bold text-amber-900">
            Payout and ban figures are unavailable — <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> is
            not set on this deployment. Everything else on this page is live.
          </p>
        </div>
      )}

      {/* Attention strip — the few things that actually need a human */}
      {hasAttention ? (
        <div className="space-y-2">
          {data.attention.map((a) => (
            <div
              key={a.key}
              className={`border rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${SEVERITY_STYLES[a.severity]}`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${SEVERITY_DOT[a.severity]}`} />
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900 truncate">{a.title}</p>
                  {a.detail && <p className="text-[11px] text-slate-600 mt-0.5 truncate">{a.detail}</p>}
                </div>
              </div>
              <button
                onClick={() => onNavigate(a.actionTab)}
                className="px-3 py-1.5 rounded-lg text-[11px] font-black bg-slate-900 text-white hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              >
                Open
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-emerald-50 border border-emerald-300 rounded-2xl px-4 py-3">
          <p className="text-sm font-black text-emerald-900">Nothing needs you right now</p>
          <p className="text-[11px] text-emerald-800 mt-0.5">
            No unapproved payments, no payouts owed, no started lobby missing a Room ID.
          </p>
        </div>
      )}

      {/* KPI grid */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          { label: "Lobbies today", value: String(t.lobbiesToday), sub: `${t.lobbiesLive} live now` },
          {
            label: "Squads booked",
            value: String(t.squadsToday),
            sub: `${t.seatsOfferedToday} seats offered`,
          },
          { label: "Revenue today", value: inr(t.revenueTodayPaise), sub: "approved payments" },
          {
            label: "Awaiting UTR",
            value: String(t.paymentsPendingCount),
            sub: `${inr(t.paymentsPendingPaise)} held`,
            onClick: () => onNavigate("payments"),
          },
          {
            label: "Payouts owed",
            value: t.withdrawalsPendingCount === null ? "—" : String(t.withdrawalsPendingCount),
            sub: inr(t.withdrawalsPendingPaise),
            onClick: () => onNavigate("users_wallet"),
          },
          {
            label: "Unpaid seats",
            value: String(t.unpaidOrders),
            sub: t.ordersExpiringSoon > 0 ? `${t.ordersExpiringSoon} expiring soon` : "awaiting payment",
          },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={kpi.onClick}
            disabled={!kpi.onClick}
            className={`text-left bg-white border border-slate-200 rounded-2xl px-4 py-3.5 transition-colors ${
              kpi.onClick ? "hover:border-slate-300 hover:bg-slate-50 cursor-pointer" : "cursor-default"
            }`}
          >
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{kpi.label}</p>
            <p className="text-2xl font-black text-slate-900 mt-1 leading-none">{kpi.value}</p>
            <p className="text-[10px] font-medium text-slate-500 mt-1.5 truncate">{kpi.sub}</p>
          </button>
        ))}
      </div>

      {/* Starting soon */}
      {data.startingSoon.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-black text-slate-900 mb-2.5">Starting within 45 minutes</p>
          <div className="flex flex-wrap gap-2">
            {data.startingSoon.map((s) => (
              <div
                key={s.id}
                className="border border-slate-200 rounded-xl px-3 py-2 flex items-center gap-2.5"
              >
                <span className="text-[11px] font-black text-slate-800">{s.title}</span>
                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                  {relative(s.startsInMs)}
                </span>
                <span
                  className={`text-[10px] font-bold rounded-full px-2 py-0.5 border ${
                    s.idpReleased
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  {s.idpReleased ? "IDP ready" : "No IDP"}
                </span>
                <span className="text-[10px] font-medium text-slate-500">
                  {s.filledSlots}/{s.maxSlots}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Lobby board */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <p className="text-xs font-black text-slate-900">Today&apos;s lobbies</p>
          <button
            onClick={() => onNavigate("lobbies")}
            className="text-[11px] font-black text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            Open Live Lobbies →
          </button>
        </div>

        {data.lobbies.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-bold text-slate-700">No lobbies scheduled for this ops day</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Generate today&apos;s scrims from the Bulk Generator to get started.
            </p>
            <button
              onClick={() => onNavigate("slots")}
              className="mt-3 px-3.5 py-2 rounded-xl text-[11px] font-black bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Go to Slot &amp; Squad tools
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {["Lobby", "Starts", "Status", "Fill", "Teams", "IDP", "UTR", ""].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-500 whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.lobbies.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                    <td className="px-3 py-2.5">
                      <p className="text-[12px] font-black text-slate-900 max-w-[220px] truncate">{l.title}</p>
                      <p className="text-[10px] font-medium text-slate-500 capitalize">
                        {l.kind}
                        {l.mode ? ` · ${l.mode}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <p className="text-[12px] font-bold text-slate-800">{istTime(l.startsAt)}</p>
                      <p className="text-[10px] font-medium text-slate-500">{relative(l.startsInMs)}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`text-[10px] font-black uppercase rounded-full px-2 py-0.5 border ${
                          STATUS_STYLES[l.status] || "bg-slate-100 text-slate-700 border-slate-300"
                        }`}
                      >
                        {l.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 min-w-[110px]">
                      <p className="text-[11px] font-black text-slate-800">
                        {l.filledSlots}/{l.maxSlots}
                        <span className="font-medium text-slate-500"> · {l.fillPct}%</span>
                      </p>
                      <div className="h-1.5 w-full bg-slate-100 rounded-full mt-1 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            l.fillPct >= 100 ? "bg-rose-500" : l.fillPct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, l.fillPct)}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] font-bold text-slate-800">{l.confirmedTeams}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`text-[10px] font-black rounded-full px-2 py-0.5 border whitespace-nowrap ${
                          l.idpReleased
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : l.awaitingIdp
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-slate-50 text-slate-600 border-slate-200"
                        }`}
                      >
                        {l.idpReleased ? "Released" : l.awaitingIdp ? "MISSING" : "Pending"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {l.pendingPayments > 0 ? (
                        <span className="text-[10px] font-black text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                          {l.pendingPayments} · {inr(l.pendingPaise)}
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        onClick={() => onNavigate("lobbies")}
                        className="text-[11px] font-black text-slate-600 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Manage →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(t.unattributedPending > 0 || (t.activeBans ?? 0) > 0) && (
        <div className="flex flex-wrap gap-3 text-[11px] font-medium text-slate-500">
          {t.unattributedPending > 0 && (
            <span>
              {t.unattributedPending} pending payment{t.unattributedPending > 1 ? "s" : ""} not linked to any
              lobby (wallet top-ups).
            </span>
          )}
          {(t.activeBans ?? 0) > 0 && <span>{t.activeBans} active ban{t.activeBans === 1 ? "" : "s"} on record.</span>}
        </div>
      )}
    </div>
  );
}
