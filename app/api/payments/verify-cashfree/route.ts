import { NextRequest, NextResponse } from "next/server";
import { finalizeConfirmedCashfreeOrder, getCashfreeConfig } from "@/lib/cashfreeServer";

export async function POST(req: NextRequest) {
  try {
    const cfg = getCashfreeConfig();
    if (!cfg.configured) {
      return NextResponse.json(
        { success: false, message: "Cashfree is not configured" },
        { status: 503 }
      );
    }

    const body = await req.json();
    const cfOrderId = String(body?.cfOrderId || "").trim();
    const supabaseOrderId = String(
      body?.orderId || (cfOrderId.startsWith("upr_") ? cfOrderId.slice(4) : cfOrderId)
    ).trim();

    if (!cfOrderId || !supabaseOrderId) {
      return NextResponse.json({ success: false, message: "Missing order IDs" }, { status: 400 });
    }

    // Verify order status directly with Cashfree REST API server-to-server
    const res = await fetch(`${cfg.baseUrl}/orders/${encodeURIComponent(cfOrderId)}/payments`, {
      method: "GET",
      headers: {
        "x-api-version": "2023-08-01",
        "x-client-id": cfg.clientId,
        "x-client-secret": cfg.clientSecret,
      },
    });

    const payments = await res.json();
    if (!res.ok || !Array.isArray(payments)) {
      return NextResponse.json(
        { success: false, paid: false, message: "Could not verify payment with Cashfree" },
        { status: 400 }
      );
    }

    const paidTx = payments.find(
      (p: any) => String(p?.payment_status || "").toUpperCase() === "SUCCESS"
    );

    if (!paidTx) {
      return NextResponse.json({
        success: true,
        paid: false,
        message: "Payment is still pending or incomplete.",
      });
    }

    const amountPaise = Math.round(Number(paidTx.payment_amount || 0) * 100);
    const referenceId = String(paidTx.bank_reference || paidTx.cf_payment_id || cfOrderId);

    await finalizeConfirmedCashfreeOrder({
      supabaseOrderId,
      cashfreeOrderId: cfOrderId,
      referenceId,
      amountPaise,
    });

    return NextResponse.json({
      success: true,
      paid: true,
      utr: referenceId,
      message: "Payment verified & slot confirmed!",
    });
  } catch (err) {
    console.error("Verify Cashfree error:", err);
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Verification error" },
      { status: 500 }
    );
  }
}
