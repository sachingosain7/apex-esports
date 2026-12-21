import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServiceRoleSupabase, getAdminSupabase } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { SITE_URL } from "@/lib/config";

/**
 * Referral + bonus API.
 *
 *   GET  /api/referral   → my shareable code, bonus balance, invite stats
 *   POST /api/referral   → claim a code (called after the invited player signs in)
 *
 * All table access is service-role: the bonus ledger stays tamper-proof. The
 * caller is identified from the Bearer token, so a player can only ever read
 * their own referral data and claim a code for themselves.
 */

function bearerToken(req: NextRequest): string {
  const header = req.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

type Caller = { sb: SupabaseClient | null; userId: string | null };

async function identifyCaller(req: NextRequest): Promise<Caller> {
  const sb = getServiceRoleSupabase() || getAdminSupabase();
  const token = bearerToken(req);
  if (!token) return { sb, userId: null };

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return { sb, userId: null };
  return { sb, userId: data.user.id };
}

export async function GET(req: NextRequest) {
  try {
    const { sb, userId } = await identifyCaller(req);
    if (!sb) return NextResponse.json({ success: false, message: "Not configured" }, { status: 500 });
    if (!userId) {
      return NextResponse.json({ success: false, message: "Sign in to use referrals." }, { status: 401 });
    }

    const { data: codeData } = await sb.rpc("get_or_create_referral_code", { p_user_id: userId });
    const code = typeof codeData === "string" ? codeData : null;

    const walletKey = `u:${userId}`;
    const { data: bonusRow } = await sb
      .from("user_bonus")
      .select("balance_paise, total_earned_paise, total_spent_paise")
      .eq("wallet_key", walletKey)
      .maybeSingle();

    const { data: signups } = await sb
      .from("referral_signups")
      .select("created_at, qualified_at")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    const invites = (signups || []).map((s) => ({
      joinedAt: s.created_at as string,
      qualified: Boolean(s.qualified_at),
    }));

    return NextResponse.json({
      success: true,
      code,
      shareUrl: code ? `${SITE_URL}/login?ref=${encodeURIComponent(code)}` : null,
      bonusPaise: bonusRow?.balance_paise ?? 0,
      earnedPaise: bonusRow?.total_earned_paise ?? 0,
      spentPaise: bonusRow?.total_spent_paise ?? 0,
      invites,
      qualifiedCount: invites.filter((i) => i.qualified).length,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Could not load referrals" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "referral-claim", limit: 20, windowMs: 60_000 });
    if (limited) return limited;

    const { sb, userId } = await identifyCaller(req);
    if (!sb) return NextResponse.json({ success: false, message: "Not configured" }, { status: 500 });
    if (!userId) {
      return NextResponse.json({ success: false, message: "Sign in first." }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const code = String(body?.code || "").trim();
    if (!code) {
      return NextResponse.json({ success: false, message: "Missing referral code." }, { status: 400 });
    }

    const { data, error } = await sb.rpc("claim_referral", {
      p_referred_user_id: userId,
      p_code: code,
    });
    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    }

    const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string } | null;
    return NextResponse.json({
      success: Boolean(row?.ok),
      reason: row?.reason || null,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Could not claim referral" },
      { status: 500 }
    );
  }
}
