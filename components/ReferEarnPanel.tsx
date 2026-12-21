"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * "Refer & Earn" — the player-facing referral hub.
 *
 * Shows the player's shareable invite link + code, their non-withdrawable bonus
 * balance (spendable as a 2.5% discount on entry fees), and how many friends
 * they've invited. Data comes from /api/referral (Bearer-authenticated), so a
 * player only ever sees their own referral data.
 */

type ReferralData = {
  code: string | null;
  shareUrl: string | null;
  bonusPaise: number;
  earnedPaise: number;
  spentPaise: number;
  qualifiedCount: number;
  invites: { joinedAt: string; qualified: boolean }[];
};

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

const PER_REFERRAL_PAISE = 500; // ₹5 — keep in sync with supabase_referrals.sql

export function ReferEarnPanel({ showToast }: { showToast?: (m: string, t: "success" | "error") => void }) {
  const [data, setData] = useState<ReferralData | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    try {
      // Session lookup first so the first setState below is never synchronous
      // with the effect body that calls this.
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) {
        if (mountedRef.current) setData(null);
        return;
      }
      const res = await fetch("/api/referral", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = (await res.json()) as { success?: boolean } & Partial<ReferralData>;
      if (!mountedRef.current) return;
      if (json?.success) {
        setData({
          code: json.code ?? null,
          shareUrl: json.shareUrl ?? null,
          bonusPaise: json.bonusPaise ?? 0,
          earnedPaise: json.earnedPaise ?? 0,
          spentPaise: json.spentPaise ?? 0,
          qualifiedCount: json.qualifiedCount ?? 0,
          invites: Array.isArray(json.invites) ? json.invites : [],
        });
      } else {
        setData(null);
      }
    } catch {
      if (mountedRef.current) setData(null);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const handleCopy = async () => {
    if (!data?.shareUrl) return;
    try {
      await navigator.clipboard.writeText(data.shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      showToast?.("Invite link copied!", "success");
    } catch {
      showToast?.("Couldn't copy — long-press the link to copy.", "error");
    }
  };

  const shareText = data?.shareUrl
    ? encodeURIComponent(
        `🎮 Join Uprising Esports — daily BGMI scrims with real cash prizes!\nUse my link to sign up: ${data.shareUrl}`
      )
    : "";

  if (loading) {
    return <div className="h-40 rounded-2xl border border-slate-200 bg-slate-50 animate-pulse" />;
  }

  // Signed out — referrals need an account, so show nothing extra.
  if (!data || !data.code) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-black text-slate-900">🎁 Refer &amp; Earn</h3>
        <p className="mt-1 text-xs text-slate-500">
          Sign in to get your personal invite link and start earning bonus credit.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">🎁 Refer &amp; Earn</h3>
          <p className="mt-1 text-xs text-slate-600 max-w-md">
            Invite a friend. When they book their <strong>first slot</strong>, you earn{" "}
            <strong>{inr(PER_REFERRAL_PAISE)} bonus</strong> — spendable as a{" "}
            <strong>2.5% discount</strong> on your own entry fees.
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] font-black uppercase tracking-wider text-amber-700">Bonus balance</p>
          <p className="text-2xl font-black text-amber-700">{inr(data.bonusPaise)}</p>
        </div>
      </div>

      {/* Invite link */}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Your invite link</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="flex-1 truncate rounded-lg bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700">
            {data.shareUrl}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="shrink-0 rounded-lg bg-slate-900 px-3 py-2 text-xs font-black text-white hover:bg-slate-700 transition-colors"
          >
            {copied ? "Copied ✓" : "Copy"}
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          Your code: <span className="font-black text-slate-800">{data.code}</span>
        </p>
      </div>

      {/* Share */}
      <div className="flex flex-wrap gap-2">
        <a
          href={`https://wa.me/?text=${shareText}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-black text-black hover:bg-[#20bd5a] transition-colors"
        >
          Share on WhatsApp
        </a>
        <a
          href={`https://twitter.com/intent/tweet?text=${shareText}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-black text-slate-800 hover:bg-slate-50 transition-colors"
        >
          Share on X
        </a>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <p className="text-lg font-black text-slate-900">{data.invites.length}</p>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Invites</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <p className="text-lg font-black text-slate-900">{data.qualifiedCount}</p>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Booked</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <p className="text-lg font-black text-emerald-600">{inr(data.earnedPaise)}</p>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Earned</p>
        </div>
      </div>

      {data.earnedPaise > 0 && (
        <p className="text-[11px] text-slate-500">
          Bonus used so far: <span className="font-bold text-slate-700">{inr(data.spentPaise)}</span>. Bonus never
          expires and can&apos;t be withdrawn — it only discounts your entry fees.
        </p>
      )}
    </section>
  );
}
