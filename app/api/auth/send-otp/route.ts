import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { getEmailConfigStatus, sendTransactionalEmail } from "@/lib/emailService";
import { ORG_NAME, SITE_URL } from "@/lib/config";
import { enforceRateLimit } from "@/lib/rateLimit";

/**
 * Custom OTP / Recovery Code Dispatcher
 *
 * Uses Supabase Admin generateLink() + Brevo/Resend when configured in Vercel so
 * players ALWAYS receive a clear numeric OTP code AND a direct action link—bypassing
 * Supabase's strict 2-emails/hour built-in mailer limit.
 *
 * When no server mailer key (BREVO_API_KEY / RESEND_API_KEY) is set yet, returns
 * { fallbackClient: true } so /login cleanly falls back to supabase.auth.signInWithOtp / resetPasswordForEmail.
 */
export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "auth-send-otp", limit: 6, windowMs: 60_000 });
    if (limited) return limited;

    const body = (await req.json()) as {
      email?: string;
      purpose?: "login" | "recovery";
      next?: string;
    };

    const email = (body.email || "").trim().toLowerCase();
    const purpose = body.purpose === "recovery" ? "recovery" : "login";

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { success: false, message: "Enter a valid email address." },
        { status: 400 }
      );
    }

    const emailConfig = getEmailConfigStatus();
    const svc = getServiceRoleSupabase();

    if (!emailConfig.configured || !svc) {
      return NextResponse.json({
        success: false,
        fallbackClient: true,
        reason: !emailConfig.configured ? "email_provider_not_configured" : "service_role_missing",
      });
    }

    const safeNext = body.next && body.next.startsWith("/") && !body.next.startsWith("//") ? body.next : "/";
    const redirectTo =
      purpose === "recovery"
        ? `${SITE_URL}/login?type=recovery`
        : `${SITE_URL}/login?next=${encodeURIComponent(safeNext)}`;

    const { data, error } = await svc.auth.admin.generateLink({
      type: purpose === "recovery" ? "recovery" : "magiclink",
      email,
      options: { redirectTo },
    });

    if (error || !data?.properties?.email_otp) {
      return NextResponse.json({
        success: false,
        fallbackClient: true,
        reason: error?.message || "Could not generate OTP code.",
      });
    }

    const otpCode = data.properties.email_otp;
    const actionLink = data.properties.action_link || redirectTo;
    const isRecovery = purpose === "recovery";
    const subject = isRecovery
      ? `🔑 Reset Password OTP (${otpCode}) — ${ORG_NAME}`
      : `⚡ Login Verification Code (${otpCode}) — ${ORG_NAME}`;

    const html = `
<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0A1128; color:#F8FAFC; margin:0; padding:24px;">
  <div style="max-width:480px; margin:0 auto; background:#0F1D38; border:1px solid #1E293B; border-radius:20px; padding:28px;">
    <div style="text-align:center; margin-bottom:20px;">
      <div style="color:#FFB800; font-weight:900; font-size:18px; letter-spacing:1px;">◆ ${ORG_NAME.toUpperCase()}</div>
      <div style="color:#94A3B8; font-size:12px; margin-top:4px;">${isRecovery ? "Password Reset Request" : "Instant Sign-In Verification"}</div>
    </div>

    <div style="background:#070D1F; border:1px solid #334155; border-radius:16px; padding:20px; text-align:center; margin-bottom:20px;">
      <div style="font-size:11px; color:#94A3B8; text-transform:uppercase; font-weight:700; letter-spacing:1px;">Your 6-Digit OTP Code</div>
      <div style="font-family:monospace; font-size:32px; font-weight:900; color:#FFB800; letter-spacing:6px; margin-top:8px;">${otpCode}</div>
      <div style="font-size:11px; color:#64748B; margin-top:8px;">Enter this code directly inside the ${ORG_NAME} App or Website</div>
    </div>

    <div style="text-align:center; margin-bottom:16px;">
      <a href="${actionLink}" style="display:inline-block; background:#FFB800; color:#0A1128; font-weight:900; font-size:13px; text-decoration:none; padding:12px 24px; border-radius:12px;">
        ${isRecovery ? "🔑 Open Reset Page →" : "⚡ 1-Click Sign In →"}
      </a>
    </div>

    <p style="font-size:11px; color:#64748B; text-align:center; margin:0;">
      If you opened this link in Chrome on Android, tap "Open Inside Uprising Android App" on the page.
    </p>
  </div>
</body>
</html>`.trim();

    const text = `${ORG_NAME} — ${isRecovery ? "Password Reset OTP" : "Login OTP Code"}\n\nYour 6-Digit OTP Code: ${otpCode}\n\nEnter this code inside the Uprising App or Website.\nOr tap this link: ${actionLink}`;

    const sent = await sendTransactionalEmail({
      to: email,
      subject,
      html,
      text,
    });

    if (!sent.sent) {
      return NextResponse.json({
        success: false,
        fallbackClient: true,
        reason: sent.error || "Email provider failed",
      });
    }

    return NextResponse.json({
      success: true,
      sentViaServer: true,
      provider: sent.provider,
      message: isRecovery
        ? `6-digit password reset OTP sent to ${email}!`
        : `6-digit login OTP sent to ${email}!`,
    });
  } catch (err: unknown) {
    return NextResponse.json({
      success: false,
      fallbackClient: true,
      reason: (err as Error).message || "OTP dispatch error",
    });
  }
}
