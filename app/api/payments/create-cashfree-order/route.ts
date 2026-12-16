import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SITE_URL } from "@/lib/config";
import { getCashfreeConfig } from "@/lib/cashfreeServer";

export async function POST(req: NextRequest) {
  try {
    const cfg = getCashfreeConfig();
    if (!cfg.configured) {
      return NextResponse.json(
        {
          success: false,
          configured: false,
          message: "Cashfree API keys are not configured yet on Vercel. Use QR payment below.",
        },
        { status: 503 }
      );
    }

    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const customerName = String(body?.teamName || "Uprising Captain").trim().slice(0, 60);
    const customerPhoneRaw = String(body?.whatsapp || "").replace(/\D/g, "").slice(-10);
    const customerEmail = String(body?.email || "captain@uprisingesport.in").trim();

    if (!orderId) {
      return NextResponse.json({ success: false, message: "Missing orderId" }, { status: 400 });
    }

    // Derive authoritative entry amount strictly from Supabase orders table (never trust client amount)
    const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const sbKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
    const sb = createClient(sbUrl, sbKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: orderRow, error: orderErr } = await sb
      .from("orders")
      .select("id, total_paise, whatsapp, status")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !orderRow) {
      return NextResponse.json(
        { success: false, message: "Order hold not found or expired." },
        { status: 404 }
      );
    }

    const amountRupees = Math.max(1, Math.round((orderRow.total_paise || 3000) / 100));
    const phone =
      customerPhoneRaw.length === 10
        ? customerPhoneRaw
        : String(orderRow.whatsapp || "9999999999").replace(/\D/g, "").slice(-10) || "9999999999";

    const cfOrderId = `upr_${orderRow.id}`;
    const cfPayload = {
      order_id: cfOrderId,
      order_amount: amountRupees,
      order_currency: "INR",
      customer_details: {
        customer_id: `cust_${phone}`,
        customer_name: customerName || "Uprising Squad",
        customer_email: customerEmail || "captain@uprisingesport.in",
        customer_phone: phone,
      },
      order_meta: {
        return_url: `${SITE_URL}/register?cf_order_id={order_id}&order_id=${encodeURIComponent(orderRow.id)}`,
        notify_url: `${SITE_URL}/api/payments/cashfree-webhook`,
      },
      order_tags: {
        supabase_order_id: orderRow.id,
      },
    };

    const cfRes = await fetch(`${cfg.baseUrl}/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-version": "2023-08-01",
        "x-client-id": cfg.clientId,
        "x-client-secret": cfg.clientSecret,
      },
      body: JSON.stringify(cfPayload),
    });

    const cfJson = await cfRes.json();
    if (!cfRes.ok || !cfJson?.payment_session_id) {
      return NextResponse.json(
        {
          success: false,
          configured: true,
          message: cfJson?.message || "Could not initialize Cashfree order",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      configured: true,
      mode: cfg.mode,
      cfOrderId: cfJson.order_id,
      paymentSessionId: cfJson.payment_session_id,
      amountRupees,
    });
  } catch (err) {
    console.error("Create Cashfree order error:", err);
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Failed to create order" },
      { status: 500 }
    );
  }
}
