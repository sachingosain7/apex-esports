"use client";

import { useCallback, useEffect, useState } from "react";
import { CASHFREE_LIVE_ENABLED, SUPPORT_WHATSAPP, UPI_PAYEE_NAME } from "@/lib/config";
import { usePaymentSettings } from "@/lib/appSettings";
import { authFetch } from "@/lib/authFetch";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";

type WalletTx = {
  id: string;
  kind: string;
  amount_paise: number;
  status?: string;
  reference: string | null;
  note: string | null;
  created_at: string;
};

type RechargeReq = {
  id: string;
  amount_paise: number;
  utr: string;
  status: "pending" | "approved" | "rejected";
  admin_note: string | null;
  created_at: string;
};

type WithdrawalReq = {
  id: string;
  amount_paise: number;
  upi_or_paytm: string;
  qr_image_url: string | null;
  status: "pending" | "approved" | "paid" | "rejected";
  payout_utr: string | null;
  admin_note: string | null;
  created_at: string;
  processed_at: string | null;
};

interface AppWalletPanelProps {
  userId?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  teamName?: string | null;
  isDark?: boolean;
}

type CashfreeSdkFactory = (opts: { mode: "sandbox" | "production" }) => {
  checkout: (opts: { paymentSessionId: string; redirectTarget?: "_self" | "_blank" | "_modal" }) => Promise<unknown>;
};

const fmtINR = (paise: number) =>
  `₹${(Math.round(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function compressQrImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 680;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = () => reject(new Error("Invalid image file"));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error("Failed to read QR file"));
    reader.readAsDataURL(file);
  });
}

export function AppWalletPanel({
  userId,
  email,
  whatsapp,
  teamName,
  isDark = false,
}: AppWalletPanelProps) {
  const [loading, setLoading] = useState(true);
  const [balancePaise, setBalancePaise] = useState(0);
  const [totalRechargedPaise, setTotalRechargedPaise] = useState(0);
  const [totalWithdrawnPaise, setTotalWithdrawnPaise] = useState(0);
  const [transactions, setTransactions] = useState<WalletTx[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalReq[]>([]);
  const [rechargeRequests, setRechargeRequests] = useState<RechargeReq[]>([]);
  const [banned, setBanned] = useState(false);
  const [banReason, setBanReason] = useState<string | null>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Panels: none | recharge | withdraw | history
  const [activeDrawer, setActiveDrawer] = useState<"none" | "recharge" | "withdraw" | "history">("none");

  // Recharge state (Cashfree + Manual UPI UTR Hybrid Fallback)
  const [rechargeAmount, setRechargeAmount] = useState("50");
  const [recharging, setRecharging] = useState(false);
  const [rechargeUtr, setRechargeUtr] = useState("");
  const [rechargeScreenshot, setRechargeScreenshot] = useState<string | null>(null);
  const [submittingManualRecharge, setSubmittingManualRecharge] = useState(false);

  // Withdraw state
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [upiOrPaytm, setUpiOrPaytm] = useState(whatsapp || "");
  const [qrImageData, setQrImageData] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  // Admin-managed payment QR + UPI ID (falls back to built-in defaults)
  const { qrUrl, upiId } = usePaymentSettings();

  useEffect(() => {
    if (whatsapp && !upiOrPaytm) {
      setUpiOrPaytm(whatsapp);
    }
  }, [whatsapp, upiOrPaytm]);

  const fetchWallet = useCallback(async () => {
    if (!userId && !email && !whatsapp) {
      setLoading(false);
      return;
    }
    try {
      const params = new URLSearchParams();
      if (userId) params.set("userId", userId);
      if (email) params.set("email", email);
      if (whatsapp) params.set("whatsapp", whatsapp);

      const res = await authFetch(`/api/wallet?${params.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (data?.success) {
        setBalancePaise(Number(data.balancePaise) || 0);
        setTotalRechargedPaise(Number(data.totalRechargedPaise) || 0);
        setTotalWithdrawnPaise(Number(data.totalWithdrawnPaise) || 0);
        setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
        setWithdrawals(Array.isArray(data.withdrawals) ? data.withdrawals : []);
        setRechargeRequests(Array.isArray(data.rechargeRequests) ? data.rechargeRequests : []);
        setBanned(Boolean(data.banned));
        setBanReason(data.banReason || null);
        setSchemaMissing(Boolean(data.schemaMissing));
      }
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [userId, email, whatsapp]);

  useEffect(() => {
    fetchWallet();
  }, [fetchWallet]);

  // Verify returning Cashfree Wallet Recharge
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const cfOrderId = sp.get("cf_order_id");
    const cfKind = sp.get("cf_kind");
    if (cfOrderId && cfKind === "wallet_recharge") {
      setStatusBanner({ ok: true, text: "Verifying your Cashfree wallet recharge…" });
      fetch("/api/payments/verify-cashfree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cfOrderId }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.paid) {
            setStatusBanner({
              ok: true,
              text: d.message || "Wallet recharged successfully via Cashfree!",
            });
            fetchWallet();
          } else {
            setStatusBanner({
              ok: false,
              text: d?.message || "Payment is still processing. Refresh in a few seconds.",
            });
          }
          // Clean query params without reload
          window.history.replaceState({}, "", "/profile");
        })
        .catch(() => {
          setStatusBanner({ ok: false, text: "Could not verify Cashfree recharge right now." });
        });
    }
  }, [fetchWallet]);

  const handleRechargeViaCashfree = async (e: React.FormEvent) => {
    e.preventDefault();
    const rupees = Math.round(Number(rechargeAmount));
    if (!Number.isFinite(rupees) || rupees < 10) {
      setStatusBanner({ ok: false, text: "Minimum wallet recharge is ₹10." });
      return;
    }
    setRecharging(true);
    setStatusBanner(null);
    try {
      const res = await authFetch("/api/payments/create-cashfree-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "wallet_recharge",
          amountRupees: rupees,
          userId: userId || undefined,
          email: email || undefined,
          whatsapp: whatsapp || undefined,
          teamName: teamName || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.paymentSessionId) {
        setStatusBanner({
          ok: false,
          text: data?.message || "Could not start Cashfree wallet recharge.",
        });
        setRecharging(false);
        return;
      }

      const getCf = () => (window as unknown as { Cashfree?: CashfreeSdkFactory }).Cashfree;
      if (!getCf()) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load Cashfree SDK"));
          document.body.appendChild(script);
        });
      }

      const cfFactory = getCf();
      if (!cfFactory) {
        throw new Error("Cashfree checkout unavailable");
      }

      const cf = cfFactory({
        mode: data.mode === "production" ? "production" : "sandbox",
      });
      await cf.checkout({
        paymentSessionId: data.paymentSessionId,
        redirectTarget: "_self",
      });
    } catch (err: unknown) {
      setStatusBanner({
        ok: false,
        text: (err as Error)?.message || "Wallet recharge error.",
      });
    } finally {
      setRecharging(false);
    }
  };

  const handleQrFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressQrImage(file);
      setQrImageData(compressed);
    } catch {
      setStatusBanner({ ok: false, text: "Could not read QR photo. Try PNG or JPG." });
    }
  };

  const handleRequestWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const amtRupees = Number(withdrawAmount);
    if (!Number.isFinite(amtRupees) || amtRupees < 10) {
      setStatusBanner({ ok: false, text: "Minimum withdrawal request is ₹10." });
      return;
    }
    if (Math.round(amtRupees * 100) > balancePaise) {
      setStatusBanner({ ok: false, text: "Requested amount exceeds your current wallet balance." });
      return;
    }
    if (!upiOrPaytm.trim()) {
      setStatusBanner({ ok: false, text: "Enter your Paytm / UPI number or UPI ID (or upload QR)." });
      return;
    }

    setWithdrawing(true);
    setStatusBanner(null);
    try {
      const res = await authFetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_withdraw",
          userId: userId || undefined,
          email: email || undefined,
          whatsapp: whatsapp || undefined,
          teamName: teamName || undefined,
          amountRupees: amtRupees,
          upiOrPaytm: upiOrPaytm.trim(),
          qrImageUrl: qrImageData || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setStatusBanner({ ok: false, text: data?.message || "Withdrawal failed." });
        return;
      }

      setBalancePaise(Number(data.balancePaise) || 0);
      setTotalRechargedPaise(Number(data.totalRechargedPaise) || 0);
      setTotalWithdrawnPaise(Number(data.totalWithdrawnPaise) || 0);
      setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
      setWithdrawals(Array.isArray(data.withdrawals) ? data.withdrawals : []);
      setWithdrawAmount("");
      setQrImageData(null);
      setActiveDrawer("history");
      setStatusBanner({
        ok: true,
        text: `Withdrawal of ₹${amtRupees} submitted! Remaining wallet balance stays ready for future lobbies.`,
      });
    } catch {
      setStatusBanner({ ok: false, text: "Network error submitting withdrawal request." });
    } finally {
      setWithdrawing(false);
    }
  };

  const handleRechargeFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressQrImage(file);
      setRechargeScreenshot(compressed);
    } catch {
      setStatusBanner({ ok: false, text: "Could not read screenshot. Try PNG or JPG." });
    }
  };

  const handleSubmitManualRecharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(rechargeAmount));
    const cleanUtr = rechargeUtr.replace(/\s+/g, "").trim();
    if (!Number.isFinite(amt) || amt < 10) {
      setStatusBanner({ ok: false, text: "Minimum wallet recharge is ₹10." });
      return;
    }
    if (!/^[a-zA-Z0-9]{6,32}$/.test(cleanUtr)) {
      setStatusBanner({ ok: false, text: "Enter your 12-digit UTR / UPI Transaction ID." });
      return;
    }
    setSubmittingManualRecharge(true);
    setStatusBanner(null);
    try {
      const res = await authFetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_recharge",
          userId: userId || undefined,
          email: email || undefined,
          whatsapp: whatsapp || undefined,
          teamName: teamName || undefined,
          amountRupees: amt,
          utr: cleanUtr,
          screenshotUrl: rechargeScreenshot || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setStatusBanner({ ok: false, text: data?.message || "Top-up submission failed." });
        return;
      }
      setRechargeRequests(Array.isArray(data.rechargeRequests) ? data.rechargeRequests : []);
      setRechargeUtr("");
      setRechargeScreenshot(null);
      setActiveDrawer("history");
      setStatusBanner({
        ok: true,
        text: `Top-up of ₹${amt} (UTR: ${cleanUtr}) submitted! Admin will credit your wallet right after verification.`,
      });
    } catch {
      setStatusBanner({ ok: false, text: "Network error submitting top-up request." });
    } finally {
      setSubmittingManualRecharge(false);
    }
  };

  const balanceRupees = balancePaise / 100;
  const parsedWithdraw = Number(withdrawAmount) || 0;
  const remainingAfterWithdraw = Math.max(0, balanceRupees - parsedWithdraw);

  const cardBg = isDark
    ? "border-amber-400/25 bg-[#0E1730] text-white"
    : "border-amber-200 bg-gradient-to-br from-amber-50/90 to-white text-slate-900";
  const subCardBg = isDark
    ? "border-white/10 bg-[#060B19] text-slate-100"
    : "border-slate-200 bg-white text-slate-900";

  return (
    <div className="space-y-3">
      {banned && (
        <div className="rounded-2xl border-2 border-red-500/60 bg-red-950/90 text-white p-4 shadow-md flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-black uppercase tracking-wider text-red-300">
              🚫 Account / Squad Restricted by Admin
            </p>
            <p className="text-sm font-bold">
              Your account is currently banned from new tournament registrations.
            </p>
            {banReason && <p className="text-xs text-red-200">Reason: {banReason}</p>}
          </div>
          <a
            href={`https://wa.me/${SUPPORT_WHATSAPP}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-xl bg-white text-red-700 px-3 py-1.5 text-xs font-black"
          >
            Appeal
          </a>
        </div>
      )}

      <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 shadow-xs ${cardBg}`}>
        {/* Top Row: Balance + Quick Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xl">💰</span>
              <h2 className={`text-sm font-black uppercase tracking-wider ${isDark ? "text-[#FFB800]" : "text-amber-950"}`}>
                Uprising App Wallet &amp; Refunds
              </h2>
            </div>
            <p className={`text-xs ${isDark ? "text-slate-300" : "text-amber-900/80"}`}>
              Use wallet cash to book any lobby in 1 click with zero extra UPI steps, recharge via UPI, or withdraw balance to Paytm/UPI.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className={`border rounded-xl px-4 py-2.5 shadow-xs ${isDark ? "bg-[#060B19] border-amber-400/40" : "bg-white border-amber-300"}`}>
              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">Available Balance</span>
              <span className="text-xl font-black text-emerald-500 font-mono">
                {loading ? "…" : fmtINR(balancePaise)}
              </span>
            </div>
            <RefreshCircleButton
              onRefresh={fetchWallet}
              loading={loading}
              tone={isDark ? "dark" : "gold"}
              title="Refresh wallet balance & payouts"
            />
          </div>
        </div>

        {/* Stats + Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-400/20">
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
            <span className={isDark ? "text-slate-400" : "text-slate-600"}>
              Total Added: <strong className={isDark ? "text-white" : "text-slate-900"}>{fmtINR(totalRechargedPaise)}</strong>
            </span>
            <span
              className={isDark ? "text-slate-400" : "text-slate-600"}
              title="Only counts withdrawals approved & paid by Admin"
            >
              Withdrawn (Approved):{" "}
              <strong className={isDark ? "text-white" : "text-slate-900"}>{fmtINR(totalWithdrawnPaise)}</strong>
            </span>
            {withdrawals.filter((w) => w.status === "pending").length > 0 && (
              <span className="rounded-full bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[10px] font-black text-amber-500">
                {withdrawals.filter((w) => w.status === "pending").length} Pending Payout
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveDrawer(activeDrawer === "recharge" ? "none" : "recharge")}
              className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs px-3.5 py-2 cursor-pointer transition-all"
            >
              ⚡ Recharge Wallet
            </button>
            <button
              type="button"
              onClick={() => setActiveDrawer(activeDrawer === "withdraw" ? "none" : "withdraw")}
              className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs px-3.5 py-2 cursor-pointer transition-all"
            >
              💸 Withdraw / Refund
            </button>
            <button
              type="button"
              onClick={() => setActiveDrawer(activeDrawer === "history" ? "none" : "history")}
              className={`rounded-xl border text-xs font-bold px-3 py-2 cursor-pointer ${
                isDark
                  ? "border-white/15 bg-white/5 text-white hover:bg-white/10"
                  : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
              }`}
            >
              📜 History ({transactions.length + withdrawals.length + rechargeRequests.length})
            </button>
          </div>
        </div>

        {statusBanner && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
              statusBanner.ok
                ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-500"
                : "border-red-400/40 bg-red-500/15 text-red-500"
            }`}
          >
            {statusBanner.text}
          </div>
        )}

        {schemaMissing && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-600">
            Wallet tables not initialized in Supabase yet — ask Admin to run <code>supabase_wallet_penalties_bans.sql</code> in SQL Editor.
          </div>
        )}

        {/* Drawer 1: Recharge Wallet (Auto PG when enabled + Manual UPI/UTR Fallback ALWAYS available) */}
        {activeDrawer === "recharge" && (
          <div className={`rounded-xl border p-4 space-y-4 ${subCardBg}`}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-black uppercase tracking-wider text-emerald-500">
                ⚡ Add Cash to App Wallet (1 Recharge = Multiple Lobbies)
              </p>
              <button
                type="button"
                onClick={() => setActiveDrawer("none")}
                className="text-xs font-bold opacity-60 hover:opacity-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {["30", "50", "100", "200", "500"].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setRechargeAmount(amt)}
                  className={`px-3 py-1 rounded-lg text-xs font-black border cursor-pointer ${
                    rechargeAmount === amt
                      ? "bg-emerald-500 border-emerald-500 text-slate-950"
                      : isDark
                      ? "border-white/15 bg-white/5 text-slate-200"
                      : "border-slate-200 bg-slate-50 text-slate-800"
                  }`}
                >
                  +₹{amt}
                </button>
              ))}
            </div>

            {CASHFREE_LIVE_ENABLED && (
              <form onSubmit={handleRechargeViaCashfree} className="flex flex-col sm:flex-row gap-2 pb-3 border-b border-slate-500/20">
                <input
                  type="number"
                  min={10}
                  max={20000}
                  value={rechargeAmount}
                  onChange={(e) => setRechargeAmount(e.target.value)}
                  placeholder="Enter amount (min ₹10)"
                  className={`flex-1 rounded-xl border px-3 py-2 font-mono text-sm font-bold outline-none ${
                    isDark ? "border-white/15 bg-[#0E1730] text-white" : "border-slate-300 bg-slate-50 text-slate-900"
                  }`}
                />
                <button
                  type="submit"
                  disabled={recharging}
                  className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs px-5 py-2.5 cursor-pointer disabled:opacity-50"
                >
                  {recharging ? "Opening Gateway…" : `⚡ Auto Pay ₹${Number(rechargeAmount) || 0} →`}
                </button>
              </form>
            )}

            {/* 1-Tap UPI Pay + Hybrid Manual UTR Verification Fallback */}
            <form onSubmit={handleSubmitManualRecharge} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-3 items-center">
                <img
                  src={qrUrl}
                  alt="Uprising Esports UPI QR"
                  className="h-28 w-28 rounded-xl border border-slate-300 bg-white p-1 object-contain shrink-0"
                />
                <div className="flex-1 w-full space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={10}
                      max={20000}
                      value={rechargeAmount}
                      onChange={(e) => setRechargeAmount(e.target.value)}
                      placeholder="Amount (₹)"
                      className={`w-28 rounded-xl border px-3 py-2 font-mono text-sm font-bold outline-none ${
                        isDark ? "border-white/15 bg-[#0E1730] text-white" : "border-slate-300 bg-slate-50 text-slate-900"
                      }`}
                    />
                    <span className="font-mono text-xs opacity-80 truncate">UPI: {upiId}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={`upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(UPI_PAYEE_NAME)}&am=${Math.max(10, Math.round(Number(rechargeAmount) || 50))}&cu=INR&tn=${encodeURIComponent("Wallet TopUp")}`}
                      className="rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs px-4 py-2"
                    >
                      📲 Open UPI App (₹{Math.max(10, Math.round(Number(rechargeAmount) || 50))}) →
                    </a>
                    <a
                      href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(
                        `Hi Uprising Admin, I paid ₹${Math.max(10, Math.round(Number(rechargeAmount) || 50))} to add balance to my App Wallet.\nSquad: ${teamName || "-"}\nEmail: ${email || "-"}\nWhatsApp: ${whatsapp || "-"}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl border border-emerald-400/50 text-emerald-500 font-black text-xs px-3 py-2"
                    >
                      WhatsApp Receipt
                    </a>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-500/20">
                <input
                  type="text"
                  value={rechargeUtr}
                  onChange={(e) => setRechargeUtr(e.target.value.replace(/\s+/g, "").slice(0, 32))}
                  placeholder="Enter 12-digit UTR / Ref ID after paying"
                  className={`rounded-xl border px-3 py-2 font-mono text-xs font-bold outline-none ${
                    isDark ? "border-white/15 bg-[#0E1730] text-white" : "border-slate-300 bg-slate-50 text-slate-900"
                  }`}
                />
                <div className="flex items-center gap-2">
                  <label className={`flex-1 text-center cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold ${
                    isDark ? "border-white/15 bg-white/5 text-slate-200" : "border-slate-300 bg-slate-50 text-slate-800"
                  }`}>
                    📷 {rechargeScreenshot ? "Screenshot Attached ✓" : "Upload Screenshot (Optional)"}
                    <input type="file" accept="image/*" onChange={handleRechargeFileChange} className="hidden" />
                  </label>
                  <button
                    type="submit"
                    disabled={submittingManualRecharge}
                    className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs px-4 py-2 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {submittingManualRecharge ? "Submitting…" : "Submit Top-Up →"}
                  </button>
                </div>
              </div>
              <p className="text-[10px] opacity-70">
                Pay via UPI QR / App above and enter your 12-digit UTR so Admin can verify &amp; credit your App Wallet in 1 click (also works if any automatic gateway fails).
              </p>
            </form>
          </div>
        )}

        {/* Drawer 2: Request Withdrawal (Supports Partial or Full Withdraw) */}
        {activeDrawer === "withdraw" && (
          <form onSubmit={handleRequestWithdraw} className={`rounded-xl border p-4 space-y-3 ${subCardBg}`}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-black uppercase tracking-wider text-amber-500">
                💸 Request Refund / Wallet Withdrawal (Paytm · UPI · QR)
              </p>
              <button
                type="button"
                onClick={() => setActiveDrawer("none")}
                className="text-xs font-bold opacity-60 hover:opacity-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold opacity-80">Amount to Withdraw (₹)</label>
                  <button
                    type="button"
                    onClick={() => setWithdrawAmount(String(balanceRupees))}
                    className="text-[10px] font-black text-emerald-500 underline cursor-pointer"
                  >
                    Withdraw All ({fmtINR(balancePaise)})
                  </button>
                </div>
                <input
                  type="number"
                  min={10}
                  max={Math.max(10, balanceRupees)}
                  step="1"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder="Min ₹10 (leave extra in wallet)"
                  className={`w-full rounded-xl border px-3 py-2 font-mono text-sm font-bold outline-none ${
                    isDark ? "border-white/15 bg-[#0E1730] text-white" : "border-slate-300 bg-slate-50 text-slate-900"
                  }`}
                />
                {parsedWithdraw > 0 && (
                  <p className="text-[11px] font-bold text-emerald-500 mt-1">
                    Withdrawing ₹{parsedWithdraw} · Stays in Wallet: ₹{remainingAfterWithdraw.toFixed(0)}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold opacity-80 mb-1">
                  Paytm Number or UPI ID
                </label>
                <input
                  type="text"
                  value={upiOrPaytm}
                  onChange={(e) => setUpiOrPaytm(e.target.value)}
                  placeholder="e.g. 9876543210 or name@okaxis"
                  className={`w-full rounded-xl border px-3 py-2 text-sm font-bold outline-none ${
                    isDark ? "border-white/15 bg-[#0E1730] text-white" : "border-slate-300 bg-slate-50 text-slate-900"
                  }`}
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold ${
                  isDark ? "border-white/15 bg-white/5 text-slate-200" : "border-slate-300 bg-slate-50 text-slate-800"
                }`}>
                  📷 {qrImageData ? "Change Payment QR Photo" : "Upload Your Paytm/UPI QR Photo (Optional)"}
                  <input type="file" accept="image/*" onChange={handleQrFileChange} className="hidden" />
                </label>
                {qrImageData && (
                  <img src={qrImageData} alt="Uploaded QR" className="h-10 w-10 rounded-lg border border-emerald-400 object-cover" />
                )}
              </div>

              <button
                type="submit"
                disabled={withdrawing || balancePaise < 1000}
                className="w-full sm:w-auto rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs px-5 py-2.5 cursor-pointer disabled:opacity-40"
              >
                {withdrawing
                  ? "Submitting Request…"
                  : balancePaise < 1000
                  ? "Need ≥ ₹10 Balance to Withdraw"
                  : "Submit Withdrawal Request →"}
              </button>
            </div>
          </form>
        )}

        {/* Drawer 3: Transactions & Withdrawals History */}
        {activeDrawer === "history" && (
          <div className={`rounded-xl border p-4 space-y-3 ${subCardBg}`}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-black uppercase tracking-wider">
                📜 Wallet Ledger &amp; Withdrawal Requests
              </p>
              <button
                type="button"
                onClick={() => setActiveDrawer("none")}
                className="text-xs font-bold opacity-60 hover:opacity-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {rechargeRequests.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider opacity-60">Wallet Top-Up Requests</p>
                <div className="space-y-1.5">
                  {rechargeRequests.map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                        isDark ? "border-white/10 bg-white/5" : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div>
                        <p className="font-black">
                          +{fmtINR(r.amount_paise)} · UTR: {r.utr}
                        </p>
                        <p className="text-[10px] opacity-70">
                          {new Date(r.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                          {r.admin_note ? ` · ${r.admin_note}` : ""}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                          r.status === "approved"
                            ? "bg-emerald-500/20 text-emerald-500"
                            : r.status === "rejected"
                            ? "bg-red-500/20 text-red-500"
                            : "bg-amber-500/20 text-amber-500"
                        }`}
                      >
                        {r.status === "approved" ? "CREDITED ✓" : r.status === "rejected" ? "REJECTED" : "PENDING ADMIN"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {withdrawals.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider opacity-60">Withdrawal Requests</p>
                <div className="space-y-1.5">
                  {withdrawals.map((w) => (
                    <div
                      key={w.id}
                      className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                        isDark ? "border-white/10 bg-white/5" : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div>
                        <p className="font-black">
                          {fmtINR(w.amount_paise)} → {w.upi_or_paytm}
                        </p>
                        <p className="text-[10px] opacity-70">
                          {new Date(w.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                          {w.payout_utr ? ` · Paid UTR: ${w.payout_utr}` : ""}
                          {w.admin_note ? ` · ${w.admin_note}` : ""}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                          w.status === "paid" || w.status === "approved"
                            ? "bg-emerald-500/20 text-emerald-500"
                            : w.status === "rejected"
                            ? "bg-red-500/20 text-red-500"
                            : "bg-amber-500/20 text-amber-500"
                        }`}
                      >
                        {w.status === "paid" || w.status === "approved"
                          ? "PAID ✓"
                          : w.status === "rejected"
                          ? "REFUNDED TO WALLET"
                          : "PENDING ADMIN"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-wider opacity-60">Recent Wallet Transactions</p>
              {transactions.length === 0 ? (
                <p className="text-xs opacity-60 py-2">No wallet transactions yet. Recharge or receive an admin refund to begin.</p>
              ) : (
                <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                  {transactions.map((tx) => {
                    const isCredit = tx.amount_paise >= 0;
                    const absPaise = Math.abs(tx.amount_paise);
                    return (
                      <div
                        key={tx.id}
                        className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                          isDark ? "border-white/10 bg-white/5" : "border-slate-100 bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-bold truncate">{tx.note || tx.kind}</p>
                          <p className="text-[10px] opacity-60">
                            {new Date(tx.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                            {tx.reference ? ` · Ref: ${tx.reference}` : ""}
                          </p>
                        </div>
                        <span className={`font-mono font-black shrink-0 ${isCredit ? "text-emerald-500" : "text-red-500"}`}>
                          {isCredit ? "+" : "-"}{fmtINR(absPaise)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
