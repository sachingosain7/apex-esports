import { NextRequest, NextResponse } from "next/server";
import {
  checkBanStatus,
  finalizeConfirmedCashfreeOrder,
  getAdminSupabase,
  mutateUserWallet,
  resolveWalletKey,
} from "@/lib/cashfreeServer";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const userId = body?.userId ? String(body.userId) : null;
    const whatsapp = body?.whatsapp ? String(body.whatsapp) : null;
    const email = body?.email ? String(body.email) : null;
    const teamName = body?.teamName ? String(body.teamName) : null;

    if (!orderId) {
      return NextResponse.json({ success: false, message: "Missing orderId" }, { status: 400 });
    }

    const ban = await checkBanStatus({ userId, whatsapp, email, teamName });
    if (ban.banned) {
      return NextResponse.json(
        { success: false, message: `Banned: ${ban.reason}` },
        { status: 403 }
      );
    }

    const walletKey = resolveWalletKey({ userId, whatsapp, email });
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
      .select("id, total_paise, status")
      .eq("id", orderId)
      .maybeSingle();

    if (ordErr || !orderRow) {
      return NextResponse.json({ success: false, message: "Order not found or expired." }, { status: 404 });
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

    await finalizeConfirmedCashfreeOrder({
      supabaseOrderId: orderId,
      cashfreeOrderId: ref,
      referenceId: ref,
      amountPaise,
    });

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
