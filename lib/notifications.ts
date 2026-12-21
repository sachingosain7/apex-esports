// ============================================================
// Uprising Esports — Notification server helpers.
// SERVER-ONLY. Talks to the locked-down `notifications` table
// through the service-role client, exactly like the wallet API.
//
// All player/admin reads + read-state writes flow through here,
// and the once-per-day nudges are generated on demand (deduped)
// so no cron job is required.
// ============================================================

import { createHmac, timingSafeEqual } from "crypto";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { getTodayIstDateKey } from "@/lib/dateFilter";
import {
  buildRecipientKeys,
  phoneVariants,
  type NotificationDTO,
  type NotificationFeed,
  type NotificationPriority,
} from "@/lib/notificationTypes";

interface NotifRow {
  id: string;
  audience: string;
  recipient_key: string | null;
  recipient_id: string | null;
  category: string;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  event_id: string | null;
  priority: string;
  requires_action: boolean;
  meta: Record<string, unknown> | null;
  dedupe_key: string | null;
  read_at: string | null;
  created_at: string;
}

/** Notifications are locked to the server; only a service-role client can touch them. */
export function getNotifClient() {
  return getServiceRoleSupabase();
}

function isMissingTable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || msg.includes("does not exist") || msg.includes("schema cache");
}

function mapRow(r: NotifRow): NotificationDTO {
  const priority: NotificationPriority =
    r.priority === "high" || r.priority === "low" ? r.priority : "normal";
  return {
    id: r.id,
    audience: r.audience === "admin" ? "admin" : "user",
    category: r.category,
    kind: r.kind,
    title: r.title,
    body: r.body || "",
    href: r.href || null,
    eventId: r.event_id || null,
    priority,
    requiresAction: Boolean(r.requires_action),
    read: Boolean(r.read_at),
    createdAt: r.created_at,
    meta: r.meta || {},
  };
}

export interface FeedParams {
  /** Every wallet key the caller may own (u:/w:/e:). */
  keys: string[];
  isAdmin: boolean;
  limit?: number;
}

/**
 * Build the feed for one caller: their personal notifications, plus the
 * admin task queue when they are staff. Unread totals are counted exactly.
 */
export async function listNotifications(params: FeedParams): Promise<NotificationFeed> {
  const feed: NotificationFeed = {
    isAdmin: params.isAdmin,
    items: [],
    userUnread: 0,
    adminUnread: 0,
    adminByCategory: {},
  };
  const sb = getNotifClient();
  if (!sb) return feed;

  const limit = params.limit ?? 80;
  const scopes: Promise<void>[] = [];

  // 1. Personal notifications (matched by any of the caller's wallet keys)
  if (params.keys.length > 0) {
    scopes.push(
      (async () => {
        const { data, error } = await sb
          .from("notifications")
          .select("*")
          .eq("audience", "user")
          .in("recipient_key", params.keys)
          .order("created_at", { ascending: false })
          .limit(limit);
        if (error) {
          if (isMissingTable(error)) feed.schemaMissing = true;
          return;
        }
        (data as NotifRow[] | null)?.forEach((r) => feed.items.push(mapRow(r)));

        const { count } = await sb
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("audience", "user")
          .in("recipient_key", params.keys)
          .is("read_at", null);
        feed.userUnread = count || 0;
      })()
    );
  }

  // 2. Admin task queue (global) when the caller is staff
  if (params.isAdmin) {
    scopes.push(
      (async () => {
        const { data, error } = await sb
          .from("notifications")
          .select("*")
          .eq("audience", "admin")
          .order("created_at", { ascending: false })
          .limit(limit);
        if (error) {
          if (isMissingTable(error)) feed.schemaMissing = true;
          return;
        }
        const rows = (data as NotifRow[] | null) || [];
        rows.forEach((r) => feed.items.push(mapRow(r)));

        // Exact unread count + per-category unread (for the workflow tabs)
        const { data: unread } = await sb
          .from("notifications")
          .select("category")
          .eq("audience", "admin")
          .is("read_at", null)
          .limit(500);
        (unread as { category: string }[] | null)?.forEach((r) => {
          feed.adminByCategory[r.category] = (feed.adminByCategory[r.category] || 0) + 1;
        });
        feed.adminUnread = (unread as unknown[] | null)?.length || 0;
      })()
    );
  }

  await Promise.all(scopes);

  feed.items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return feed;
}

/** Mark a single notification read — only if the caller owns it. */
export async function markNotificationRead(params: {
  id: string;
  keys: string[];
  isAdmin: boolean;
}): Promise<boolean> {
  const sb = getNotifClient();
  if (!sb) return false;

  const { data } = await sb
    .from("notifications")
    .select("id, audience, recipient_key")
    .eq("id", params.id)
    .limit(1);
  const row = (data as { id: string; audience: string; recipient_key: string | null }[] | null)?.[0];
  if (!row) return false;

  const owns =
    row.audience === "admin"
      ? params.isAdmin
      : row.recipient_key != null && params.keys.includes(row.recipient_key);
  if (!owns) return false;

  await sb.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", params.id);
  return true;
}

/** Mark every notification in a scope read (user scope restricted to the caller's keys). */
export async function markAllNotificationsRead(params: {
  keys: string[];
  isAdmin: boolean;
  scope: "user" | "admin";
}): Promise<number> {
  const sb = getNotifClient();
  if (!sb) return 0;

  const nowIso = new Date().toISOString();

  if (params.scope === "admin") {
    if (!params.isAdmin) return 0;
    const { data } = await sb
      .from("notifications")
      .update({ read_at: nowIso })
      .eq("audience", "admin")
      .is("read_at", null)
      .select("id");
    return (data as unknown[] | null)?.length || 0;
  }

  if (params.keys.length === 0) return 0;
  const { data } = await sb
    .from("notifications")
    .update({ read_at: nowIso })
    .eq("audience", "user")
    .in("recipient_key", params.keys)
    .is("read_at", null)
    .select("id");
  return (data as unknown[] | null)?.length || 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// DAILY NUDGES — one deduped reminder / tip per player per day (IST).
// No cron: generated on demand when the feed is fetched.
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/** Rotating motivational tips (a different one each day of the week). */
const DAILY_TIPS: { title: string; body: string; href: string }[] = [
  {
    title: "💡 Fact · Early Bird Saves You Money",
    body: "The first few slots of every lobby are priced at the Early Bird rate — cheaper than the standard entry. Book early and keep the difference.",
    href: "/",
  },
  {
    title: "💡 Fact · Your Room IDP Arrives Here First",
    body: "The moment the host releases the Room ID & Password, it lands in this bell. Keep notifications on so you never miss your slot.",
    href: "/my-tournaments",
  },
  {
    title: "💡 Fact · The Wallet Books Faster",
    body: "Top up your Uprising wallet once and every future slot is a one-tap booking — no UTR, no screenshot, no waiting.",
    href: "/profile",
  },
  {
    title: "💡 Fact · Squad Slots Fill Fast",
    body: "Popular scrims and tournaments often fill within minutes. Reserve your slot early to lock your place and your squad number.",
    href: "/",
  },
  {
    title: "💡 Fact · Your Prize Goes Straight to Your Wallet",
    body: "Win any lobby and the prize is credited directly to your Uprising wallet — withdraw it to UPI or Paytm anytime.",
    href: "/profile",
  },
  {
    title: "💡 Fact · Check the Points Table",
    body: "Every match result is published to the Points Table. Track your rank across matches and see exactly where your squad stands.",
    href: "/my-tournaments",
  },
  {
    title: "💡 Fact · Play More, Earn More",
    body: "Regular players get a feel for the meta and climb the points table faster. One lobby a day keeps your squad sharp.",
    href: "/",
  },
];

const DAILY_REMINDERS: { title: string; body: string }[] = [
  {
    title: "⏰ Your Squad Is Waiting",
    body: "You haven't booked a slot today. Fresh lobbies are live now — grab your slot before it fills and keep the winning streak going!",
  },
  {
    title: "⏰ Today's Lobbies Are Live 🎮",
    body: "New scrims and tournaments just opened. Slots are limited — book now and give your squad a shot at the prize pool today.",
  },
  {
    title: "⏰ Don't Miss Today's Action",
    body: "It's a great day to play. Reserve your slot now, get your Room IDP on time, and battle it out for the top of the points table!",
  },
];

/** Was there any booking activity for this identity today (IST)? */
async function hasBookingToday(
  sb: NonNullable<ReturnType<typeof getNotifClient>>,
  params: { userId?: string | null; whatsapp?: string | null }
): Promise<boolean> {
  const orParts: string[] = [];
  if (params.userId && params.userId.trim().length > 4) orParts.push(`user_id.eq.${params.userId}`);
  for (const v of phoneVariants(params.whatsapp || "")) orParts.push(`whatsapp.eq.${v}`);
  if (orParts.length === 0) return false;

  const dayKey = getTodayIstDateKey();
  const dayStartIso = new Date(`${dayKey}T00:00:00+05:30`).toISOString();

  const { data } = await sb
    .from("registrations")
    .select("id")
    .or(orParts.join(","))
    .gte("created_at", dayStartIso)
    .limit(1);
  return Boolean(data && (data as unknown[]).length > 0);
}

/**
 * Ensure the player has exactly one nudge for today.
 *   * No booking today  -> an encouraging reminder to book a slot.
 *   * Already booked     -> a rotating "good fact" tip.
 * Deduped per user per IST day, so calling it repeatedly is safe.
 */
export async function ensureDailyNudges(params: {
  userId?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}): Promise<void> {
  const sb = getNotifClient();
  if (!sb) return;

  const keys = buildRecipientKeys(params);
  if (keys.length === 0) return;
  const primaryKey = keys[0];

  const dayKey = getTodayIstDateKey();
  if (!dayKey) return;
  const dedupeKey = `daily:${primaryKey}:${dayKey}`;

  const { data: existing } = await sb
    .from("notifications")
    .select("id")
    .eq("dedupe_key", dedupeKey)
    .limit(1);
  if (existing && (existing as unknown[]).length > 0) return;

  const booked = await hasBookingToday(sb, params);
  const dayOfYear = Math.floor(Date.now() / DAY_MS);
  const tip = DAILY_TIPS[dayOfYear % DAILY_TIPS.length];
  const reminder = DAILY_REMINDERS[dayOfYear % DAILY_REMINDERS.length];

  const row = booked
    ? {
        audience: "user",
        recipient_key: primaryKey,
        recipient_id: params.userId || null,
        category: "fact",
        kind: "daily_tip",
        title: tip.title,
        body: tip.body,
        href: tip.href,
        priority: "low",
        requires_action: false,
        meta: { day: dayKey },
        dedupe_key: dedupeKey,
      }
    : {
        audience: "user",
        recipient_key: primaryKey,
        recipient_id: params.userId || null,
        category: "reminder",
        kind: "daily_reminder",
        title: reminder.title,
        body: reminder.body,
        href: "/",
        priority: "normal",
        requires_action: false,
        meta: { day: dayKey },
        dedupe_key: dedupeKey,
      };

  try {
    await sb.from("notifications").insert(row);
  } catch {
    // Duplicate (race) or missing table — safe to ignore.
  }
}

function getDeviceTokenSecret(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "uprising-notif-v1";
  return createHmac("sha256", "uprising-device-feed-secret").update(key).digest("hex");
}

/**
 * Issues a read-only HMAC-signed token scoped strictly to notification feed keys
 * so the Android APK background receiver can fetch new notifications outside the app
 * for up to 30 days without storing raw admin/session tokens.
 */
export function signDeviceFeedToken(params: { keys: string[]; isAdmin: boolean }): string {
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  const payloadObj = { keys: params.keys, isAdmin: params.isAdmin, exp };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = createHmac("sha256", getDeviceTokenSecret()).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}

export function verifyDeviceFeedToken(
  token: string
): { keys: string[]; isAdmin: boolean } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    const expected = createHmac("sha256", getDeviceTokenSecret()).update(payloadB64).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      keys?: string[];
      isAdmin?: boolean;
      exp?: number;
    };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      keys: Array.isArray(parsed.keys) ? parsed.keys.filter((k) => typeof k === "string") : [],
      isAdmin: Boolean(parsed.isAdmin),
    };
  } catch {
    return null;
  }
}

/**
 * Shared idempotent notification insert with legacy-column compatibility fallback.
 */
export async function pushNotificationSafely(
  sb: NonNullable<ReturnType<typeof getServiceRoleSupabase>>,
  payload: Record<string, unknown>,
  fallbackUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const dk = typeof payload.dedupe_key === "string" ? payload.dedupe_key : null;
  if (dk) {
    try {
      const { data: existing } = await sb
        .from("notifications")
        .select("id")
        .eq("dedupe_key", dk)
        .limit(1);
      if (existing && existing.length > 0) {
        return { ok: true };
      }
    } catch {
      // proceed to insert
    }
  }

  const { error: insErr } = await sb.from("notifications").insert(payload);
  if (!insErr) return { ok: true };

  const legacyPayload: Record<string, unknown> = {
    ...payload,
    user_id: payload.recipient_id || fallbackUserId || null,
    type: payload.kind || "alert",
    message: payload.body || payload.title,
  };
  const { error: legErr } = await sb.from("notifications").insert(legacyPayload);
  if (!legErr) return { ok: true };

  try {
    const { error: rpcErr } = await sb.rpc("notif_push", {
      p_audience: String(payload.audience || "user"),
      p_recipient_key: (payload.recipient_key as string | null) ?? null,
      p_recipient_id: (payload.recipient_id as string | null) ?? null,
      p_category: String(payload.category || "lobby"),
      p_kind: String(payload.kind || "alert"),
      p_title: String(payload.title || "Notification"),
      p_body: String(payload.body || ""),
      p_href: String(payload.href || "/"),
      p_event_id: (payload.event_id as string | null) ?? null,
      p_registration_id: (payload.registration_id as string | null) ?? null,
      p_priority: String(payload.priority || "high"),
      p_requires_action: Boolean(payload.requires_action),
      p_meta: payload.meta || {},
      p_dedupe_key: dk,
    });
    if (!rpcErr) return { ok: true };
    return { ok: false, error: rpcErr.message || legErr.message };
  } catch (err: unknown) {
    return { ok: false, error: (err as Error).message || insErr.message };
  }
}
