import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Records a privileged admin action into public.admin_audit_log.
 *
 * Deliberately best-effort: auditing must NEVER block or fail the operation it
 * describes. If the table has not been created yet (run
 * supabase_admin_audit_log.sql) or the write fails for any reason, the error is
 * swallowed and the admin flow continues unaffected.
 */
export async function recordAdminAction(params: {
  sb: SupabaseClient | null;
  adminEmail: string;
  action: string;
  target?: string | null;
  detail?: Record<string, unknown> | null;
  req?: Request | null;
}): Promise<void> {
  const { sb, adminEmail, action, target, detail, req } = params;
  if (!sb || !action) return;

  try {
    const ip =
      req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req?.headers.get("x-real-ip") ||
      null;

    await sb.from("admin_audit_log").insert({
      admin_email: adminEmail || "admin",
      action,
      target: target || null,
      detail: detail || null,
      ip,
    });
  } catch {
    // best-effort only
  }
}
