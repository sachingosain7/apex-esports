"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ISSUE_TAG_META, type IssueTag } from "@/lib/lobbyComms";

export interface SupportTicket {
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

interface PlayerTicketsPanelProps {
  /** Wallet key of the player (u:/w:/e:). Optional when a logged-in user is passed. */
  playerKey?: string | null;
  /** Signed-in player identity. Optional for guest (WhatsApp-only) players. */
  user?: { id?: string | null; whatsapp?: string | null; email?: string | null } | null;
  /** Optional toast bridge from the host page. */
  showToast?: (message: string, type: "success" | "error") => void;
  /** Optional heading override. */
  title?: string;
}

// Player-raisable categories — the shared ISSUE_TAG_META source of truth,
// minus "announcement" (a host notice, not a player dispute).
const PLAYER_CATEGORY_KEYS: IssueTag[] = (Object.keys(ISSUE_TAG_META) as IssueTag[]).filter(
  (k) => k !== "announcement"
);

const STATUS_META: Record<string, { label: string; className: string }> = {
  open: { label: "Open", className: "border-amber-400/40 bg-amber-400/15 text-amber-300" },
  reviewing: { label: "Reviewing", className: "border-sky-400/40 bg-sky-400/15 text-sky-300" },
  resolved: { label: "Resolved", className: "border-emerald-400/40 bg-emerald-400/15 text-emerald-300" },
  rejected: { label: "Rejected", className: "border-rose-400/40 bg-rose-400/15 text-rose-300" },
};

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

function StatusChip({ status }: { status: string }) {
  const meta = STATUS_META[status] || { label: status || "Open", className: "border-white/15 bg-white/5 text-white/70" };
  return (
    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide ${meta.className}`}>
      {meta.label}
    </span>
  );
}

export default function PlayerTicketsPanel({
  playerKey = null,
  user = null,
  showToast,
  title = "Raise an issue",
}: PlayerTicketsPanelProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);

  const [category, setCategory] = useState<IssueTag>(PLAYER_CATEGORY_KEYS[0]);
  const [subject, setSubject] = useState("");
  const [detail, setDetail] = useState("");
  const [screenshotData, setScreenshotData] = useState<string | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const notify = useCallback(
    (message: string, type: "success" | "error") => {
      showToast?.(message, type);
    },
    [showToast]
  );

  const authQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (playerKey) params.set("player_key", playerKey);
    const whatsapp = (user?.whatsapp || "").replace(/\D/g, "").slice(-10);
    if (whatsapp.length === 10) params.set("whatsapp", whatsapp);
    return params.toString();
  }, [playerKey, user?.whatsapp]);

  const loadTickets = useCallback(async () => {
    // Await the session first so calling this from an effect never sets state
    // synchronously (avoids a cascading render on mount).
    let token = "";
    try {
      const { data } = await supabase.auth.getSession();
      token = data.session?.access_token || "";
    } catch {
      token = "";
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/tickets${authQuery ? `?${authQuery}` : ""}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: "no-store",
      });
      const data = await res.json();
      if (data?.success) {
        setTickets(Array.isArray(data.tickets) ? (data.tickets as SupportTicket[]) : []);
      } else {
        notify(data?.message || "Could not load your tickets.", "error");
      }
    } catch {
      notify("Network error loading your tickets.", "error");
    } finally {
      setLoading(false);
    }
  }, [authQuery, notify]);

  useEffect(() => {
    // Every setState inside loadTickets runs after the session await, so nothing
    // re-renders synchronously with this effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTickets();
  }, [loadTickets]);

  const handleScreenshot = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify("Screenshot must be under 5MB.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setScreenshotData(reader.result);
        setScreenshotUrl("");
      }
    };
    reader.onerror = () => notify("Could not read that image.", "error");
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (subject.trim().length < 3) {
      notify("Add a short subject (at least 3 characters).", "error");
      return;
    }
    if (detail.trim().length < 5) {
      notify("Describe the issue in a little more detail.", "error");
      return;
    }

    setSubmitting(true);
    try {
      let token = "";
      try {
        const { data } = await supabase.auth.getSession();
        token = data.session?.access_token || "";
      } catch {
        token = "";
      }

      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          category,
          subject: subject.trim(),
          body: detail.trim(),
          screenshot_url: screenshotData || screenshotUrl.trim() || undefined,
          whatsapp: user?.whatsapp || undefined,
          player_key: playerKey || undefined,
        }),
      });
      const data = await res.json();
      if (data?.success && data.ticket) {
        setTickets((prev) => [data.ticket as SupportTicket, ...prev]);
        setSubject("");
        setDetail("");
        setScreenshotData(null);
        setScreenshotUrl("");
        notify("Ticket submitted — our admin team will review it shortly.", "success");
      } else {
        notify(data?.message || "Could not submit your ticket.", "error");
      }
    } catch {
      notify("Network error submitting your ticket.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-white/10 bg-[#0F1D38] p-4 shadow-lg sm:p-5"
      >
        <div>
          <h3 className="text-base font-black text-[#FFB800] sm:text-lg">{title}</h3>
          <p className="mt-0.5 text-xs text-white/60">
            Something wrong with a match, payment, or squad? Tell us and we&apos;ll sort it out.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold text-white/70">
            Issue category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as IssueTag)}
              className="mt-1 w-full rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800]"
            >
              {PLAYER_CATEGORY_KEYS.map((key) => (
                <option key={key} value={key}>
                  {ISSUE_TAG_META[key].label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-bold text-white/70">
            Subject
            <input
              type="text"
              value={subject}
              maxLength={120}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Slot 14 shows a stranger's team"
              className="mt-1 w-full rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800]"
            />
          </label>
        </div>

        <label className="block text-xs font-bold text-white/70">
          Details
          <textarea
            value={detail}
            maxLength={4000}
            rows={4}
            onChange={(e) => setDetail(e.target.value)}
            placeholder="Describe what happened, include match/time, slot number, team name, and any UTR or room details."
            className="mt-1 w-full resize-y rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800]"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <label className="cursor-pointer rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-white/80 transition-colors hover:bg-white/10">
            📎 Attach screenshot
            <input type="file" accept="image/*" className="hidden" onChange={handleScreenshot} />
          </label>
          {screenshotData && (
            <span className="inline-flex items-center gap-2 rounded-xl bg-emerald-400/10 px-2.5 py-1 text-xs font-bold text-emerald-300">
              Screenshot attached
              <button
                type="button"
                onClick={() => setScreenshotData(null)}
                className="text-emerald-200 hover:text-white"
                aria-label="Remove screenshot"
              >
                ✕
              </button>
            </span>
          )}
        </div>

        <label className="block text-xs font-bold text-white/70">
          Or paste an image link (optional)
          <input
            type="url"
            value={screenshotUrl}
            disabled={Boolean(screenshotData)}
            onChange={(e) => setScreenshotUrl(e.target.value)}
            placeholder="https://…"
            className="mt-1 w-full rounded-xl border border-white/15 bg-[#0A1128] px-3 py-2 text-sm text-white outline-none focus:border-[#FFB800] disabled:opacity-40"
          />
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-xl bg-[#FFB800] px-4 py-2 text-sm font-black text-[#0A1128] transition-colors hover:bg-[#F59E0B] disabled:opacity-60"
        >
          {submitting && (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#0A1128]/40 border-t-[#0A1128] motion-reduce:animate-none" />
          )}
          {submitting ? "Submitting…" : "Submit ticket"}
        </button>
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-black text-white/80">Your tickets</h4>
          <button
            type="button"
            onClick={loadTickets}
            disabled={loading}
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-bold text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "↻ Refresh"}
          </button>
        </div>

        {loading && tickets.length === 0 ? (
          <p className="rounded-2xl border border-white/10 bg-[#0F1D38] p-4 text-sm text-white/60">
            Loading your tickets…
          </p>
        ) : tickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#FFB800]/30 bg-[#0F1D38] p-6 text-center">
            <p className="text-sm font-black text-[#FFB800]">No tickets yet</p>
            <p className="mt-1 text-xs text-white/60">
              Raise an issue above and our hosts will get right on it.
            </p>
          </div>
        ) : (
          tickets.map((ticket) => {
            const cat = ticket.category ? ISSUE_TAG_META[ticket.category as IssueTag] : null;
            return (
              <article
                key={ticket.id}
                className="space-y-2 rounded-2xl border border-white/10 bg-[#0F1D38] p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip status={ticket.status} />
                  {cat && (
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${cat.colorClass}`}>
                      {cat.label}
                    </span>
                  )}
                  <span className="ml-auto text-[11px] text-white/50">{formatWhen(ticket.created_at)}</span>
                </div>
                <h5 className="text-sm font-black text-white">{ticket.subject || "(no subject)"}</h5>
                <p className="whitespace-pre-wrap text-sm text-white/75">{ticket.body}</p>
                {ticket.screenshot_url && (
                  <a
                    href={ticket.screenshot_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-xs font-bold text-sky-300 hover:text-sky-200"
                  >
                    🔗 View attached proof
                  </a>
                )}
                {ticket.admin_note && (
                  <div className="rounded-xl border border-[#FFB800]/30 bg-[#FFB800]/10 p-3">
                    <p className="text-[11px] font-black uppercase tracking-wide text-[#FFB800]">
                      Admin reply
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap text-sm text-white/85">{ticket.admin_note}</p>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
