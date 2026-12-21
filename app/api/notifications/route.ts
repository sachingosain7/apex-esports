// ============================================================
// Uprising Esports — /api/notifications
//   GET  -> the caller's notification feed (player + admin task queue)
//   POST -> mark one / all notifications read
//
// The `notifications` table is locked to the server (service-role only),
// so every read/write for players AND admins goes through this route.
// Identity is resolved from the session (u:key) plus the caller's
// whatsapp/email (w:/e: keys) so bookings made while logged-out are
// still delivered after they sign in.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { buildRecipientKeys } from "@/lib/notificationTypes";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  ensureDailyNudges,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  signDeviceFeedToken,
  verifyDeviceFeedToken,
} from "@/lib/notifications";

interface Caller {
  userId: string | null;
  email: string | null;
  whatsapp: string | null;
  keys: string[];
  isAdmin: boolean;
}

async function resolveCaller(req: NextRequest, allowDeviceToken = true): Promise<Caller> {
  const svc = getServiceRoleSupabase();

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const deviceTok = req.nextUrl.searchParams.get("deviceToken") || req.headers.get("x-device-token") || "";

  if (!token && allowDeviceToken && deviceTok) {
    const decoded = verifyDeviceFeedToken(deviceTok);
    if (decoded) {
      return {
        userId: null,
        email: null,
        whatsapp: null,
        keys: decoded.keys,
        isAdmin: decoded.isAdmin,
      };
    }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

  let userId: string | null = null;
  let email: string | null = null;
  let metaWhatsapp: string | null = null;

  if (token && url && anonKey) {
    try {
      const anon = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await anon.auth.getUser(token);
      if (data?.user) {
        userId = data.user.id;
        email = data.user.email || null;
        const meta = (data.user.user_metadata || {}) as Record<string, unknown>;
        metaWhatsapp = typeof meta.whatsapp === "string" ? meta.whatsapp : null;
      }
    } catch {
      // treat as guest
    }
  }

  // Only derive notification keys from verified session / DB-owned records (never unverified query params).
  const keys = new Set<string>();
  buildRecipientKeys({ userId, whatsapp: metaWhatsapp, email }).forEach((k) => keys.add(k));

  // Pull the wallet row & any squad registrations so phone-keyed notifications also appear for signed-in users.
  if (userId && svc) {
    try {
      const { data: wallet } = await svc
        .from("user_wallets")
        .select("whatsapp, email")
        .eq("user_id", userId)
        .limit(1);
      const w = (wallet as { whatsapp?: string | null; email?: string | null }[] | null)?.[0];
      if (w) {
        buildRecipientKeys({ whatsapp: w.whatsapp, email: w.email }).forEach((k) => keys.add(k));
      }
    } catch {
      // ignore
    }

    try {
      const { data: myRegs } = await svc
        .from("registrations")
        .select("whatsapp")
        .eq("user_id", userId)
        .limit(20);
      (myRegs as { whatsapp?: string | null }[] | null)?.forEach((reg) => {
        if (reg.whatsapp) {
          buildRecipientKeys({ whatsapp: reg.whatsapp }).forEach((k) => keys.add(k));
        }
      });
    } catch {
      // ignore
    }
  }

  let isAdmin = false;
  if (userId && svc) {
    const { data: roleRows } = await svc
      .from("admin_roles")
      .select("role")
      .eq("user_id", userId)
      .limit(1);
    isAdmin = Boolean(roleRows && (roleRows as unknown[]).length > 0);
  }

  return { userId, email, whatsapp: metaWhatsapp, keys: Array.from(keys), isAdmin };
}

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "notifications-get", limit: 90, windowMs: 60_000 });
  if (limited) return limited;

  const caller = await resolveCaller(req, false);
  if (!caller.userId) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }

  // Once-per-day nudge for players (deduped; no cron needed).
  if (!caller.isAdmin) {
    await ensureDailyNudges({
      userId: caller.userId,
      whatsapp: caller.whatsapp,
      email: caller.email,
    });
  }

  const feed = await listNotifications({ keys: caller.keys, isAdmin: caller.isAdmin });
  const deviceToken =
    caller.keys.length > 0 || caller.isAdmin
      ? signDeviceFeedToken({ keys: caller.keys, isAdmin: caller.isAdmin })
      : null;

  return NextResponse.json({
    success: true,
    isAdmin: caller.isAdmin,
    deviceToken,
    feed,
  });
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "notifications-post", limit: 40, windowMs: 60_000 });
  if (limited) return limited;

  const caller = await resolveCaller(req, false);
  if (!caller.userId) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const action = typeof body.action === "string" ? body.action : "";

  if (action === "mark_read") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) {
      return NextResponse.json({ success: false, message: "Missing notification id" }, { status: 400 });
    }
    const ok = await markNotificationRead({ id, keys: caller.keys, isAdmin: caller.isAdmin });
    return NextResponse.json({ success: ok });
  }

  if (action === "mark_all_read") {
    const scope = body.scope === "admin" ? "admin" : "user";
    const updated = await markAllNotificationsRead({
      keys: caller.keys,
      isAdmin: caller.isAdmin,
      scope,
    });
    return NextResponse.json({ success: true, updated });
  }

  return NextResponse.json({ success: false, message: "Unknown action" }, { status: 400 });
}
