import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServiceRoleSupabase, resolveWalletKey } from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/account/delete
//
// Self-service account deletion (required by Google Play for apps with accounts).
// The caller proves ownership with their Supabase access token; we then wipe the
// personal / account-scoped rows and finally the auth user itself.
//
// Financial + audit records (orders, registrations, payments) are intentionally
// RETAINED — they are required for accounting, dispute handling and anti-fraud,
// and are disclosed as such in the privacy policy. Deleting the auth user simply
// unlinks them from a live account.
// ─────────────────────────────────────────────────────────────────────────────

async function deleteQuietly(
  label: string,
  fn: () => PromiseLike<{ error: { message: string } | null }>
) {
  try {
    const { error } = await fn();
    if (error) return `${label}: ${error.message}`;
    return null;
  } catch (e) {
    return `${label}: ${e instanceof Error ? e.message : "unknown error"}`;
  }
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit(req, { name: "account-delete", limit: 5, windowMs: 60_000 });
  if (limited) return limited;

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json(
      { success: false, message: "Unauthorized: please sign in again." },
      { status: 401 }
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) {
    return NextResponse.json(
      { success: false, message: "Auth service not configured." },
      { status: 500 }
    );
  }

  const authClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userRes, error: userErr } = await authClient.auth.getUser(token);
  if (userErr || !userRes.user) {
    return NextResponse.json(
      { success: false, message: "Invalid or expired session. Please sign in again." },
      { status: 401 }
    );
  }

  const svc = getServiceRoleSupabase();
  if (!svc) {
    return NextResponse.json(
      { success: false, message: "Account deletion is temporarily unavailable. Please contact support." },
      { status: 503 }
    );
  }

  const userId = userRes.user.id;
  const email = (userRes.user.email || "").trim().toLowerCase();
  const meta = (userRes.user.user_metadata || {}) as Record<string, unknown>;
  const whatsapp = String(meta.whatsapp || "").replace(/\D/g, "").slice(-10);

  // Collect every wallet key this account could own (current + legacy key shapes).
  const walletKeys = new Set<string>();
  const primaryKey = resolveWalletKey({ userId, whatsapp, email });
  if (primaryKey) walletKeys.add(primaryKey);
  walletKeys.add(`u:${userId}`);
  if (whatsapp) walletKeys.add(`w:${whatsapp}`);
  if (email) walletKeys.add(`e:${email}`);
  const keyList = Array.from(walletKeys);

  const failures: string[] = [];

  // 1. Wallet ledger + requests + wallet row (delete by wallet_key OR user_id).
  const walletTables = ["wallet_transactions", "withdrawal_requests", "wallet_recharge_requests"];
  for (const table of walletTables) {
    const r = await deleteQuietly(table, () => svc.from(table).delete().in("wallet_key", keyList));
    if (r) failures.push(r);
    const r2 = await deleteQuietly(`${table} (by user)`, () => svc.from(table).delete().eq("user_id", userId));
    if (r2) failures.push(r2);
  }

  const rWalletKey = await deleteQuietly("user_wallets", () =>
    svc.from("user_wallets").delete().in("wallet_key", keyList)
  );
  if (rWalletKey) failures.push(rWalletKey);
  const rWalletUser = await deleteQuietly("user_wallets (by user)", () =>
    svc.from("user_wallets").delete().eq("user_id", userId)
  );
  if (rWalletUser) failures.push(rWalletUser);

  // 2. Admin roles for this account.
  const rRoles = await deleteQuietly("admin_roles", () =>
    svc.from("admin_roles").delete().eq("user_id", userId)
  );
  if (rRoles) failures.push(rRoles);

  // 3. Bans keyed by phone / email / user id.
  const banIdentifiers = [whatsapp, email, userId].filter(Boolean);
  if (banIdentifiers.length > 0) {
    const rBans = await deleteQuietly("banned_users", () =>
      svc.from("banned_users").delete().in("identifier", banIdentifiers)
    );
    if (rBans) failures.push(rBans);
  }

  // 4. Finally delete the auth user (blocks sign-in and frees the email).
  try {
    const { error: delErr } = await svc.auth.admin.deleteUser(userId);
    if (delErr) {
      return NextResponse.json(
        {
          success: false,
          message: `Could not delete account: ${delErr.message}. Please contact support.`,
        },
        { status: 500 }
      );
    }
  } catch (e) {
    return NextResponse.json(
      {
        success: false,
        message: `Could not delete account: ${e instanceof Error ? e.message : "unknown error"}. Please contact support.`,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    message:
      "Your account and wallet data have been deleted. Retained payment records are unlinked and used only for accounting and fraud prevention.",
    warnings: failures.length > 0 ? failures : undefined,
  });
}
