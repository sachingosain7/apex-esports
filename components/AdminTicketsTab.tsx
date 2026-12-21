"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ISSUE_TAG_META, type IssueTag } from "@/lib/lobbyComms";

interface SupportTicket {
  id: string;
  created_at: string;
  updated_at: string;
  player_key: string | null;
  user_id: string | null;
  event_id: string | null;
  registration_id: string | null;
  category: string | null;
  subject: string | null;
  body: string | null;
  screenshot_url: string | null;
  status: string;
  priority: string;
  admin_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
}

interface AdminTicketsTabProps {
  /** Admin Supabase access token. When omitted the component reads the session itself. */
  adminToken?: string;
  /** Optional toast bridge from app/admin/page.tsx. */
  showToast?: (message: string, type: "success" | "error") => void;
}

const STATUS_OPTIONS: { value: string; label: string; className: string }[] = [
  { value: "open", label: "Open", className: "border-amber-400/40 bg-amber-400/15 text-amber-300" },
  { value: "reviewing", label: "Reviewing", className: "border-sky-400/40 bg-sky-400/15 text-sky-300" },
  { value: "resolved", label: "Resolved", className: "border-emerald-400/40 bg-emerald-400/15 text-emerald-300" },
  { value: "rejected", label: "Rejected", className: "border-rose-400/40 bg-rose-400/15 text-rose-300" },
];

const CATEGORY_KEYS = Object.keys(ISSUE_TAG_META) as IssueTag[];

function statusChipClass(status: string): string {
  return (
    STATUS_OPTIONS.find((s) => s.value === status)?.className ||
    "border-white/15 bg-white/5 text-white/70"
  );
}

function statusLabel(status: string): string {
  return STATUS_OPTIONS.find((s) => s.value === status)?.label || status;
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return "";
  }
}

export default function AdminTicketsTab({ adminToken, showToast }: AdminTicketsTabProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState("reviewing");
  const [draftNote, setDraftNote] = useState("");
  const [saving, setSaving] = useState(false);

  const notify = useCallback(
    (message: string, type: "success" | "error") => {
      showToast?.(message, type);
    },
    [showToast]
  );

  const getToken = useCallback(async () => {
    if (adminToken) return adminToken;
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token || "";
    } catch {
      return "";
    }
  }, [adminToken]);

  const loadTickets = useCallback(async () => {
    // Resolve the token first so the effect that calls this never sets state
    // synchronously (avoids a cascading render on mount).
    const token = await getToken();
    setLoading(true);
    setLoadError("");
    try {
      if (!token) {
        setLoadError("Admin session not found. Please sign in again.");
        return;
      }
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (categoryFilter !== "all") params.set("category", categoryFilter);

      const res = await fetch(`/api/tickets${params.toString() ? `?${params}` : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await res.json();
      if (data?.success) {
        setTickets(Array.isArray(data.tickets) ? (data.tickets as SupportTicket[]) : []);
      } else {
        setLoadError(data?.message || "Failed to load tickets.");
      }
    } catch {
      setLoadError("Network error loading tickets.");
    } finally {
      setLoading(false);
    }
  }, [getToken, statusFilter, categoryFilter]);

  useEffect(() => {
    // Every setState inside loadTickets runs after the token await, so nothing
    // re-renders synchronously with this effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTickets();
  }, [loadTickets]);

  const counts = useMemo(() => {
    const base: Record<string, number> = { open: 0, reviewing: 0, resolved: 0, rejected: 0 };
    for (const t of tickets) {
      if (base[t.status] !== undefined) base[t.status] += 1;
    }
    return base;
  }, [tickets]);

  const selected = useMemo(
    () => tickets.find((t) => t.id === selectedId) || null,
    [tickets, selectedId]
  );

  const openTicket = (ticket: SupportTicket) => {
    setSelectedId(ticket.id);
    setDraftStatus(ticket.status === "open" ? "reviewing" : ticket.status);
    setDraftNote(ticket.admin_note || "");
  };

  const saveTicket = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const token = await getToken();
      const res = await fetch("/api/tickets", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ticketId: selected.id,
          status: draftStatus,
          admin_note: draftNote,
        }),
      });
      const data = await res.json();
      if (data?.success && data.ticket) {
        const updated = data.ticket as SupportTicket;
        setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        notify(`Ticket marked ${statusLabel(draftStatus).toLowerCase()}.`, "success");
      } else {
        notify(data?.message || "Could not update the ticket.", "error");
      }
    } catch {
      notify("Network error updating the ticket.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-[#0F1D38] p-4">
        <div className="mr-auto">
          <h3 className="text-base font-black text-[#FFB800]">Support tickets</h3>
          <p className="mt-0.5 text-xs text-white/60">
            {counts.open} open · {counts.reviewing} reviewing · {counts.resolved} resolved · {counts.rejected} rejected
          </p>
        </div>

        <label className="text-xs font-bold text-white/70">
          Status
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="ml-2 rounded-xl border border-white/15 bg-[#0A1128] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#FFB800]"
          >
            <option value="all">All</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-bold text-white/70">
          Category
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="ml-2 rounded-xl border border-white/15 bg-[#0A1128] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#FFB800]"
          >
            <option value="all">All</option>
            {CATEGORY_KEYS.map((key) => (
              <option key={key} value={key}>
                {ISSUE_TAG_META[key].label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={loadTickets}
          disabled={loading}
          className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-bold text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "↻ Refresh"}
        </button>
      </div>

      {loadError && (
        <p className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-sm text-rose-200">
          {loadError}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        {/* Ticket list */}
        <div className="space-y-2">
          {loading && tickets.length === 0 ? (
            <p className="rounded-2xl border border-white/10 bg-[#0F1D38] p-4 text-sm text-white/60">
              Loading tickets…
            </p>
          ) : tickets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#FFB800]/30 bg-[#0F1D38] p-6 text-center">
              <p className="text-sm font-black text-[#FFB800]">No tickets in this view</p>
              <p className="mt-1 text-xs text-white/60">Players have no issues matching these filters.</p>
            </div>
          ) : (
            tickets.map((ticket) => {
              const cat = ticket.category ? ISSUE_TAG_META[ticket.category as IssueTag] : null;
              const isActive = ticket.id === selectedId;
              return (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => openTicket(ticket)}
                  className={`w-full rounded-2xl border p-3 text-left transition-colors ${
                    isActive
                      ? "border-[#FFB800] bg-[#FFB800]/10"
                      : "border-white/10 bg-[#0F1D38] hover:border-white/25"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-black uppercase ${statusChipClass(ticket.status)}`}>
                      {statusLabel(ticket.status)}
                    </span>
                    {cat && (
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${cat.colorClass}`}>
                        {cat.label}
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-white/50">{formatWhen(ticket.created_at)}</span>
                  </div>
                  <p className="mt-2 truncate text-sm font-black text-white">{ticket.subject || "(no subject)"}</p>
                  <p className="truncate text-xs text-white/60">{ticket.body}</p>
                  <p className="mt-1 text-[11px] text-white/40">player: {ticket.player_key || "—"}</p>
                </button>
              );
            })
          )}
        </div>

        {/* Ticket detail */}
        <div className="rounded-2xl border border-white/10 bg-[#0F1D38] p-4">
          {!selected ? (
            <p className="text-sm text-white/60">Select a ticket to review and resolve it.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-black uppercase ${statusChipClass(selected.status)}`}>
                  {statusLabel(selected.status)}
                </span>
                <span className="text-[11px] text-white/50">{formatWhen(selected.created_at)}</span>
              </div>

              <h4 className="text-sm font-black text-white">{selected.subject || "(no subject)"}</h4>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-white/60">
                <div>
                  <dt className="font-bold text-white/40">Player key</dt>
                  <dd className="break-all">{selected.player_key || "—"}</dd>
                </div>
                <div>
                  <dt className="font-bold text-white/40">Category</dt>
                  <dd>{selected.category ? ISSUE_TAG_META[selected.category as IssueTag]?.label || selected.category : "—"}</dd>
                </div>
                <div>
                  <dt className="font-bold text-white/40">Event</dt>
                  <dd className="break-all">{selected.event_id || "—"}</dd>
                </div>
                <div>
                  <dt className="font-bold text-white/40">Registration</dt>
                  <dd className="break-all">{selected.registration_id || "—"}</dd>
                </div>
              </dl>

              <p className="whitespace-pre-wrap rounded-xl border border-white/10 bg-[#0A1128] p-3 text-sm text-white/85">
                {selected.body}
              </p>

              {selected.screenshot_url && (
                <a
                  href={selected.screenshot_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-bold text-sky-300 hover:text-sky-200"
                >
                  🔗 View attached proof
                </a>
              )}

              <label className="block text-xs font-bold text-white/70">
                Status
                <select
                  value={draftStatus}
                  onChange={(e) => setDraftStatus(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800]"
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-bold text-white/70">
                Admin note (shown to the player)
                <textarea
                  value={draftNote}
                  rows={3}
                  maxLength={2000}
                  onChange={(e) => setDraftNote(e.target.value)}
                  placeholder="Explain the outcome — e.g. slot restored, refund credited, evidence reviewed."
                  className="mt-1 w-full resize-y rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800]"
                />
              </label>

              {selected.resolved_at && (
                <p className="text-[11px] text-white/50">
                  Resolved by {selected.resolved_by || "admin"} · {formatWhen(selected.resolved_at)}
                </p>
              )}

              <button
                type="button"
                onClick={saveTicket}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-[#FFB800] px-4 py-2 text-sm font-black text-[#0A1128] transition-colors hover:bg-[#F59E0B] disabled:opacity-60"
              >
                {saving && (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#0A1128]/40 border-t-[#0A1128] motion-reduce:animate-none" />
                )}
                {saving ? "Saving…" : "Update ticket"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
