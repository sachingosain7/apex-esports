import { NextRequest, NextResponse } from "next/server";
import {
  checkBanStatus,
  getAdminSupabase,
  getWalletSnapshot,
  mutateUserWallet,
  resolveWalletKey,
  syncWalletApprovedWithdrawnTotal,
} from "@/lib/cashfreeServer";
import { formatPlayerId } from "@/lib/playerId";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getVerifiedUser, isAcceptableImageData } from "@/lib/serverAuth";

export async function GET(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, { name: "wallet-get", limit: 90, windowMs: 60_000 });
    if (limited) return limited;

    // Identity comes ONLY from the verified session token, never from query params.
    const caller = await getVerifiedUser(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, message: "Please sign in to view your wallet." },
        { status: 401 }
      );
    }

    const sp = req.nextUrl.searchParams;
    const userId = caller.userId;
    const whatsapp = caller.whatsapp;
    const email = caller.email;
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
        rechargeRequests: [],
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
        rechargeRequests: [],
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
    const limited = await enforceRateLimit(req, { name: "wallet-post", limit: 20, windowMs: 60_000 });
    if (limited) return limited;

    const caller = await getVerifiedUser(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, message: "Please sign in again to continue." },
        { status: 401 }
      );
    }

    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "request_withdraw") {
      const userId: string | null = caller.userId;
      const email: string | null = caller.email;
      const whatsapp: string | null =
        caller.whatsapp || (body?.whatsapp ? String(body.whatsapp).replace(/\D/g, "").slice(-10) : null);
      const teamName = body?.teamName ? String(body.teamName).trim().slice(0, 60) : null;
      const upiOrPaytm = String(body?.upiOrPaytm || "").trim();
      const qrImageUrl = body?.qrImageUrl ? String(body.qrImageUrl) : null;
      if (!isAcceptableImageData(qrImageUrl)) {
        return NextResponse.json(
          { success: false, message: "QR image must be a PNG/JPG/WebP under ~600 KB." },
          { status: 400 }
        );
      }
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
        await syncWalletApprovedWithdrawnTotal(sb, walletKey);
        throw insErr;
      }

      await syncWalletApprovedWithdrawnTotal(sb, walletKey);
      const snap = await getWalletSnapshot(walletKey);
      return NextResponse.json({
        success: true,
        withdrawal: reqRow,
        ...snap,
      });
    }

    if (action === "request_recharge") {
      const userId: string | null = caller.userId;
      const email: string | null = caller.email;
      const whatsapp: string | null =
        caller.whatsapp || (body?.whatsapp ? String(body.whatsapp).replace(/\D/g, "").slice(-10) : null);
      const teamName = body?.teamName ? String(body.teamName).trim().slice(0, 60) : null;
      const utrRaw = String(body?.utr || "").replace(/\s+/g, "").trim();
      const screenshotUrl = body?.screenshotUrl ? String(body.screenshotUrl) : null;
      if (!isAcceptableImageData(screenshotUrl)) {
        return NextResponse.json(
          { success: false, message: "Screenshot must be a PNG/JPG/WebP under ~600 KB." },
          { status: 400 }
        );
      }
      const amountRupees = Number(body?.amountRupees || 0);
      const amountPaise = Math.round(amountRupees * 100);

      if (!Number.isFinite(amountPaise) || amountPaise < 1000) {
        return NextResponse.json(
          { success: false, message: "Minimum wallet top-up amount is ₹10." },
          { status: 400 }
        );
      }
      if (!/^[a-zA-Z0-9]{6,32}$/.test(utrRaw)) {
        return NextResponse.json(
          { success: false, message: "Enter a valid 12-digit UTR / UPI Transaction ID." },
          { status: 400 }
        );
      }

      const walletKey = resolveWalletKey({ userId, whatsapp, email });
      if (!walletKey) {
        return NextResponse.json(
          { success: false, message: "Sign in or link your WhatsApp number first." },
          { status: 400 }
        );
      }

      const sb = getAdminSupabase();
      if (!sb) {
        return NextResponse.json({ success: false, message: "Supabase not configured" }, { status: 500 });
      }

      const playerId = formatPlayerId({ userId, whatsapp, email });

      // Duplicate UTR check across previous non-rejected wallet recharges
      const { data: existingUtr } = await sb
        .from("wallet_recharge_requests")
        .select("id, status")
        .eq("utr", utrRaw)
        .neq("status", "rejected")
        .maybeSingle();

      if (existingUtr?.id) {
        return NextResponse.json(
          { success: false, message: `Duplicate UTR (${utrRaw}) already submitted.` },
          { status: 400 }
        );
      }

      const { data: row, error: insErr } = await sb
        .from("wallet_recharge_requests")
        .insert({
          wallet_key: walletKey,
          player_id: playerId,
          user_id: userId,
          email: email ? email.trim().toLowerCase() : null,
          whatsapp: whatsapp ? whatsapp.replace(/\D/g, "").slice(-10) : null,
          team_name: teamName,
          amount_paise: amountPaise,
          utr: utrRaw,
          screenshot_url: screenshotUrl,
          status: "pending",
        })
        .select("*")
        .single();

      if (insErr) throw insErr;

      const snap = await getWalletSnapshot(walletKey);
      return NextResponse.json({
        success: true,
        rechargeRequest: row,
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
