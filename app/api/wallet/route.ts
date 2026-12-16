import { NextRequest, NextResponse } from "next/server";
import {
  checkBanStatus,
  getAdminSupabase,
  getWalletSnapshot,
  mutateUserWallet,
  resolveWalletKey,
} from "@/lib/cashfreeServer";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const userId = sp.get("userId");
    const whatsapp = sp.get("whatsapp");
    const email = sp.get("email");
    const teamName = sp.get("teamName");

    const ban = await checkBanStatus({ userId, whatsapp, email, teamName });
    const walletKey = resolveWalletKey({ userId, whatsapp, email });

    if (!walletKey) {
      return NextResponse.json({
        success: true,
        walletKey: null,
        balancePaise: 0,
        transactions: [],
        withdrawals: [],
        banned: ban.banned,
        banReason: ban.reason || null,
      });
    }

    try {
      const snap = await getWalletSnapshot(walletKey);
      return NextResponse.json({
        success: true,
        ...snap,
        banned: ban.banned,
        banReason: ban.reason || null,
      });
    } catch {
      // Wallet SQL table not created yet fallback
      return NextResponse.json({
        success: true,
        walletKey,
        balancePaise: 0,
        transactions: [],
        withdrawals: [],
        banned: ban.banned,
        banReason: ban.reason || null,
        schemaMissing: true,
      });
    }
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Could not load wallet" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "request_withdraw") {
      const userId = body?.userId ? String(body.userId) : null;
      const email = body?.email ? String(body.email) : null;
      const whatsapp = body?.whatsapp ? String(body.whatsapp) : null;
      const teamName = body?.teamName ? String(body.teamName) : null;
      const upiOrPaytm = String(body?.upiOrPaytm || "").trim();
      const qrImageUrl = body?.qrImageUrl ? String(body.qrImageUrl) : null;
      const amountRupees = Number(body?.amountRupees || 0);
      const amountPaise = Math.round(amountRupees * 100);

      if (!upiOrPaytm && !qrImageUrl) {
        return NextResponse.json(
          { success: false, message: "Enter your Paytm / UPI ID or upload a Payment QR photo." },
          { status: 400 }
        );
      }
      if (!Number.isFinite(amountPaise) || amountPaise < 1000) {
        return NextResponse.json(
          { success: false, message: "Minimum withdrawal amount is ₹10." },
          { status: 400 }
        );
      }

      const walletKey = resolveWalletKey({ userId, whatsapp, email });
      if (!walletKey) {
        return NextResponse.json(
          { success: false, message: "Sign in or link your WhatsApp number first to withdraw." },
          { status: 400 }
        );
      }

      const sb = getAdminSupabase();
      if (!sb) {
        return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
      }

      // Debit balance immediately into pending withdrawal hold (refunds automatically if Admin rejects)
      await mutateUserWallet({
        walletKey,
        userId,
        email,
        whatsapp,
        deltaPaise: -amountPaise,
        kind: "withdrawal_debit",
        note: `Withdrawal requested to ${upiOrPaytm || "Uploaded QR"}`,
      });

      const { data: reqRow, error: insErr } = await sb
        .from("withdrawal_requests")
        .insert({
          wallet_key: walletKey,
          user_id: userId,
          email: email ? email.trim().toLowerCase() : null,
          whatsapp: whatsapp ? whatsapp.replace(/\D/g, "").slice(-10) : null,
          team_name: teamName,
          amount_paise: amountPaise,
          upi_or_paytm: upiOrPaytm || "QR Photo Attached",
          qr_image_url: qrImageUrl,
          status: "pending",
        })
        .select("*")
        .single();

      if (insErr) {
        // Rollback balance if withdrawal insert fails
        await mutateUserWallet({
          walletKey,
          userId,
          email,
          whatsapp,
          deltaPaise: amountPaise,
          kind: "refund_credit",
          note: "Rollback failed withdrawal submission",
        });
        throw insErr;
      }

      const snap = await getWalletSnapshot(walletKey);
      return NextResponse.json({
        success: true,
        withdrawal: reqRow,
        ...snap,
      });
    }

    return NextResponse.json({ success: false, message: "Unsupported wallet action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "Wallet operation failed" },
      { status: 400 }
    );
  }
}
