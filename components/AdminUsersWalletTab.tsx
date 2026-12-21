"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";

type DirectoryUser = {
  userId: string;
  playerId?: string;
  username?: string;
  email: string;
  provider: string;
  displayName: string;
  ign: string;
  bgmiUid: string;
  squadName: string;
  whatsapp: string;
  role: string;
  createdAt: string;
  lastSignInAt?: string | null;
  walletKey: string;
  balancePaise: number;
  isBanned: boolean;
};

type AdminRechargeReq = {
  id: string;
  wallet_key: string;
  player_id?: string | null;
  user_id?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  team_name?: string | null;
  amount_paise: number;
  utr: string;
  screenshot_url?: string | null;
  status: "pending" | "approved" | "rejected";
  admin_note?: string | null;
  created_at: string;
};

type AdminWithdrawal = {
  id: string;
  wallet_key: string;
  user_id?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  team_name?: string | null;
  amount_paise: number;
  upi_or_paytm: string;
  qr_image_url?: string | null;
  status: "pending" | "approved" | "paid" | "rejected";
  payout_utr?: string | null;
  admin_note?: string | null;
  created_at: string;
  processed_at?: string | null;
};

type AdminBan = {
  id: string;
  identifier: string;
  identifier_type: string;
  reason?: string | null;
  banned_by?: string | null;
  is_active: boolean;
  created_at: string;
};

type AdminLobbyOption = {
  id: string;
  title: string;
  starts_at: string;
  entry_fee_paise: number;
  max_slots: number;
  filled_slots: number;
  status: string;
};

interface AdminUsersWalletTabProps {
  showToast: (m: string, t: "success" | "error") => void;
}

const fmtINR = (paise: number) =>
  `₹${(Math.round(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function AdminUsersWalletTab({ showToast }: AdminUsersWalletTabProps) {
  const [subTab, setSubTab] = useState<"users" | "recharges" | "grant" | "withdrawals" | "bans">("users");
  const [loading, setLoading] = useState(true);
  const [authUsersLoaded, setAuthUsersLoaded] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);

  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [withdrawals, setWithdrawals] = useState<AdminWithdrawal[]>([]);
  const [rechargeRequests, setRechargeRequests] = useState<AdminRechargeReq[]>([]);
  const [bans, setBans] = useState<AdminBan[]>([]);
  const [lobbies, setLobbies] = useState<AdminLobbyOption[]>([]);
  const [search, setSearch] = useState("");
  const [rechargeBusyId, setRechargeBusyId] = useState<string | null>(null);

  // Direct Lobby Grant State
  const [grantEventId, setGrantEventId] = useState("");
  const [grantUserId, setGrantUserId] = useState<string>("");
  const [grantTeamName, setGrantTeamName] = useState("");
  const [grantWhatsapp, setGrantWhatsapp] = useState("");
  const [grantSlotNumber, setGrantSlotNumber] = useState("");
  const [grantUtr, setGrantUtr] = useState("");
  const [grantNote, setGrantNote] = useState("WhatsApp / Direct Host Access");
  const [grantBusy, setGrantBusy] = useState(false);

  // Wallet Manage (+/- Credit/Debit/Seize) State
  const [creditTarget, setCreditTarget] = useState<DirectoryUser | null>(null);
  const [walletMode, setWalletMode] = useState<"credit" | "debit">("credit");
  const [creditAmount, setCreditAmount] = useState("30");
  const [creditKind, setCreditKind] = useState<"refund_credit" | "prize_credit">("refund_credit");
  const [creditNote, setCreditNote] = useState("Match refund / compensation credit");
  const [creditBusy, setCreditBusy] = useState(false);

  // Withdrawal Approval Modal/Inline State
  const [previewQr, setPreviewQr] = useState<string | null>(null);
  const [payoutUtrMap, setPayoutUtrMap] = useState<Record<string, string>>({});
  const [wdBusyId, setWdBusyId] = useState<string | null>(null);

  // Ban User Form State
  const [banIdentifier, setBanIdentifier] = useState("");
  const [banType, setBanType] = useState<"phone" | "email" | "team">("phone");
  const [banReason, setBanReason] = useState("Restricted item abuse / Fake UTR / Rule violation");
  const [banBusy, setBanBusy] = useState(false);

  const getToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || "";
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) {
        setLoading(false);
        return;
      }

      const [apiRes, lobbiesRes] = await Promise.all([
        fetch("/api/admin/users-and-wallet", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
        supabase
          .from("events")
          .select("id, title, starts_at, entry_fee_paise, max_slots, filled_slots, status")
          .neq("status", "archived")
          .order("starts_at", { ascending: false })
          .limit(60),
      ]);

      const data = await apiRes.json();
      if (data?.success) {
        setUsers(Array.isArray(data.users) ? data.users : []);
        setWithdrawals(Array.isArray(data.withdrawals) ? data.withdrawals : []);
        setRechargeRequests(Array.isArray(data.rechargeRequests) ? data.rechargeRequests : []);
        setBans(Array.isArray(data.bans) ? data.bans : []);
        setAuthUsersLoaded(Boolean(data.authUsersLoaded));
        setSchemaMissing(Boolean(data.schemaMissing));
      } else {
        showToast(data?.message || "Failed to load user directory", "error");
      }

      if (lobbiesRes.data) {
        setLobbies(lobbiesRes.data as AdminLobbyOption[]);
        if (lobbiesRes.data.length > 0 && !grantEventId) {
          setGrantEventId(lobbiesRes.data[0].id);
        }
      }
    } catch {
      showToast("Error loading users & wallet control panel", "error");
    } finally {
      setLoading(false);
    }
  }, [getToken, grantEventId, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const callAdminAction = async (payload: Record<string, unknown>) => {
    const token = await getToken();
    const res = await fetch("/api/admin/users-and-wallet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return res.json();
  };

  const handleGrantLobbyAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantEventId || !grantTeamName.trim() || grantWhatsapp.replace(/\D/g, "").length !== 10) {
      showToast("Select a lobby and enter Team Name + 10-digit WhatsApp", "error");
      return;
    }
    setGrantBusy(true);
    try {
      const data = await callAdminAction({
        action: "grant_lobby_access",
        eventId: grantEventId,
        userId: grantUserId || undefined,
        teamName: grantTeamName.trim(),
        whatsapp: grantWhatsapp.replace(/\D/g, "").slice(-10),
        slotNumber: grantSlotNumber ? Number(grantSlotNumber) : undefined,
        utr: grantUtr.trim() || undefined,
        note: grantNote,
      });
      if (!data?.success) {
        showToast(data?.message || "Failed to grant lobby access", "error");
        return;
      }
      showToast(data.message || "Direct lobby access granted!", "success");
      setGrantTeamName("");
      setGrantWhatsapp("");
      setGrantSlotNumber("");
      setGrantUtr("");
      setGrantUserId("");
      loadAll();
    } finally {
      setGrantBusy(false);
    }
  };

  const handleCreditWallet = async (e: React.FormEvent, seizeAll = false) => {
    e.preventDefault();
    if (!creditTarget) return;
    const amt = Number(creditAmount);
    if (!seizeAll && (!Number.isFinite(amt) || amt <= 0)) {
      showToast("Enter valid ₹ amount", "error");
      return;
    }
    setCreditBusy(true);
    try {
      const payload =
        walletMode === "debit" || seizeAll
          ? {
              action: "debit_wallet",
              userId: creditTarget.userId || undefined,
              email: creditTarget.email || undefined,
              whatsapp: creditTarget.whatsapp || undefined,
              walletKey: creditTarget.walletKey,
              amountRupees: seizeAll ? undefined : amt,
              seizeAll,
              note: creditNote || (seizeAll ? "Balance seized on ban" : "Admin manual deduction"),
            }
          : {
              action: "credit_wallet",
              userId: creditTarget.userId || undefined,
              email: creditTarget.email || undefined,
              whatsapp: creditTarget.whatsapp || undefined,
              walletKey: creditTarget.walletKey,
              amountRupees: amt,
              creditKind,
              note: creditNote,
            };

      const data = await callAdminAction(payload);
      if (!data?.success) {
        showToast(data?.message || "Wallet update failed", "error");
        return;
      }
      showToast(data.message || "Wallet updated!", "success");
      setCreditTarget(null);
      loadAll();
    } finally {
      setCreditBusy(false);
    }
  };

  const handleProcessRecharge = async (reqRow: AdminRechargeReq, decision: "approved" | "rejected") => {
    setRechargeBusyId(reqRow.id);
    try {
      const data = await callAdminAction({
        action: "process_recharge",
        rechargeId: reqRow.id,
        decision,
        adminNote:
          decision === "approved"
            ? `Verified & credited UTR ${reqRow.utr}`
            : `Rejected top-up (UTR ${reqRow.utr} not matched)`,
      });
      if (!data?.success) {
        showToast(data?.message || "Top-up action failed", "error");
        return;
      }
      showToast(data.message, "success");
      loadAll();
    } finally {
      setRechargeBusyId(null);
    }
  };

  const handleProcessWithdrawal = async (wd: AdminWithdrawal, decision: "approved" | "rejected") => {
    setWdBusyId(wd.id);
    try {
      const data = await callAdminAction({
        action: "process_withdrawal",
        withdrawalId: wd.id,
        decision,
        payoutUtr: payoutUtrMap[wd.id] || "",
        adminNote:
          decision === "approved"
            ? `Paid via UPI/Paytm${payoutUtrMap[wd.id] ? ` (UTR: ${payoutUtrMap[wd.id]})` : ""}`
            : "Rejected by Admin — refunded back to player App Wallet",
      });
      if (!data?.success) {
        showToast(data?.message || "Withdrawal update failed", "error");
        return;
      }
      showToast(data.message, "success");
      loadAll();
    } finally {
      setWdBusyId(null);
    }
  };

  const handleBanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banIdentifier.trim()) {
      showToast("Enter phone number, email, or team name to ban", "error");
      return;
    }
    setBanBusy(true);
    try {
      const data = await callAdminAction({
        action: "ban_user",
        identifier: banIdentifier.trim(),
        identifierType: banType,
        reason: banReason.trim(),
      });
      if (!data?.success) {
        showToast(data?.message || "Ban failed", "error");
        return;
      }
      showToast(data.message, "success");
      setBanIdentifier("");
      loadAll();
    } finally {
      setBanBusy(false);
    }
  };

  const handleUnban = async (banId: string) => {
    const data = await callAdminAction({ action: "unban_user", banId });
    if (data?.success) {
      showToast("Ban lifted", "success");
      loadAll();
    } else {
      showToast(data?.message || "Failed to unban", "error");
    }
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.playerId || "").toLowerCase().includes(q) ||
        (u.username || "").toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.whatsapp.includes(q) ||
        u.ign.toLowerCase().includes(q) ||
        u.squadName.toLowerCase().includes(q) ||
        u.bgmiUid.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
    );
  }, [users, search]);

  const pendingRecharges = rechargeRequests.filter((r) => r.status === "pending");
  const pendingWithdrawals = withdrawals.filter((w) => w.status === "pending");
  const totalWalletFloatPaise = users.reduce((s, u) => s + (u.balancePaise || 0), 0);
  const activeBansCount = bans.filter((b) => b.is_active).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700">
            Host Operations &amp; Player Economy
          </span>
          <h2 className="text-xl font-black text-slate-900">
            👥 Users Directory, Wallet Withdrawals, Lobby Grants &amp; Bans
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Search any signed-up player/Gmail, grant direct lobby access (WhatsApp/manual payers), clear App Wallet refunds, or ban rule breakers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://supabase.com/dashboard/project/jofqgavqpmzhtkawwbyv/auth/users"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 px-3 py-2 text-xs font-black transition-colors"
          >
            🗄️ Open Supabase Auth Users ↗
          </a>
          <RefreshCircleButton
            onRefresh={loadAll}
            loading={loading}
            tone="light"
            size="md"
            title="Refresh users, wallets & bans"
          />
        </div>
      </div>

      {schemaMissing && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-xs text-amber-950 space-y-1">
          <p className="font-black">⚠️ Wallet &amp; Ban Database Tables Needed</p>
          <p>
            Run <code>supabase_wallet_penalties_bans.sql</code> in{" "}
            <a
              href="https://supabase.com/dashboard/project/jofqgavqpmzhtkawwbyv/sql/new"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-bold"
            >
              Supabase SQL Editor ↗
            </a>{" "}
            so user wallet balances, withdrawal requests, and bans persist permanently.
          </p>
        </div>
      )}

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-[10px] font-extrabold uppercase text-slate-400">Players / Auth Users</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{users.length}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {authUsersLoaded ? "Auth + Guests synced" : "Registration guests"}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-2xs">
          <p className="text-[10px] font-extrabold uppercase text-amber-700">Pending Withdrawals</p>
          <p className="text-2xl font-black text-amber-900 mt-1">{pendingWithdrawals.length}</p>
          <p className="text-[10px] text-amber-800 mt-0.5">
            Total: {fmtINR(pendingWithdrawals.reduce((s, w) => s + w.amount_paise, 0))}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-2xs">
          <p className="text-[10px] font-extrabold uppercase text-emerald-700">Active Wallet Float</p>
          <p className="text-2xl font-black text-emerald-900 mt-1">{fmtINR(totalWalletFloatPaise)}</p>
          <p className="text-[10px] text-emerald-800 mt-0.5">Held inside player wallets</p>
        </div>
        <div className="rounded-2xl border border-red-200 bg-red-50/70 p-4 shadow-2xs">
          <p className="text-[10px] font-extrabold uppercase text-red-700">Active Bans</p>
          <p className="text-2xl font-black text-red-900 mt-1">{activeBansCount}</p>
          <p className="text-[10px] text-red-800 mt-0.5">Blocked from booking</p>
        </div>
      </div>

      {/* Sub-Navigation Pills */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: "users" as const, label: `👥 All Players (${users.length})` },
          {
            id: "recharges" as const,
            label: `⚡ Top-Up Approvals (${pendingRecharges.length} Pending)`,
          },
          { id: "grant" as const, label: "🎟️ Direct Lobby Access Grant" },
          {
            id: "withdrawals" as const,
            label: `💸 Withdrawals (${pendingWithdrawals.length} Pending)`,
          },
          { id: "bans" as const, label: `🚫 Ban Control (${activeBansCount})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-black cursor-pointer transition-all ${
              subTab === t.id
                ? "bg-slate-900 text-white shadow-sm"
                : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── SUB-TAB 1: PLAYERS DIRECTORY ── */}
      {subTab === "users" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="relative w-full sm:max-w-md">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="🔍 Search by Player ID (UPR-...), @Username, Gmail, WhatsApp, Squad, or UID…"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-3.5 pr-8 py-2 text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:border-indigo-600"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear player search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 text-[10px] font-black flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
            <span className="text-xs font-bold text-slate-500">
              Showing {filteredUsers.length} of {users.length} accounts
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-extrabold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Player / Gmail</th>
                  <th className="py-2.5 px-3">IGN / UID / Squad</th>
                  <th className="py-2.5 px-3">WhatsApp</th>
                  <th className="py-2.5 px-3 text-right">Wallet</th>
                  <th className="py-2.5 px-3 text-right">Host Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u, idx) => (
                  <tr key={`${u.walletKey}-${idx}`} className={u.isBanned ? "bg-red-50/70" : "hover:bg-slate-50"}>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {u.playerId && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(u.playerId!);
                              showToast(`Copied ID: ${u.playerId}`, "success");
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] font-mono font-black bg-amber-100 text-amber-900 border border-amber-300 cursor-pointer"
                            title="Copy Player ID"
                          >
                            {u.playerId}
                          </button>
                        )}
                        <span className="font-black text-slate-900">
                          {u.displayName || u.ign || u.squadName || "Player"}
                        </span>
                        {u.username && (
                          <span className="text-[10px] font-mono text-slate-500">{u.username}</span>
                        )}
                        <span className="rounded px-1.5 py-0.2 text-[9px] font-bold bg-slate-100 text-slate-600 uppercase">
                          {u.provider}
                        </span>
                        {u.isBanned && (
                          <span className="rounded px-1.5 py-0.2 text-[9px] font-black bg-red-600 text-white">
                            BANNED
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-indigo-700 break-all">
                        {u.email || "No email (Guest booking)"}
                      </p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-bold text-slate-800">{u.squadName || "—"}</p>
                      <p className="text-[10px] text-slate-500 font-mono">
                        {u.ign ? `IGN: ${u.ign}` : ""} {u.bgmiUid ? `· UID: ${u.bgmiUid}` : ""}
                      </p>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                      {u.whatsapp ? `+91 ${u.whatsapp}` : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-black text-emerald-700">
                      {fmtINR(u.balancePaise)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setGrantUserId(u.userId || "");
                            setGrantTeamName(u.squadName || u.ign || u.displayName || "");
                            setGrantWhatsapp(u.whatsapp || "");
                            setSubTab("grant");
                          }}
                          className="rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-700 px-2.5 py-1 text-[11px] font-black cursor-pointer"
                        >
                          🎟️ Grant Lobby
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCreditTarget(u);
                            setWalletMode("credit");
                            setCreditAmount("30");
                            setCreditNote("Admin manual wallet credit");
                          }}
                          className="rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 px-2.5 py-1 text-[11px] font-black cursor-pointer"
                        >
                          💰 ± Wallet
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBanType(u.whatsapp ? "phone" : u.email ? "email" : "team");
                            setBanIdentifier(u.whatsapp || u.email || u.squadName || "");
                            setSubTab("bans");
                          }}
                          className="rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 px-2.5 py-1 text-[11px] font-black cursor-pointer"
                        >
                          🚫 Ban
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                      No matching users found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 1B: PENDING WALLET TOP-UP REQUESTS (MANUAL / FALLBACK APPROVAL) ── */}
      {subTab === "recharges" && (
        <div className="space-y-3">
          {rechargeRequests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
              No manual/fallback wallet top-up requests yet.
            </div>
          ) : (
            rechargeRequests.map((r) => {
              const isPending = r.status === "pending";
              return (
                <div
                  key={r.id}
                  className={`rounded-2xl border bg-white p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                    isPending ? "border-emerald-300 bg-emerald-50/20" : "border-slate-200"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-lg font-black font-mono text-emerald-700">
                        +{fmtINR(r.amount_paise)}
                      </span>
                      {r.player_id && (
                        <span className="rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-mono font-black text-amber-900">
                          {r.player_id}
                        </span>
                      )}
                      <span className="rounded bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-mono font-bold text-slate-900">
                        UTR: {r.utr}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                          r.status === "approved"
                            ? "bg-emerald-100 text-emerald-800"
                            : r.status === "rejected"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-200 text-amber-950"
                        }`}
                      >
                        {r.status === "approved" ? "CREDITED ✓" : r.status === "rejected" ? "REJECTED" : "PENDING VERIFY"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-semibold">
                      {r.team_name ? `Squad: ${r.team_name} · ` : ""}
                      {r.whatsapp ? `WhatsApp: +91 ${r.whatsapp} · ` : ""}
                      {r.email ? `Email: ${r.email} · ` : ""}
                      {new Date(r.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {r.screenshot_url && (
                      <button
                        type="button"
                        onClick={() => setPreviewQr(r.screenshot_url!)}
                        className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-black text-slate-800 cursor-pointer"
                      >
                        📷 View Screenshot
                      </button>
                    )}
                    {isPending && (
                      <>
                        <button
                          type="button"
                          disabled={rechargeBusyId === r.id}
                          onClick={() => handleProcessRecharge(r, "approved")}
                          className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          ✓ Approve &amp; Credit {fmtINR(r.amount_paise)}
                        </button>
                        <button
                          type="button"
                          disabled={rechargeBusyId === r.id}
                          onClick={() => handleProcessRecharge(r, "rejected")}
                          className="rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 px-3 py-2 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          ✕ Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── SUB-TAB 2: DIRECT LOBBY ACCESS GRANT ── */}
      {subTab === "grant" && (
        <form
          onSubmit={handleGrantLobbyAccess}
          className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 shadow-xs max-w-2xl"
        >
          <div>
            <h3 className="text-base font-black text-slate-900">
              🎟️ Instant Confirmed Lobby Access Override
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Give instant confirmed access &amp; unlock 3-Match IDP / Room Credentials for any player who paid via WhatsApp, cash, or failed Cashfree payment.
            </p>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-black uppercase text-slate-500">
              Select Target Lobby / Tournament
            </label>
            <select
              value={grantEventId}
              onChange={(e) => setGrantEventId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-indigo-600"
            >
              {lobbies.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} · {new Date(ev.starts_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} ({ev.filled_slots}/{ev.max_slots} slots)
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-black uppercase text-slate-500 mb-1">
                Squad / Team Name
              </label>
              <input
                type="text"
                value={grantTeamName}
                onChange={(e) => setGrantTeamName(e.target.value)}
                placeholder="e.g. Team Soul / Uprising"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-black uppercase text-slate-500 mb-1">
                Player WhatsApp (10 digits)
              </label>
              <input
                type="tel"
                value={grantWhatsapp}
                onChange={(e) => setGrantWhatsapp(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="e.g. 9876543210"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none focus:border-indigo-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-black uppercase text-slate-500 mb-1">
                Assign Slot # (Optional, 5–25)
              </label>
              <input
                type="number"
                min={5}
                max={25}
                value={grantSlotNumber}
                onChange={(e) => setGrantSlotNumber(e.target.value)}
                placeholder="Auto or 5..25"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-black uppercase text-slate-500 mb-1">
                Payment UTR (Optional)
              </label>
              <input
                type="text"
                value={grantUtr}
                onChange={(e) => setGrantUtr(e.target.value)}
                placeholder="UPI transaction ID (e.g. 542198012345)"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm font-bold text-slate-900 outline-none focus:border-indigo-600"
              />
              <p className="text-[10px] text-slate-400 mt-1">
                From the direct QR / social-media payment. Auto-generated if blank.
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-black uppercase text-slate-500 mb-1">
              Audit Note (Why Granted)
            </label>
            <input
              type="text"
              value={grantNote}
              onChange={(e) => setGrantNote(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs font-semibold text-slate-900 outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={grantBusy}
            className="w-full sm:w-auto rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3 text-xs font-black shadow-sm cursor-pointer disabled:opacity-50"
          >
            {grantBusy ? "Granting Lobby Access…" : "✓ Confirm Slot & Unlock IDP Now"}
          </button>
        </form>
      )}

      {/* ── SUB-TAB 3: WITHDRAWAL REQUESTS QUEUE ── */}
      {subTab === "withdrawals" && (
        <div className="space-y-3">
          {withdrawals.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
              No wallet withdrawal requests submitted yet.
            </div>
          ) : (
            withdrawals.map((w) => {
              const isPending = w.status === "pending";
              const isPaid = w.status === "approved" || w.status === "paid";
              return (
                <div
                  key={w.id}
                  className={`rounded-2xl border bg-white p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                    isPending ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-lg font-black font-mono text-slate-900">
                        {fmtINR(w.amount_paise)}
                      </span>
                      <span className="rounded-lg bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-xs font-black text-indigo-900">
                        UPI / Paytm: {w.upi_or_paytm}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                          isPaid
                            ? "bg-emerald-100 text-emerald-800"
                            : w.status === "rejected"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-200 text-amber-950"
                        }`}
                      >
                        {isPaid ? "PAID ✓" : w.status === "rejected" ? "REJECTED & REFUNDED" : "PENDING PAYOUT"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-semibold">
                      {w.team_name ? `Squad: ${w.team_name} · ` : ""}
                      {w.whatsapp ? `WhatsApp: +91 ${w.whatsapp} · ` : ""}
                      {w.email ? `Email: ${w.email} · ` : ""}
                      Requested {new Date(w.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </p>
                    {w.payout_utr && (
                      <p className="text-[11px] font-mono text-emerald-700 font-bold">
                        Payout UTR: {w.payout_utr}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {w.qr_image_url && (
                      <button
                        type="button"
                        onClick={() => setPreviewQr(w.qr_image_url!)}
                        className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-black text-slate-800 cursor-pointer"
                      >
                        📷 View Payment QR
                      </button>
                    )}
                    {isPending && (
                      <>
                        <input
                          type="text"
                          value={payoutUtrMap[w.id] || ""}
                          onChange={(e) => setPayoutUtrMap((p) => ({ ...p, [w.id]: e.target.value }))}
                          placeholder="Paid UTR (optional)"
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 w-36 outline-none"
                        />
                        <button
                          type="button"
                          disabled={wdBusyId === w.id}
                          onClick={() => handleProcessWithdrawal(w, "approved")}
                          className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          ✓ Mark Paid
                        </button>
                        <button
                          type="button"
                          disabled={wdBusyId === w.id}
                          onClick={() => handleProcessWithdrawal(w, "rejected")}
                          className="rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 px-3 py-2 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          ✕ Reject &amp; Refund Wallet
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── SUB-TAB 4: BAN / UNBAN REGISTRY ── */}
      {subTab === "bans" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={handleBanSubmit} className="rounded-2xl border border-red-200 bg-white p-5 space-y-3 shadow-xs">
            <h3 className="text-sm font-black text-red-900">🚫 Ban Player or Squad</h3>
            <p className="text-xs text-slate-500">
              Banned numbers, emails, or squads are blocked from placing new bookings or Cashfree payments.
            </p>
            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Identifier Type</label>
              <select
                value={banType}
                onChange={(e) => setBanType(e.target.value as "phone" | "email" | "team")}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
              >
                <option value="phone">WhatsApp / Phone Number</option>
                <option value="email">Gmail / Email</option>
                <option value="team">Team / Squad Name</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                {banType === "phone" ? "10-Digit Phone Number" : banType === "email" ? "Player Gmail" : "Team Name"}
              </label>
              <input
                type="text"
                value={banIdentifier}
                onChange={(e) => setBanIdentifier(e.target.value)}
                placeholder={banType === "phone" ? "9876543210" : banType === "email" ? "player@gmail.com" : "Squad Name"}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Ban Reason</label>
              <input
                type="text"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={banBusy}
              className="w-full rounded-xl bg-red-600 hover:bg-red-500 text-white py-2.5 text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {banBusy ? "Applying Ban…" : "🚫 Ban Immediately"}
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">Active &amp; Historical Bans ({bans.length})</h3>
            {bans.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No players or squads banned yet.</p>
            ) : (
              <div className="space-y-2">
                {bans.map((b) => (
                  <div
                    key={b.id}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                      b.is_active ? "border-red-200 bg-red-50/50" : "border-slate-200 bg-slate-50 opacity-60"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-xs text-slate-900">{b.identifier}</span>
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                          {b.identifier_type}
                        </span>
                        <span
                          className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                            b.is_active ? "bg-red-600 text-white" : "bg-slate-300 text-slate-700"
                          }`}
                        >
                          {b.is_active ? "ACTIVE BAN" : "UNBANNED"}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {b.reason || "Rule violation"} {b.banned_by ? `· by ${b.banned_by}` : ""}
                      </p>
                    </div>
                    {b.is_active && (
                      <button
                        type="button"
                        onClick={() => handleUnban(b.id)}
                        className="shrink-0 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-black cursor-pointer"
                      >
                        Unban ✓
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Manage User Wallet (+ Add / - Deduct / Seize Balance) */}
      {creditTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => handleCreditWallet(e, false)}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-black uppercase text-indigo-700">
                  Manage App Wallet · {creditTarget.playerId || creditTarget.walletKey}
                </span>
                <h4 className="text-base font-black text-slate-900">
                  {creditTarget.displayName || creditTarget.squadName || creditTarget.email || creditTarget.whatsapp}
                </h4>
                <p className="text-xs font-bold text-slate-500">
                  Current Balance: <span className="font-mono text-emerald-700">{fmtINR(creditTarget.balancePaise)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreditTarget(null)}
                className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-black cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Mode Switch: Add vs Deduct */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => {
                  setWalletMode("credit");
                  setCreditNote("Admin manual wallet credit");
                }}
                className={`py-2 rounded-lg text-xs font-black cursor-pointer transition-all ${
                  walletMode === "credit" ? "bg-emerald-600 text-white shadow-xs" : "text-slate-600"
                }`}
              >
                ➕ Add Money (Credit)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWalletMode("debit");
                  setCreditNote("Deducted due to rule violation / ban");
                }}
                className={`py-2 rounded-lg text-xs font-black cursor-pointer transition-all ${
                  walletMode === "debit" ? "bg-red-600 text-white shadow-xs" : "text-slate-600"
                }`}
              >
                ➖ Deduct / Seize (Debit)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min={1}
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(e.target.value)}
                  className={`w-full rounded-xl border border-slate-300 px-3 py-2 font-mono font-black text-sm outline-none ${
                    walletMode === "credit" ? "text-emerald-700" : "text-red-700"
                  }`}
                />
              </div>
              {walletMode === "credit" ? (
                <div>
                  <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Credit Type</label>
                  <select
                    value={creditKind}
                    onChange={(e) => setCreditKind(e.target.value as "refund_credit" | "prize_credit")}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                  >
                    <option value="refund_credit">Refund / Top-Up</option>
                    <option value="prize_credit">Prize Pool Winnings</option>
                  </select>
                </div>
              ) : (
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={creditBusy || creditTarget.balancePaise <= 0}
                    onClick={(e) => handleCreditWallet(e, true)}
                    className="w-full rounded-xl bg-red-50 border border-red-300 hover:bg-red-100 text-red-700 px-3 py-2 text-[11px] font-black cursor-pointer disabled:opacity-40"
                  >
                    🚫 Seize Full Balance ({fmtINR(creditTarget.balancePaise)})
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Reason / Note</label>
              <input
                type="text"
                value={creditNote}
                onChange={(e) => setCreditNote(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreditTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creditBusy}
                className={`rounded-xl text-white px-5 py-2 text-xs font-black cursor-pointer disabled:opacity-50 ${
                  walletMode === "credit" ? "bg-emerald-600 hover:bg-emerald-500" : "bg-red-600 hover:bg-red-500"
                }`}
              >
                {creditBusy
                  ? "Updating…"
                  : walletMode === "credit"
                  ? `+ Credit ₹${Number(creditAmount) || 0} →`
                  : `- Deduct ₹${Number(creditAmount) || 0} →`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Preview User Payment QR */}
      {previewQr && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setPreviewQr(null)}
        >
          <div className="rounded-2xl bg-white p-4 max-w-sm w-full text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <p className="text-xs font-black text-slate-900">Player Payment QR Code</p>
            <img src={previewQr} alt="Player Payment QR" className="w-full max-h-80 object-contain rounded-xl border border-slate-200" />
            <button
              type="button"
              onClick={() => setPreviewQr(null)}
              className="w-full rounded-xl bg-slate-900 text-white py-2 text-xs font-black cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
