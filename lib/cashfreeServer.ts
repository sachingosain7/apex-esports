import { createClient } from "@supabase/supabase-js";

export function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || (!serviceKey && !anonKey)) return null;
  return createClient(url, serviceKey || anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getCashfreeConfig() {
  const clientId = (process.env.CASHFREE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.CASHFREE_CLIENT_SECRET || "").trim();
  const envRaw = (process.env.CASHFREE_ENV || "sandbox").trim().toLowerCase();
  const isProd = envRaw === "production" || envRaw === "prod";
  const baseUrl = isProd
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    mode: isProd ? ("production" as const) : ("sandbox" as const),
    baseUrl,
  };
}

export async function finalizeConfirmedCashfreeOrder(params: {
  supabaseOrderId: string;
  cashfreeOrderId: string;
  referenceId: string;
  amountPaise: number;
}) {
  const sb = getAdminSupabase();
  if (!sb) throw new Error("Supabase URL or key not configured on server");

  const { supabaseOrderId, cashfreeOrderId, referenceId, amountPaise } = params;
  const utrValue = (referenceId || cashfreeOrderId).slice(0, 64);

  // 1. Upsert payment as approved (idempotent on utr or order_id)
  const { data: existingByOrder } = await sb
    .from("payments")
    .select("id")
    .eq("order_id", supabaseOrderId)
    .maybeSingle();

  if (existingByOrder?.id) {
    await sb
      .from("payments")
      .update({
        utr: utrValue,
        amount_paise: amountPaise,
        status: "approved",
      })
      .eq("id", existingByOrder.id);
  } else {
    await sb.from("payments").upsert(
      {
        order_id: supabaseOrderId,
        utr: utrValue,
        amount_paise: amountPaise,
        status: "approved",
      },
      { onConflict: "utr" }
    );
  }

  // 2. Mark order paid & registration confirmed
  await sb.from("orders").update({ status: "paid" }).eq("id", supabaseOrderId);
  await sb
    .from("registrations")
    .update({ status: "confirmed" })
    .eq("order_id", supabaseOrderId);

  // 3. Recompute filled_slots for affected events
  const { data: regRows } = await sb
    .from("registrations")
    .select("event_id")
    .eq("order_id", supabaseOrderId);

  const eventIds = Array.from(new Set((regRows || []).map((r) => r.event_id).filter(Boolean)));
  for (const evId of eventIds) {
    const { count } = await sb
      .from("registrations")
      .select("*", { count: "exact", head: true })
      .eq("event_id", evId)
      .neq("status", "cancelled")
      .neq("status", "rejected");
    if (typeof count === "number") {
      await sb.from("events").update({ filled_slots: count }).eq("id", evId);
    }
  }
}
