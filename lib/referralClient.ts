"use client";

import { supabase } from "@/lib/supabase";

/**
 * Client-side referral capture + claim.
 *
 * A `/login?ref=CODE` (or any page) link drops the code into localStorage. Once
 * the visitor is authenticated we POST it to /api/referral, which records the
 * referral server-side. Storing the code first means it survives the email
 * verification round-trip (the user may sign up and only be confirmed later).
 */

const REF_STORAGE_KEY = "uprising_ref_code";

export function captureReferralFromUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(window.location.search);
    const ref = (params.get("ref") || "").trim();
    if (ref) localStorage.setItem(REF_STORAGE_KEY, ref);
  } catch {
    // storage blocked — ignore
  }
}

export function getStoredReferralCode(): string {
  if (typeof window === "undefined") return "";
  try {
    return (localStorage.getItem(REF_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

/**
 * Claims the stored referral code for the currently signed-in user. Safe to call
 * often — the server ignores repeats and terminal failures, and we only clear the
 * stored code once the outcome is final.
 */
export async function claimStoredReferral(): Promise<void> {
  const code = getStoredReferralCode();
  if (!code) return;
  try {
    const { data: sessionRes } = await supabase.auth.getSession();
    const token = sessionRes.session?.access_token;
    if (!token) return;

    const res = await fetch("/api/referral", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; reason?: string };

    const terminal =
      json?.success ||
      json?.reason === "already_claimed" ||
      json?.reason === "self_referral" ||
      json?.reason === "invalid_code";
    if (terminal) {
      try {
        localStorage.removeItem(REF_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  } catch {
    // Network hiccup — keep the code and retry on the next authenticated load.
  }
}
