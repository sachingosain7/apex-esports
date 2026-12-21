import { NextRequest, NextResponse } from "next/server";
import {
  checkBanStatus,
  finalizeConfirmedCashfreeOrder,
  getAdminSupabase,
  mutateUserWallet,
  resolveWalletKey,
} from "@/lib/cashfreeServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getVerifiedUser } from "@/lib/serverAuth";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "wallet-pay-order", limit: 15, windowMs: 60_000 });
    if (limited) return limited;

    // The wallet being charged is ALWAYS the verified signed-in user's wallet.
    const caller = await getVerifiedUser(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, message: "Please sign in again to pay with your wallet." },
        { status: 401 }
      );
    }

    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const teamName = body?.teamName ? String(body.teamName).trim().slice(0, 60) : null;

    if (!orderId) {
      return NextResponse.json({ success: false, message: "Missing orderId" }, { status: 400 });
    }

    const userId = caller.userId;
    const email = caller.email;
    const whatsapp = caller.whatsapp;

    const ban = await checkBanStatus({ userId, whatsapp, email, teamName });
    if (ban.banned) {
      return NextResponse.json(
        { success: false, message: `Banned: ${ban.reason}` },
        { status: 403 }
      );
    }

    const walletKey = resolveWalletKey({ userId });
    if (!walletKey) {
      return NextResponse.json(
        { success: false, message: "Could not resolve your wallet account." },
        { status: 400 }
      );
    }

    const sb = getAdminSupabase();
    if (!sb) {
      return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
    }

    const { data: orderRow, error: ordErr } = await sb
      .from("orders")
      .select("id, total_paise, status, expires_at")
      .eq("id", orderId)
      .maybeSingle();

    if (ordErr || !orderRow) {
      return NextResponse.json({ success: false, message: "Order not found or expired." }, { status: 404 });
    }

    // Only a live, unpaid order can be paid. Prevents paying already-paid / cancelled / expired holds.
    const status = String(orderRow.status || "").toLowerCase();
    if (status === "paid") {
      return NextResponse.json(
        { success: false, message: "This order is already paid." },
        { status: 409 }
      );
    }
    if (status === "cancelled" || status === "expired" || status === "rejected") {
      return NextResponse.json(
        { success: false, message: "This slot hold has expired. Please start a new booking." },
        { status: 409 }
      );
    }
    if (orderRow.expires_at && new Date(orderRow.expires_at).getTime() < Date.now() - 60_000) {
      return NextResponse.json(
        { success: false, message: "This slot hold has expired. Please start a new booking." },
        { status: 409 }
      );
    }

    const amountPaise = Math.max(0, orderRow.total_paise || 0);
    const ref = `WALLET-${orderId.slice(0, 8).toUpperCase()}`;

    if (amountPaise > 0) {
      await mutateUserWallet({
        walletKey,
        userId,
        email,
        whatsapp,
        deltaPaise: -amountPaise,
        kind: "lobby_booking",
        reference: orderId,
        note: `Lobby slot paid via App Wallet (${teamName || "Squad"})`,
      });
    }

    try {
      await finalizeConfirmedCashfreeOrder({
        supabaseOrderId: orderId,
        cashfreeOrderId: ref,
        referenceId: ref,
        amountPaise,
      });
    } catch (finErr) {
      if (amountPaise > 0) {
        try {
          await mutateUserWallet({
            walletKey,
            userId,
            email,
            whatsapp,
            deltaPaise: amountPaise,
            kind: "refund_credit",
            reference: `ROLLBACK_${orderId}_${Date.now()}`,
            note: "Rollback failed wallet order finalization",
          });
        } catch {
          // Best-effort rollback
        }
      }
      throw finErr;
    }

    return NextResponse.json({
      success: true,
      paid: true,
      utr: ref,
      message: "Paid via App Wallet & slot confirmed!",
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Wallet payment failed" },
      { status: 400 }
    );
  }
}
