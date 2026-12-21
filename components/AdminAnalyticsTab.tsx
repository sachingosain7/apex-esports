"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Admin → "Trends & Analytics".
 *
 * The visual companion to `AdminOpsDashboard`. Where that answers "what needs me
 * right now?", this shows whether the business is trending the right way over the
 * last N ops days — revenue, fill-rate by slot, and the book→pay funnel.
 *
 * The charts are intentionally dependency-free (CSS bars + a tiny inline SVG) so
 * this tab adds zero bytes to the bundle. Data comes from /api/admin/analytics.
 */

type RevenueDay = { day: string; revenuePaise: number };
type SlotFill = { slot: string; avgFillPct: number; lobbies: number };
type Funnel = { views: number | null; booked: number; paid: number };

type AnalyticsData = {
  generatedAt: string;
  window: { startIso: string; endIso: string; days: number };
  usingServiceRole: boolean;
  revenueByDay: RevenueDay[];
  fillRateBySlot: SlotFill[];
  funnel: Funnel;
  refundRatePct: number;
  repeatPlayerRatePct: number;
  totals: { revenuePaise: number; lobbies: number; squads: number; avgTicketPaise: number };
};

const DAY_OPTIONS = [7, 14, 30, 90];

function inr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function dayLabel(day: string): string {
  // "2026-12-21" → "21 Dec"
  const parts = day.split("-");
  if (parts.length !== 3) return day;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = Number(parts[1]) - 1;
  return `${Number(parts[2])} ${months[m] || ""}`.trim();
}

export function AdminAnalyticsTab({ adminToken }: { adminToken: string }) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(14);
  const mountedRef = useRef(true);

  const load = useCallback(
    async (silent: boolean) => {
      if (!adminToken) {
        setError("Admin session not available. Please sign in again.");
        setLoading(false);
        return;
      }
      try {
        if (!silent) setRefreshing(true);
        const res = await fetch(`/api/admin/analytics?days=${days}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          throw new Error(body?.message || `Request failed (${res.status})`);
        }
        const json = (await res.json()) as AnalyticsData;
        if (!mountedRef.current) return;
        setData(json);
        setError(null);
      } catch (e) {
        if (!mountedRef.current) return;
        setError(e instanceof Error ? e.message : "Could not load analytics.");
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [adminToken, days]
  );

  useEffect(() => {
    mountedRef.current = true;
    // Fetch-on-mount / on days or token change. Every setState inside load() runs
    // after an await, so nothing re-renders synchronously with this effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(false);
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-9 h-9 border-2 border-white/20 border-t-[#FFB800] rounded-full animate-spin motion-reduce:animate-none" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-[#0A1128] border border-white/10 rounded-2xl p-6 max-w-lg">
        <p className="text-sm font-black text-rose-300 mb-1">Could not load analytics</p>
        <p className="text-xs text-slate-300 mb-4">{error}</p>
        <button
          onClick={() => load(false)}
          className="px-4 py-2 rounded-xl text-xs font-black bg-[#FFB800] text-[#0A1128] hover:bg-[#F59E0B] transition-colors motion-reduce:transition-none cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const maxRevenue = Math.max(1, ...data.revenueByDay.map((d) => d.revenuePaise));
  const revenueTotal = data.revenueByDay.reduce((s, d) => s + d.revenuePaise, 0);
  const peakDay = data.revenueByDay.reduce(
    (best, d) => (d.revenuePaise > best.revenuePaise ? d : best),
    data.revenueByDay[0] || { day: "", revenuePaise: 0 }
  );
  const funnelBase = Math.max(1, data.funnel.booked);
  const hasRevenue = revenueTotal > 0;
  const paidPct = data.funnel.booked > 0 ? Math.round((data.funnel.paid / data.funnel.booked) * 100) : 0;

  const kpis = [
    { label: "Revenue", value: inr(data.totals.revenuePaise), sub: `${data.window.days}-day total` },
    { label: "Lobbies", value: String(data.totals.lobbies), sub: "in window" },
    { label: "Squads", value: String(data.totals.squads), sub: "seats filled" },
    { label: "Avg ticket", value: inr(data.totals.avgTicketPaise), sub: "per paid seat" },
    { label: "Refund rate", value: `${data.refundRatePct}%`, sub: "cancelled / booked" },
    { label: "Repeat rate", value: `${data.repeatPlayerRatePct}%`, sub: "players who rebooked" },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight">Trends &amp; Analytics</h1>
          <p className="text-[11px] font-medium text-slate-500 mt-0.5">
            Last {data.window.days} ops days · 3 AM→3 AM IST window · updated{" "}
            {dayLabel(data.generatedAt.slice(0, 10))}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl bg-white border border-slate-200 p-1">
            {DAY_OPTIONS.map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-colors motion-reduce:transition-none cursor-pointer ${
                  days === d ? "bg-[#0A1128] text-[#FFB800]" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
          <button
            onClick={() => load(false)}
            disabled={refreshing}
            className="px-3.5 py-2 rounded-xl text-xs font-black bg-white border border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition-colors motion-reduce:transition-none disabled:opacity-60 cursor-pointer flex items-center gap-2"
          >
            <span className={refreshing ? "animate-spin motion-reduce:animate-none inline-block" : "inline-block"}>⟳</span>
            {refreshing ? "Refreshing" : "Refresh"}
          </button>
        </div>
      </div>

      {!data.usingServiceRole && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3">
          <p className="text-xs font-bold text-amber-900">
            Some figures may be incomplete — <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> is not set on
            this deployment.
          </p>
        </div>
      )}

      {/* KPI grid */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="text-left bg-[#0A1128] border border-white/10 rounded-2xl px-4 py-3.5"
          >
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{kpi.label}</p>
            <p className="text-xl font-black text-white mt-1 leading-none">{kpi.value}</p>
            <p className="text-[10px] font-medium text-slate-400 mt-1.5 truncate">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Revenue trend */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-black text-slate-900">Revenue by ops day</p>
          {hasRevenue && peakDay.day && (
            <span className="text-[10px] font-bold text-slate-500">
              Peak {dayLabel(peakDay.day)} · {inr(peakDay.revenuePaise)}
            </span>
          )}
        </div>
        {hasRevenue ? (
          <>
            <div className="flex items-end gap-[3px] h-40">
              {data.revenueByDay.map((d) => {
                const h = (d.revenuePaise / maxRevenue) * 100;
                return (
                  <div
                    key={d.day}
                    className="group relative flex-1 min-w-[2px] flex flex-col justify-end h-full"
                    title={`${dayLabel(d.day)} · ${inr(d.revenuePaise)}`}
                  >
                    <div
                      className="w-full rounded-t bg-gradient-to-t from-[#FFB800]/40 to-[#FFB800] transition-[height] duration-500 motion-reduce:transition-none"
                      style={{ height: `${Math.max(h, d.revenuePaise > 0 ? 4 : 1)}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between mt-2 text-[10px] font-medium text-slate-400">
              <span>{dayLabel(data.revenueByDay[0]?.day || "")}</span>
              <span>{dayLabel(data.revenueByDay[data.revenueByDay.length - 1]?.day || "")}</span>
            </div>
          </>
        ) : (
          <div className="py-10 text-center">
            <p className="text-sm font-bold text-slate-700">No approved payments in this window</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Revenue bars appear here as soon as UTRs are approved.
            </p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Fill rate by slot */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-black text-slate-900 mb-3">Fill rate by start slot (IST)</p>
          {data.fillRateBySlot.length > 0 ? (
            <div className="space-y-2.5">
              {data.fillRateBySlot.map((s) => (
                <div key={s.slot} className="flex items-center gap-3">
                  <span className="w-12 shrink-0 text-right text-[11px] font-black font-mono text-slate-700">
                    {s.slot}
                  </span>
                  <div className="flex-1 h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#FFB800] to-[#F59E0B] transition-[width] duration-500 motion-reduce:transition-none"
                      style={{ width: `${Math.min(100, s.avgFillPct)}%` }}
                    />
                  </div>
                  <span className="w-24 shrink-0 text-[11px] font-medium text-slate-500">
                    {s.avgFillPct}% · {s.lobbies} {s.lobbies === 1 ? "lobby" : "lobbies"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center">
              <p className="text-sm font-bold text-slate-700">No lobbies scheduled in this window</p>
              <p className="text-[11px] text-slate-500 mt-1">Generate today&apos;s scrims to see slot fill trends.</p>
            </div>
          )}
        </div>

        {/* Funnel */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-black text-slate-900">Book → pay funnel</p>
            <span className="text-[10px] font-bold text-slate-500">{paidPct}% conversion</span>
          </div>
          <div className="space-y-3">
            {[
              { label: "Views", value: data.funnel.views, tone: "bg-slate-200" },
              { label: "Booked", value: data.funnel.booked, tone: "bg-[#0A1128]" },
              { label: "Paid", value: data.funnel.paid, tone: "bg-[#FFB800]" },
            ].map((step) => {
              const w = step.value === null ? 100 : (step.value / funnelBase) * 100;
              return (
                <div key={step.label}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-black text-slate-700">{step.label}</span>
                    <span className="text-[11px] font-black text-slate-900 tabular-nums">
                      {step.value === null ? "not tracked" : step.value.toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${step.tone} transition-[width] duration-500 motion-reduce:transition-none ${
                        step.value === null ? "opacity-30" : ""
                      }`}
                      style={{ width: `${step.value === null ? 100 : Math.max(w, step.value > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[10px] font-medium text-slate-400 mt-3">
            Page views aren&apos;t tracked yet, so the funnel starts at a booked squad.
          </p>
        </div>
      </div>
    </div>
  );
}
