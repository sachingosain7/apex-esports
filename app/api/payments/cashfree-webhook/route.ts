import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { finalizeConfirmedCashfreeOrder, getCashfreeConfig } from "@/lib/cashfreeServer";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "uprising-esports-cashfree-webhook",
    configured: getCashfreeConfig().configured,
  });
}

export async function HEAD() {
  return new NextResponse(null, { status: 200 });
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-webhook-signature") || "";
    const timestamp = req.headers.get("x-webhook-timestamp") || "";

    // Cashfree Dashboard "Test" button sends a lightweight test ping
    if (!rawBody || rawBody.trim() === "" || rawBody.trim() === "{}") {
      return NextResponse.json({ ok: true, message: "Webhook endpoint reachable" });
    }

    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ ok: true, message: "Ping acknowledged" });
    }

    const eventType = String(parsed?.type || "");
    if (!eventType || eventType.toUpperCase().includes("TEST")) {
      return NextResponse.json({ ok: true, message: "Cashfree test webhook acknowledged" });
    }

    // Real webhook event: require configured secret & strict HMAC-SHA256 verification
    const { configured, clientSecret } = getCashfreeConfig();
    if (!configured) {
      return NextResponse.json(
        { ok: false, message: "Cashfree credentials not configured" },
        { status: 503 }
      );
    }
    if (!signature || !timestamp) {
      return NextResponse.json(
        { ok: false, message: "Missing Cashfree signature headers" },
        { status: 400 }
      );
    }

    const expectedSig = crypto
      .createHmac("sha256", clientSecret)
      .update(timestamp + rawBody)
      .digest("base64");

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return NextResponse.json({ ok: false, message: "Invalid webhook signature" }, { status: 401 });
    }

    if (eventType === "PAYMENT_SUCCESS_WEBHOOK" || eventType === "ORDER_PAID_WEBHOOK") {
      const cfOrder = parsed?.data?.order || {};
      const cfPayment = parsed?.data?.payment || {};
      const paymentStatus = String(cfPayment?.payment_status || "SUCCESS").toUpperCase();

      if (paymentStatus === "SUCCESS") {
        const cfOrderId = String(cfOrder?.order_id || "");
        const tagOrderId = String(cfOrder?.order_tags?.supabase_order_id || "");
        const supabaseOrderId =
          tagOrderId ||
          (cfOrderId.startsWith("upr_") ? cfOrderId.slice(4) : cfOrderId);

        const amountRupees = Number(cfOrder?.order_amount || cfPayment?.payment_amount || 0);
        const amountPaise = Math.round(amountRupees * 100);
        const referenceId = String(
          cfPayment?.bank_reference || cfPayment?.cf_payment_id || cfOrderId
        );

        if (supabaseOrderId) {
          await finalizeConfirmedCashfreeOrder({
            supabaseOrderId,
            cashfreeOrderId: cfOrderId,
            referenceId,
            amountPaise,
          });
        }
      }
    }

    return NextResponse.json({ ok: true, received: eventType });
  } catch (err) {
    console.error("Cashfree webhook error:", err);
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Webhook processing error" },
      { status: 500 }
    );
  }
}
