import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { buildRecipientKeys } from "@/lib/notificationTypes";
import { pushNotificationSafely } from "@/lib/notifications";
import { enforceRateLimit } from "@/lib/rateLimit";

async function verifyAdmin(req: NextRequest): Promise<{ ok: boolean; userId: string | null; error?: string }> {
  const svc = getServiceRoleSupabase();
  if (!svc) return { ok: false, userId: null, error: "Server service role missing." };

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false, userId: null, error: "Missing admin authorization token." };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) return { ok: false, userId: null, error: "Supabase config missing." };

  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data } = await anon.auth.getUser(token);
  const uid = data?.user?.id || null;
  if (!uid) return { ok: false, userId: null, error: "Invalid admin session." };

  const { data: roleRows } = await svc.from("admin_roles").select("role").eq("user_id", uid).limit(1);
  if (!roleRows || roleRows.length === 0) return { ok: false, userId: uid, error: "Admin role required." };

  return { ok: true, userId: uid };
}

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "notif-push-event", limit: 30, windowMs: 60_000 });
    if (limited) return limited;

    const auth = await verifyAdmin(req);
    const svc = getServiceRoleSupabase();
    if (!auth.ok || !svc) {
      return NextResponse.json({ success: false, message: auth.error || "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as {
      type?: "points_published" | "slot_confirmed" | "payout_received";
      eventId?: string;
      matchNumber?: number | null;
      registrationId?: string;
      walletKey?: string;
      amountPaise?: number;
      note?: string;
    };

    const stamp = Math.floor(Date.now() / 15000); // dedupes accidental rapid double-taps within 15s

    if (body.type === "points_published" && body.eventId) {
      const { data: ev } = await svc
        .from("events")
        .select("id, title")
        .eq("id", body.eventId)
        .maybeSingle();

      const eventTitle = ev?.title || "Match Lobby";
      const matchLabel = body.matchNumber ? `Match ${body.matchNumber}` : "Final Points Table & Top 4";

      const { data: regRows } = await svc
        .from("registrations")
        .select("id, user_id, whatsapp, team_name, slot_number")
        .eq("event_id", body.eventId)
        .eq("status", "confirmed");

      const squads = (regRows || []) as {
        id: string;
        user_id: string | null;
        whatsapp: string | null;
        team_name: string;
        slot_number: number | null;
      }[];

      let notified = 0;
      for (const r of squads) {
        const key = buildRecipientKeys({ userId: r.user_id, whatsapp: r.whatsapp })[0];
        if (!key) continue;
        const res = await pushNotificationSafely(
          svc,
          {
            audience: "user",
            recipient_key: key,
            recipient_id: r.user_id || null,
            category: "lobby",
            kind: "points_published",
            title: `🏆 ${matchLabel} Published · ${eventTitle}`,
            body: `Standings & Points Table for ${eventTitle} (${matchLabel}) are live! Tap to check your rank & WWCD.`,
            href: `/results/${body.eventId}`,
            event_id: body.eventId,
            registration_id: r.id,
            priority: "high",
            requires_action: false,
            meta: { matchNumber: body.matchNumber || null, team: r.team_name },
            dedupe_key: `pts:${body.eventId}:${body.matchNumber || "all"}:${r.id}:${stamp}`,
          },
          auth.userId
        );
        if (res.ok) notified++;
      }

      return NextResponse.json({ success: true, notified, totalSquads: squads.length });
    }

    if (body.type === "slot_confirmed" && body.registrationId) {
      const { data: reg } = await svc
        .from("registrations")
        .select("id, event_id, user_id, whatsapp, team_name, slot_number")
        .eq("id", body.registrationId)
        .maybeSingle();

      if (!reg) {
        return NextResponse.json({ success: false, message: "Registration not found." }, { status: 404 });
      }
      const { data: ev } = await svc.from("events").select("title").eq("id", reg.event_id).maybeSingle();
      const key = buildRecipientKeys({ userId: reg.user_id, whatsapp: reg.whatsapp })[0];
      if (!key) {
        return NextResponse.json({ success: true, notified: 0 });
      }

      const res = await pushNotificationSafely(
        svc,
        {
          audience: "user",
          recipient_key: key,
          recipient_id: reg.user_id || null,
          category: "slot",
          kind: "slot_confirmed",
          title: `✅ Slot Confirmed${reg.slot_number ? ` · Slot #${reg.slot_number}` : ""}`,
          body: `Team ${reg.team_name} is confirmed for ${ev?.title || "the match"}! IDP & Lobby Group are now unlocked.`,
          href: "/my-tournaments",
          event_id: reg.event_id,
          registration_id: reg.id,
          priority: "high",
          requires_action: false,
          meta: { slot: reg.slot_number, team: reg.team_name },
          dedupe_key: `slot_conf:${reg.id}:${stamp}`,
        },
        auth.userId
      );

      return NextResponse.json({ success: res.ok, notified: res.ok ? 1 : 0 });
    }

    if (body.type === "payout_received" && body.walletKey) {
      const rupees = Math.round((body.amountPaise || 0) / 100);
      const res = await pushNotificationSafely(
        svc,
        {
          audience: "user",
          recipient_key: body.walletKey,
          recipient_id: body.walletKey.startsWith("u:") ? body.walletKey.slice(2) : null,
          category: "wallet",
          kind: "payout_received",
          title: `🏧 Payout Received · ₹${rupees}`,
          body: body.note || `₹${rupees} payout has been sent to your account/wallet.`,
          href: "/profile",
          priority: "high",
          requires_action: false,
          meta: { amountPaise: body.amountPaise || 0 },
          dedupe_key: `payout:${body.walletKey}:${stamp}`,
        },
        auth.userId
      );
      return NextResponse.json({ success: res.ok, notified: res.ok ? 1 : 0 });
    }

    return NextResponse.json({ success: false, message: "Unsupported notification type." }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, message: (err as Error).message || "Push notification error." },
      { status: 500 }
    );
  }
}
