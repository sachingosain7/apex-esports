import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  sendIdpEmail,
  getEmailConfigStatus,
  IdpNotificationPayload,
  IdpMatchInfo,
} from "@/lib/emailService";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { buildRecipientKeys } from "@/lib/notificationTypes";
import { ORG_NAME, SITE_DOMAIN } from "@/lib/config";
import { parse3MatchIDP } from "@/lib/matchIdp";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getVerifiedUser } from "@/lib/serverAuth";

function shortVersionHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

async function verifyAdminCaller(req: NextRequest): Promise<{ ok: boolean; userId: string | null; error?: string }> {
  const svc = getServiceRoleSupabase();
  if (!svc) {
    return { ok: false, userId: null, error: "Server service role key missing in Vercel." };
  }

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false, userId: null, error: "Admin sign-in required for lobby IDP broadcast." };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) {
    return { ok: false, userId: null, error: "Supabase URL/anon config missing." };
  }

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await anon.auth.getUser(token);
  const userId = data?.user?.id || null;
  if (!userId) {
    return { ok: false, userId: null, error: "Invalid or expired admin session." };
  }

  const { data: roleRows } = await svc
    .from("admin_roles")
    .select("role")
    .eq("user_id", userId)
    .limit(1);

  if (!roleRows || roleRows.length === 0) {
    return { ok: false, userId, error: "Admin privileges required." };
  }

  return { ok: true, userId };
}

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "email-idp", limit: 15, windowMs: 60_000 });
    if (limited) return limited;

    const body = await req.json();
    const {
      eventId,
      recipientEmail,
      teamName,
      slotNumber,
      matches: customMatches,
      whatsappGroupLink,
      roomIdOverride,
      roomPasswordOverride,
    } = body as {
      eventId?: string;
      recipientEmail?: string;
      teamName?: string;
      slotNumber?: number | null;
      matches?: IdpMatchInfo[];
      whatsappGroupLink?: string | null;
      roomIdOverride?: string | null;
      roomPasswordOverride?: string | null;
    };

    if (!eventId && (!customMatches || customMatches.length === 0)) {
      return NextResponse.json(
        { success: false, message: "Missing eventId or match credentials." },
        { status: 400 }
      );
    }

    const svc = getServiceRoleSupabase();

    // ── Scenario A: Single-player self-email ("Send to my Gmail" on /my-tournaments) ──
    if (recipientEmail && typeof recipientEmail === "string" && recipientEmail.trim()) {
      const caller = await getVerifiedUser(req);
      if (!caller || !svc || !eventId) {
        return NextResponse.json(
          { success: false, message: "Sign in and a valid match lobby are required to email IDP." },
          { status: caller ? 400 : 401 }
        );
      }

      // Check admin or confirmed registration owned by caller (user_id or matching WhatsApp)
      const { data: roleRows } = await svc
        .from("admin_roles")
        .select("role")
        .eq("user_id", caller.userId)
        .limit(1);
      const isCallerAdmin = Boolean(roleRows && roleRows.length > 0);

      if (!isCallerAdmin) {
        const cleanWa = caller.whatsapp ? caller.whatsapp.replace(/\D/g, "").slice(-10) : "";
        let hasConfirmed = false;
        const { data: byUser } = await svc
          .from("registrations")
          .select("id")
          .eq("event_id", eventId)
          .eq("status", "confirmed")
          .eq("user_id", caller.userId)
          .limit(1);
        if (byUser && byUser.length > 0) hasConfirmed = true;

        if (!hasConfirmed && cleanWa.length === 10) {
          const { data: byWa } = await svc
            .from("registrations")
            .select("id")
            .eq("event_id", eventId)
            .eq("status", "confirmed")
            .in("whatsapp", [cleanWa, `+91${cleanWa}`, `91${cleanWa}`])
            .limit(1);
          if (byWa && byWa.length > 0) hasConfirmed = true;
        }

        if (!hasConfirmed) {
          return NextResponse.json(
            { success: false, message: "No confirmed slot found for this lobby." },
            { status: 403 }
          );
        }
      }

      let eventTitle = "Uprising Scrims Tournament";
      let eventMode = "Squad";
      let groupLink = whatsappGroupLink || null;
      let resolvedMatches: IdpMatchInfo[] = [];

      const { data: eventData } = await svc
        .from("events")
        .select("title, mode, room_id, room_password, idp_times, start_times, maps, whatsapp_group_link")
        .eq("id", eventId)
        .maybeSingle();

      if (eventData) {
        eventTitle = eventData.title;
        eventMode = eventData.mode || "Squad";
        if (!groupLink) groupLink = eventData.whatsapp_group_link;
        const parsed = parse3MatchIDP({
          roomId: eventData.room_id,
          roomPassword: eventData.room_password,
          idpTimes: eventData.idp_times,
          startTimes: eventData.start_times,
          maps: eventData.maps,
        });
        resolvedMatches = parsed.map((m) => ({
          matchNumber: m.matchNumber,
          map: m.map,
          roomId: m.roomId || "PENDING",
          roomPassword: m.password || "PENDING",
          startTime: m.startTime,
          idpTime: m.idpTime,
        }));
      }

      if (isCallerAdmin && customMatches && Array.isArray(customMatches) && customMatches.length > 0) {
        resolvedMatches = customMatches;
      }

      if (resolvedMatches.length === 0) {
        return NextResponse.json(
          { success: false, message: "No match IDP credentials found to email." },
          { status: 400 }
        );
      }

      const payload: IdpNotificationPayload = {
        recipientEmail: recipientEmail.trim(),
        teamName: teamName || "Registered Squad",
        lobbyTitle: eventTitle,
        lobbyMode: eventMode,
        assignedSlot: slotNumber || null,
        whatsappGroupLink: groupLink,
        matches: resolvedMatches,
      };

      const result = await sendIdpEmail(payload);
      return NextResponse.json(result);
    }

    // ── Scenario B: Admin Batch Push / Broadcast to Confirmed Captains + In-App Notifications ──
    if (!eventId) {
      return NextResponse.json(
        { success: false, message: "eventId is required to push IDP notifications." },
        { status: 400 }
      );
    }

    const adminCheck = await verifyAdminCaller(req);
    if (!adminCheck.ok || !svc) {
      return NextResponse.json(
        { success: false, message: adminCheck.error || "Unauthorized" },
        { status: adminCheck.error?.includes("required for") ? 401 : 403 }
      );
    }

    const { data: eventData, error: eventErr } = await svc
      .from("events")
      .select("id, title, mode, room_id, room_password, idp_times, start_times, maps, whatsapp_group_link")
      .eq("id", eventId)
      .maybeSingle();

    if (eventErr || !eventData) {
      return NextResponse.json(
        { success: false, message: eventErr?.message || "Lobby not found." },
        { status: 404 }
      );
    }

    const effectiveRoomId = (roomIdOverride ?? eventData.room_id ?? "").toString();
    const effectiveRoomPass = (roomPasswordOverride ?? eventData.room_password ?? "").toString();
    const groupLink = whatsappGroupLink ?? eventData.whatsapp_group_link ?? null;

    const parsed = parse3MatchIDP({
      roomId: effectiveRoomId,
      roomPassword: effectiveRoomPass,
      idpTimes: eventData.idp_times,
      startTimes: eventData.start_times,
      maps: eventData.maps,
    });

    const resolvedMatches: IdpMatchInfo[] =
      customMatches && Array.isArray(customMatches) && customMatches.length > 0
        ? customMatches
        : parsed.map((m) => ({
            matchNumber: m.matchNumber,
            map: m.map,
            roomId: m.roomId || "PENDING",
            roomPassword: m.password || "PENDING",
            startTime: m.startTime,
            idpTime: m.idpTime,
          }));

    const hasRealRoomId = parsed.some(
      (m) => m.roomId && m.roomId.trim() !== "" && !m.roomId.toUpperCase().includes("PENDING")
    );

    const { data: regRows } = await svc
      .from("registrations")
      .select("id, team_name, whatsapp, slot_number, status, user_id")
      .eq("event_id", eventId)
      .eq("status", "confirmed");

    const confirmedSquads = (regRows || []) as {
      id: string;
      team_name: string;
      whatsapp: string | null;
      slot_number: number | null;
      status: string;
      user_id: string | null;
    }[];

    const emailConfig = getEmailConfigStatus();
    const versionHash = shortVersionHash(`${effectiveRoomId}|${effectiveRoomPass}`);
    const recipientsMap = new Map<
      string,
      { email: string; teamName: string; slotNumber: number | null }
    >();

    let inAppNotifiedCount = 0;
    let lastNotifError: string | null = null;

    const pushNotifSafely = async (payload: Record<string, unknown>): Promise<boolean> => {
      const dk = typeof payload.dedupe_key === "string" ? payload.dedupe_key : null;
      if (dk) {
        try {
          const { data: existing } = await svc
            .from("notifications")
            .select("id")
            .eq("dedupe_key", dk)
            .limit(1);
          if (existing && existing.length > 0) {
            return true; // Already notified for this exact IDP version
          }
        } catch {
          // Proceed to insert attempt
        }
      }

      const { error: insErr } = await svc.from("notifications").insert(payload);
      if (!insErr) return true;
      lastNotifError = insErr.message;

      // Compatibility fallback if legacy columns (user_id / type / message) have NOT NULL constraints
      const legacyPayload: Record<string, unknown> = {
        ...payload,
        user_id: payload.recipient_id || adminCheck.userId || null,
        type: payload.kind || "idp_live",
        message: payload.body || payload.title,
      };
      const { error: legErr } = await svc.from("notifications").insert(legacyPayload);
      if (!legErr) return true;

      // Strip any unknown legacy columns and retry via Postgres RPC notif_push if installed
      try {
        const { error: rpcErr } = await svc.rpc("notif_push", {
          p_audience: String(payload.audience || "user"),
          p_recipient_key: (payload.recipient_key as string | null) ?? null,
          p_recipient_id: (payload.recipient_id as string | null) ?? null,
          p_category: String(payload.category || "idp"),
          p_kind: String(payload.kind || "idp_live"),
          p_title: String(payload.title || "Room ID & Password LIVE"),
          p_body: String(payload.body || ""),
          p_href: String(payload.href || "/my-tournaments"),
          p_event_id: (payload.event_id as string | null) ?? null,
          p_registration_id: (payload.registration_id as string | null) ?? null,
          p_priority: String(payload.priority || "high"),
          p_requires_action: Boolean(payload.requires_action),
          p_meta: payload.meta || {},
          p_dedupe_key: dk,
        });
        if (!rpcErr) return true;
        lastNotifError = rpcErr.message || legErr.message;
      } catch {
        // retain error
      }
      return false;
    };

    for (const r of confirmedSquads) {
      let email = "";

      // 1. Resolve from Supabase Auth user if user_id is linked
      if (r.user_id) {
        try {
          const { data: userData } = await svc.auth.admin.getUserById(r.user_id);
          if (userData?.user?.email) {
            email = userData.user.email.trim().toLowerCase();
          }
        } catch {
          // fallback below
        }
      }

      // 2. Fallback: Resolve from user_wallets by normalized phone key w:<last10>
      if (!email && r.whatsapp) {
        const digits = r.whatsapp.replace(/\D/g, "");
        if (digits.length >= 10) {
          const walletKey = `w:${digits.slice(-10)}`;
          try {
            const { data: wRows } = await svc
              .from("user_wallets")
              .select("email")
              .eq("wallet_key", walletKey)
              .limit(1);
            const wEmail = (wRows as { email?: string | null }[] | null)?.[0]?.email;
            if (wEmail && wEmail.includes("@")) {
              email = wEmail.trim().toLowerCase();
            }
          } catch {
            // ignore
          }
        }
      }

      if (email) {
        if (!recipientsMap.has(email)) {
          recipientsMap.set(email, {
            email,
            teamName: r.team_name,
            slotNumber: r.slot_number,
          });
        }
      }

      // 3. Push guaranteed in-app notification row for every confirmed squad when Room ID is set
      if (hasRealRoomId) {
        const recipientKeys = buildRecipientKeys({
          userId: r.user_id,
          whatsapp: r.whatsapp,
          email: email || null,
        });
        const primaryKey = recipientKeys[0] || null;
        if (primaryKey) {
          const dedupeKey = `idp:${eventId}:${r.id}:${versionHash}`;
          const rowPayload = {
            audience: "user",
            recipient_key: primaryKey,
            recipient_id: r.user_id || null,
            category: "idp",
            kind: "idp_live",
            title: "🔑 Room ID & Password LIVE",
            body: `Room credentials for ${eventData.title} are out${
              r.slot_number ? ` · Slot #${r.slot_number}` : ""
            }. Tap to copy the Room ID.`,
            href: "/my-tournaments",
            event_id: eventId,
            registration_id: r.id,
            priority: "high",
            requires_action: false,
            meta: {
              room_id: effectiveRoomId,
              slot: r.slot_number,
              team: r.team_name,
              version: versionHash,
            },
            dedupe_key: dedupeKey,
          };

          if (await pushNotifSafely(rowPayload)) {
            inAppNotifiedCount++;
          }
        }
      }
    }

    // Also push an Admin confirmation notification so the Admin bell confirms the push immediately
    if (hasRealRoomId) {
      const adminDedupe = `idp_admin:${eventId}:${versionHash}`;
      const adminNotif = {
        audience: "admin",
        recipient_key: null,
        recipient_id: null,
        category: "idp",
        kind: "idp_pushed",
        title: `🔑 IDP Pushed · ${eventData.title}`,
        body:
          confirmedSquads.length > 0
            ? `Delivered in-app bell alerts to ${confirmedSquads.length} confirmed squad(s) (${recipientsMap.size} email(s) resolved).`
            : `IDP saved for ${eventData.title}. No confirmed squads registered yet.`,
        href: "/admin",
        event_id: eventId,
        registration_id: null,
        priority: "normal",
        requires_action: false,
        meta: {
          confirmedSquads: confirmedSquads.length,
          resolvedEmails: recipientsMap.size,
          version: versionHash,
        },
        dedupe_key: adminDedupe,
      };
      await pushNotifSafely(adminNotif);
    }

    const recipients = Array.from(recipientsMap.values());
    const bccEmails = recipients.map((r) => r.email);
    const bccList = bccEmails.join(",");

    let emailSentCount = 0;
    let emailProvider: "brevo" | "resend" | "smtp" | "client_gmail_intent" | "failed" =
      emailConfig.configured ? emailConfig.activeProvider || "client_gmail_intent" : "client_gmail_intent";
    let lastEmailError: string | undefined;

    if (emailConfig.configured && recipients.length > 0) {
      for (const r of recipients) {
        const payload: IdpNotificationPayload = {
          recipientEmail: r.email,
          teamName: r.teamName,
          lobbyTitle: eventData.title,
          lobbyMode: eventData.mode || "Squad",
          assignedSlot: r.slotNumber,
          whatsappGroupLink: groupLink,
          matches: resolvedMatches,
        };
        const res = await sendIdpEmail(payload);
        emailProvider = res.provider;
        if (res.provider !== "client_gmail_intent" && res.provider !== "failed") {
          emailSentCount++;
        } else if (res.error && !lastEmailError) {
          lastEmailError = res.error;
        }
      }
    }

    // Build a clean 1-click Gmail Web BCC compose link (works immediately even with zero server SMTP keys)
    const samplePayload: IdpNotificationPayload = {
      recipientEmail: `captains@${SITE_DOMAIN}`,
      teamName: "All Confirmed Squads",
      lobbyTitle: eventData.title,
      lobbyMode: eventData.mode || "Squad",
      whatsappGroupLink: groupLink,
      matches: resolvedMatches,
    };
    const sampleResult = await sendIdpEmail(samplePayload, { bccEmails });

    let summaryMsg = "";
    const notifDebugNote =
      inAppNotifiedCount === 0 && confirmedSquads.length > 0 && hasRealRoomId && lastNotifError
        ? ` (Bell insert note: ${lastNotifError})`
        : "";

    if (confirmedSquads.length === 0) {
      summaryMsg = `${ORG_NAME}: IDP saved. No confirmed squads yet to notify.`;
    } else if (!hasRealRoomId) {
      summaryMsg = `Prepared broadcast for ${confirmedSquads.length} confirmed squad(s). Enter Match 1 Room ID to push live IDP bell alerts.`;
    } else if (emailSentCount > 0) {
      summaryMsg = `Notified ${inAppNotifiedCount} squad(s) in-app & emailed ${emailSentCount}/${recipients.length} captain(s) via ${emailProvider.toUpperCase()}!${notifDebugNote}`;
    } else if (recipients.length > 0) {
      summaryMsg = `Notified ${inAppNotifiedCount} confirmed squad(s) in-app! Tap "Open Gmail Draft (BCC)" to email ${recipients.length} captain(s) (or add BREVO_API_KEY in Vercel for auto-email).${notifDebugNote}`;
    } else {
      summaryMsg = `Notified ${inAppNotifiedCount} confirmed squad(s) in-app (no Gmail addresses on confirmed squads).${notifDebugNote}`;
    }

    return NextResponse.json({
      success: true,
      message: summaryMsg,
      hasRealRoomId,
      totalCaptains: confirmedSquads.length,
      recipientEmailCount: recipients.length,
      inAppNotifiedCount,
      sentCount: emailSentCount,
      emailProvider,
      serverEmailConfigured: emailConfig.configured && emailSentCount > 0,
      lastEmailError: lastEmailError || null,
      lastNotifError: lastNotifError || null,
      bccList,
      gmailWebUrl: sampleResult.gmailWebUrl,
      mailtoUrl: sampleResult.mailtoUrl,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, message: (err as Error).message || "Failed to process IDP notification dispatch." },
      { status: 500 }
    );
  }
}
