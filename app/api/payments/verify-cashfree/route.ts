import { NextRequest, NextResponse } from "next/server";
import {
  finalizeConfirmedCashfreeOrder,
  getCashfreeConfig,
  mutateUserWallet,
} from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "cf-verify", limit: 30, windowMs: 60_000 });
    if (limited) return limited;

    const cfg = getCashfreeConfig();
    if (!cfg.configured) {
      return NextResponse.json(
        { success: false, message: "Cashfree is not configured" },
        { status: 503 }
      );
    }

    const body = await req.json();
    const cfOrderId = String(body?.cfOrderId || "").trim();
    if (!cfOrderId) {
      return NextResponse.json({ success: false, message: "Missing cfOrderId" }, { status: 400 });
    }

    // 1. Fetch authoritative order details & tags from Cashfree server-to-server
    const [orderRes, payRes] = await Promise.all([
      fetch(`${cfg.baseUrl}/orders/${encodeURIComponent(cfOrderId)}`, {
        method: "GET",
        headers: {
          "x-api-version": "2023-08-01",
          "x-client-id": cfg.clientId,
          "x-client-secret": cfg.clientSecret,
        },
      }),
      fetch(`${cfg.baseUrl}/orders/${encodeURIComponent(cfOrderId)}/payments`, {
        method: "GET",
        headers: {
          "x-api-version": "2023-08-01",
          "x-client-id": cfg.clientId,
          "x-client-secret": cfg.clientSecret,
        },
      }),
    ]);

    const orderJson = await orderRes.json().catch(() => ({}));
    const payments = await payRes.json().catch(() => []);

    if (!payRes.ok || !Array.isArray(payments)) {
      return NextResponse.json(
        { success: false, paid: false, message: "Could not verify payment with Cashfree" },
        { status: 400 }
      );
    }

    const paidTx = payments.find(
      (p: { payment_status?: string; payment_amount?: number; bank_reference?: string; cf_payment_id?: string | number }) =>
        String(p?.payment_status || "").toUpperCase() === "SUCCESS"
    );

    if (!paidTx) {
      return NextResponse.json({
        success: true,
        paid: false,
        message: "Payment is still pending or incomplete.",
      });
    }

    const amountPaise = Math.round(Number(paidTx.payment_amount || orderJson?.order_amount || 0) * 100);
    const referenceId = String(paidTx.bank_reference || paidTx.cf_payment_id || cfOrderId);
    const tags = (orderJson?.order_tags || {}) as Record<string, string>;
    const isWalletRecharge = cfOrderId.startsWith("wal_") || tags.kind === "wallet_recharge";

    if (isWalletRecharge) {
      // Trust only the server-signed order tag fetched directly from Cashfree (never client body).
      const walletKey = String(tags.wallet_key || "");
      if (!walletKey) {
        return NextResponse.json(
          { success: false, paid: true, message: "Missing walletKey for recharge credit" },
          { status: 400 }
        );
      }

      const res = await mutateUserWallet({
        walletKey,
        userId: tags.user_id || null,
        email: tags.email || null,
        whatsapp: tags.whatsapp || null,
        deltaPaise: amountPaise,
        kind: "recharge",
        reference: cfOrderId,
        note: `Wallet recharge via Cashfree (${referenceId})`,
      });

      return NextResponse.json({
        success: true,
        paid: true,
        kind: "wallet_recharge",
        utr: referenceId,
        balancePaise: res.balancePaise,
        message: "Wallet recharged & credited automatically!",
      });
    }

    const expectedOrderId = String(
      tags.supabase_order_id ||
        (cfOrderId.startsWith("upr_") && cfOrderId.length === 40 ? cfOrderId.slice(4) : "")
    ).trim();

    if (!expectedOrderId) {
      return NextResponse.json(
        { success: false, paid: true, message: "Missing Supabase order reference on Cashfree order." },
        { status: 400 }
      );
    }

    if (body?.orderId && String(body.orderId).trim() !== expectedOrderId) {
      return NextResponse.json(
        { success: false, message: "Order ID mismatch with Cashfree payment." },
        { status: 400 }
      );
    }

    await finalizeConfirmedCashfreeOrder({
      supabaseOrderId: expectedOrderId,
      cashfreeOrderId: cfOrderId,
      referenceId,
      amountPaise,
    });

    return NextResponse.json({
      success: true,
      paid: true,
      kind: "lobby_booking",
      utr: referenceId,
      message: "Payment verified server-to-server & slot confirmed!",
    });
  } catch (err) {
    console.error("Verify Cashfree error:", err);
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Verification error" },
      { status: 500 }
    );
  }
}
