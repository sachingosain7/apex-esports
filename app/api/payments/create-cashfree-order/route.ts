import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SITE_URL } from "@/lib/config";
import {
  checkBanStatus,
  getCashfreeConfig,
  resolveWalletKey,
} from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getVerifiedUser } from "@/lib/serverAuth";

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

    const limited = await enforceRateLimit(req, { name: "cf-create-order", limit: 20, windowMs: 60_000 });
    if (limited) return limited;

    const body = await req.json();
    const kind = body?.kind === "wallet_recharge" ? "wallet_recharge" : "lobby_booking";

    // Wallet recharges credit a wallet, so the wallet owner must be the verified signed-in user.
    const caller = await getVerifiedUser(req);
    if (kind === "wallet_recharge" && !caller) {
      return NextResponse.json(
        { success: false, message: "Please sign in to recharge your wallet." },
        { status: 401 }
      );
    }

    const userId = kind === "wallet_recharge" ? caller!.userId : body?.userId ? String(body.userId) : null;
    const customerName = String(body?.teamName || body?.displayName || "Uprising Captain")
      .trim()
      .slice(0, 60);
    const customerPhoneRaw = String(body?.whatsapp || caller?.whatsapp || "").replace(/\D/g, "").slice(-10);
    const customerEmail = String(
      (kind === "wallet_recharge" ? caller!.email : null) || body?.email || "captain@uprisingesport.in"
    )
      .trim()
      .toLowerCase();

    const ban = await checkBanStatus({
      userId,
      whatsapp: customerPhoneRaw,
      email: customerEmail,
      teamName: customerName,
    });
    if (ban.banned) {
      return NextResponse.json(
        { success: false, message: `Banned from platform: ${ban.reason}` },
        { status: 403 }
      );
    }

    // ── Flow A: Wallet Recharge via Cashfree ──
    if (kind === "wallet_recharge") {
      const amountRupees = Math.round(Number(body?.amountRupees || 0));
      if (!Number.isFinite(amountRupees) || amountRupees < 10 || amountRupees > 50000) {
        return NextResponse.json(
          { success: false, message: "Recharge amount must be between ₹10 and ₹50,000." },
          { status: 400 }
        );
      }

      const walletKey = resolveWalletKey({ userId });
      if (!walletKey) {
        return NextResponse.json(
          { success: false, message: "Sign in or save your WhatsApp number in Profile first." },
          { status: 400 }
        );
      }

      const phone = customerPhoneRaw.length === 10 ? customerPhoneRaw : "9999999999";
      const cfOrderId = `wal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const cfPayload = {
        order_id: cfOrderId,
        order_amount: amountRupees,
        order_currency: "INR",
        customer_details: {
          customer_id: `cust_${phone}`,
          customer_name: customerName || "Uprising Captain",
          customer_email: customerEmail || "captain@uprisingesport.in",
          customer_phone: phone,
        },
        order_meta: {
          return_url: `${SITE_URL}/profile?cf_order_id={order_id}&cf_kind=wallet_recharge`,
          notify_url: `${SITE_URL}/api/payments/cashfree-webhook`,
        },
        order_tags: {
          kind: "wallet_recharge",
          wallet_key: walletKey,
          user_id: userId || "",
          email: customerEmail || "",
          whatsapp: phone,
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
            message: cfJson?.message || "Could not create wallet recharge order",
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        success: true,
        configured: true,
        kind: "wallet_recharge",
        mode: cfg.mode,
        cfOrderId: cfJson.order_id,
        paymentSessionId: cfJson.payment_session_id,
        amountRupees,
      });
    }

    // ── Flow B: Lobby Booking Order ──
    const orderId = String(body?.orderId || "").trim();
    if (!orderId) {
      return NextResponse.json({ success: false, message: "Missing orderId" }, { status: 400 });
    }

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

    const orderStatus = String(orderRow.status || "").toLowerCase();
    if (["paid", "cancelled", "expired", "rejected"].includes(orderStatus)) {
      return NextResponse.json(
        { success: false, message: "This order is no longer payable." },
        { status: 409 }
      );
    }

    const amountRupees = Math.max(1, Number(((orderRow.total_paise || 3000) / 100).toFixed(2)));
    const phone =
      customerPhoneRaw.length === 10
        ? customerPhoneRaw
        : String(orderRow.whatsapp || "9999999999").replace(/\D/g, "").slice(-10) || "9999999999";

    const cfOrderId = `upr_${orderRow.id.slice(0, 24)}_${Date.now().toString(36)}`;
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
        kind: "lobby_booking",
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
      kind: "lobby_booking",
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
