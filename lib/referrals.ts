import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Referral earning hook.
 *
 * When a player's booking is confirmed we credit their referrer ₹5 bonus — but
 * only ONCE, on that player's first confirmed booking. The whole rule lives in
 * the SQL function `award_referral_bonus()` (idempotent, atomic), so this helper
 * is a thin, non-blocking caller. It is safe to call from any payment-confirm
 * path: duplicate calls are no-ops.
 *
 * Never throws — referral credit must never break a payment confirmation.
 */
export async function awardReferralBonusForUsers(
  sb: SupabaseClient | null,
  userIds: (string | null | undefined)[]
): Promise<number> {
  if (!sb) return 0;
  const unique = Array.from(new Set(userIds.filter((id): id is string => Boolean(id && id.length > 4))));
  let awarded = 0;

  for (const userId of unique) {
    try {
      const { data, error } = await sb.rpc("award_referral_bonus", { p_referred_user_id: userId });
      if (error) continue; // RPC not installed yet (SQL not run) — no-op
      const row = (Array.isArray(data) ? data[0] : data) as { awarded?: boolean } | null;
      if (row?.awarded) awarded += 1;
    } catch {
      // Best-effort only.
    }
  }

  return awarded;
}
