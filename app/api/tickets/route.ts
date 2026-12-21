import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { recordAdminAction } from "@/lib/auditLog";
import { ISSUE_TAG_META, type IssueTag } from "@/lib/lobbyComms";
import { buildRecipientKeys } from "@/lib/notificationTypes";

/**
 * Dispute / Support Ticket API (Phase 3.2).
 *
 *   GET   /api/tickets        player mode (own tickets) OR admin mode (all tickets)
 *   POST  /api/tickets        a player creates a ticket
 *   PATCH /api/tickets        an admin changes a ticket's status / admin note
 *
 * All reads and writes go through the service role so RLS on support_tickets
 * can stay tight (players never touch the table directly). Every admin status
 * change is written to the admin audit log.
 */

const TICKET_STATUSES = ["open", "reviewing", "resolved", "rejected"] as const;
type TicketStatus = (typeof TICKET_STATUSES)[number];

// Player-raisable categories reuse the shared ISSUE_TAG_META source of truth.
// 'announcement' is a host notice, not a player dispute — excluded.
const PLAYER_CATEGORIES: IssueTag[] = (Object.keys(ISSUE_TAG_META) as IssueTag[]).filter(
  (k) => k !== "announcement"
);

const MAX_SUBJECT = 120;
const MAX_BODY = 4000;
const MAX_URL = 2048;
const MAX_NOTE = 2000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Caller = {
  sb: SupabaseClient | null;
  isAdmin: boolean;
  userId: string | null;
  email: string | null;
};

function bearerToken(req: NextRequest): string {
  const header = req.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

/**
 * Resolve the caller from an optional Bearer token. A valid admin token is
 * flagged isAdmin; any other valid user token is treated as an authenticated
 * player; a missing/invalid token falls back to guest (query-param) access.
 */
async function identifyCaller(req: NextRequest): Promise<Caller> {
  const sb = getServiceRoleSupabase() || getAdminSupabase();
  const token = bearerToken(req);
  if (!token) return { sb, isAdmin: false, userId: null, email: null };

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data, error } = await client.auth.getUser(token);
  const user = data?.user;
  if (error || !user) return { sb, isAdmin: false, userId: null, email: null };

  let isAdmin = false;
  if (sb) {
    const { data: roleRows } = await sb
      .from("admin_roles")
      .select("role")
      .eq("user_id", user.id);
    isAdmin = Boolean(roleRows && roleRows.length > 0);
  }

  return { sb, isAdmin, userId: user.id, email: user.email || null };
}

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, {
    name: "tickets-read",
    limit: 60,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const { sb, isAdmin, userId, email } = await identifyCaller(req);
  if (!sb) {
    return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
  }

  const url = new URL(req.url);
  const statusFilter = (url.searchParams.get("status") || "").trim();
  const categoryFilter = (url.searchParams.get("category") || "").trim();

  // ── (b) Admin mode: every ticket, optionally filterable ──────────────────
  if (isAdmin) {
    const base = sb.from("support_tickets").select("*");
    const byStatus = isTicketStatus(statusFilter) ? base.eq("status", statusFilter) : base;
    const byCategory = categoryFilter ? byStatus.eq("category", categoryFilter) : byStatus;
    const { data, error } = await byCategory
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, mode: "admin", tickets: data || [] });
  }

  // ── (a) Player mode: tickets owned by the caller ─────────────────────────
  // Authenticated players are matched by their user id; guest players (the
  // WhatsApp booking flow) are matched by a player_key / whatsapp query param.
  const whatsapp = (url.searchParams.get("whatsapp") || "").trim();
  const playerKeyParam = (url.searchParams.get("player_key") || "").trim();

  const keys = buildRecipientKeys({ userId, whatsapp, email });
  if (/^[uwe]:/.test(playerKeyParam) && !keys.includes(playerKeyParam)) {
    keys.push(playerKeyParam);
  }

  if (keys.length === 0) {
    return NextResponse.json({ success: true, mode: "player", tickets: [] });
  }

  const { data, error } = await sb
    .from("support_tickets")
    .select("*")
    .in("player_key", keys)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, mode: "player", tickets: data || [] });
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(req, {
    name: "tickets-create",
    limit: 5,
    windowMs: 10 * 60_000,
  });
  if (limited) return limited;

  const { sb, userId, email } = await identifyCaller(req);
  if (!sb) {
    return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid request body" }, { status: 400 });
  }

  const category = String(body.category || "").trim();
  const subject = String(body.subject || "").trim();
  const detail = String(body.body || "").trim();
  const screenshotUrl = String(body.screenshot_url || "").trim();

  if (!PLAYER_CATEGORIES.includes(category as IssueTag)) {
    return NextResponse.json(
      { success: false, message: "Choose a valid issue category." },
      { status: 400 }
    );
  }
  if (subject.length < 3 || subject.length > MAX_SUBJECT) {
    return NextResponse.json(
      { success: false, message: `Subject must be between 3 and ${MAX_SUBJECT} characters.` },
      { status: 400 }
    );
  }
  if (detail.length < 5 || detail.length > MAX_BODY) {
    return NextResponse.json(
      { success: false, message: `Details must be between 5 and ${MAX_BODY} characters.` },
      { status: 400 }
    );
  }
  if (screenshotUrl.length > MAX_URL) {
    return NextResponse.json(
      { success: false, message: "Screenshot reference is too long." },
      { status: 400 }
    );
  }

  // Resolve the owning player key (server-authoritative): auth user first, then
  // the phone number supplied by guest players for the WhatsApp booking flow.
  const whatsapp = String(body.whatsapp || "").replace(/\D/g, "").slice(-10);
  const keys = buildRecipientKeys({ userId, whatsapp, email });

  let playerKey = keys[0] || null;
  const bodyPlayerKey = String(body.player_key || "").trim();
  if (!playerKey && /^[uwe]:/.test(bodyPlayerKey)) playerKey = bodyPlayerKey;
  if (!playerKey) {
    return NextResponse.json(
      { success: false, message: "Sign in or provide a valid WhatsApp number to raise a ticket." },
      { status: 400 }
    );
  }

  const eventId = String(body.event_id || "").trim();
  const registrationId = String(body.registration_id || "").trim();
  const priority = ["low", "normal", "high"].includes(String(body.priority || ""))
    ? String(body.priority)
    : "normal";

  const { data, error } = await sb
    .from("support_tickets")
    .insert({
      player_key: playerKey,
      user_id: userId,
      event_id: UUID_RE.test(eventId) ? eventId : null,
      registration_id: UUID_RE.test(registrationId) ? registrationId : null,
      category,
      subject,
      body: detail,
      screenshot_url: screenshotUrl || null,
      status: "open",
      priority,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, ticket: data });
}

export async function PATCH(req: NextRequest) {
  const limited = await enforceRateLimit(req, {
    name: "tickets-admin",
    limit: 60,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const caller = await identifyCaller(req);
  if (!caller.sb) {
    return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
  }
  if (!caller.isAdmin) {
    return NextResponse.json(
      { success: false, message: "Forbidden: admin role required" },
      { status: 403 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid request body" }, { status: 400 });
  }

  const ticketId = String(body.ticketId || "").trim();
  const status = String(body.status || "").trim();
  const priority = String(body.priority || "").trim();
  const adminNote = typeof body.admin_note === "string" ? body.admin_note.trim() : undefined;

  if (!UUID_RE.test(ticketId)) {
    return NextResponse.json({ success: false, message: "Valid ticket id required." }, { status: 400 });
  }
  if (!isTicketStatus(status)) {
    return NextResponse.json({ success: false, message: "Invalid ticket status." }, { status: 400 });
  }

  const { data: existing } = await caller.sb
    .from("support_tickets")
    .select("id")
    .eq("id", ticketId)
    .maybeSingle();
  if (!existing) {
    return NextResponse.json({ success: false, message: "Ticket not found." }, { status: 404 });
  }

  const patch: Record<string, unknown> = { status };
  if (adminNote !== undefined) patch.admin_note = adminNote.slice(0, MAX_NOTE) || null;
  if (["low", "normal", "high"].includes(priority)) patch.priority = priority;
  if (status === "resolved" || status === "rejected") {
    patch.resolved_by = caller.email || "admin";
    patch.resolved_at = new Date().toISOString();
  }

  const { data, error } = await caller.sb
    .from("support_tickets")
    .update(patch)
    .eq("id", ticketId)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }

  await recordAdminAction({
    sb: caller.sb,
    adminEmail: caller.email || "admin",
    action: "resolve_ticket",
    target: ticketId,
    detail: { ticketId, status, priority: priority || null, adminNote: adminNote ?? null },
    req,
  });

  return NextResponse.json({ success: true, ticket: data });
}
