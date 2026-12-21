import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getVerifiedUser } from "@/lib/serverAuth";
import {
  generateSocialContent,
  generateSocialReply,
  type SocialChannelSurface,
  type SocialContentKind,
} from "@/lib/socialAgent";

async function requireAdmin(req: NextRequest) {
  const caller = await getVerifiedUser(req);
  const svc = getServiceRoleSupabase();
  if (!caller || !svc) {
    return { ok: false as const, status: 401, message: "Admin sign-in required." };
  }
  const { data: roles } = await svc
    .from("admin_roles")
    .select("role")
    .eq("user_id", caller.userId)
    .limit(1);
  if (!roles || roles.length === 0) {
    return { ok: false as const, status: 403, message: "Forbidden: Admin role required." };
  }
  return { ok: true as const };
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) {
      return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
    }

    const limited = await enforceRateLimit(req, { name: "social-generate", limit: 25, windowMs: 60_000 });
    if (limited) return limited;

    const body = await req.json();
    const mode = String(body?.mode || "content");
    const clientApiKey = req.headers.get("x-gemini-api-key");

    if (mode === "simulate_reply") {
      const surface = String(body?.surface || "instagram_comment") as SocialChannelSurface;
      const incomingText = String(body?.incomingText || "").trim();
      if (!incomingText) {
        return NextResponse.json(
          { success: false, message: "Enter a sample comment or DM to simulate." },
          { status: 400 }
        );
      }

      const reply = await generateSocialReply({
        surface,
        incomingText,
        authorName: body?.authorName ? String(body.authorName) : "UnderdogPlayer",
        postContext: body?.postContext ? String(body.postContext) : undefined,
        clientApiKey,
      });

      return NextResponse.json({ success: true, reply });
    }

    const kind = String(body?.kind || "instagram_reel") as SocialContentKind;
    const angle = String(body?.angle || "Why Uprising Esports is better than laggy Discord scrims").trim();

    const pack = await generateSocialContent({
      kind,
      angle,
      competitorFocus: body?.competitorFocus ? String(body.competitorFocus) : undefined,
      language: body?.language || "hinglish",
      customNotes: body?.customNotes ? String(body.customNotes) : undefined,
      clientApiKey,
    });

    return NextResponse.json({ success: true, pack });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Social AI generation failed" },
      { status: 500 }
    );
  }
}
