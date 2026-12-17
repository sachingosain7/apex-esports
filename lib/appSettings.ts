"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { compressChatImage } from "@/lib/lobbyComms";
import { UPI_ID as DEFAULT_UPI_ID } from "@/lib/config";

// ─────────────────────────────────────────────────────────────────────────────
// App-wide payment settings (Payment QR image + UPI ID).
//
// The admin can upload a new QR from the Command Center without a code change.
// Persisted cross-device in the `app_settings` table (key = "payment"); the
// public read policy lets every player fetch the current QR. A localStorage
// mirror makes it work instantly on the admin's/player's device and as a
// fallback before `supabase_app_settings.sql` has been applied.
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_PAYMENT_QR_URL = "/payment-qr.png";
export const PAYMENT_SETTINGS_KEY = "payment";
const LOCAL_CACHE_KEY = "apex_payment_settings_v1";

export type PaymentSettings = {
  qrUrl: string;
  upiId: string;
  updatedAt: string | null;
};

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  qrUrl: DEFAULT_PAYMENT_QR_URL,
  upiId: DEFAULT_UPI_ID,
  updatedAt: null,
};

function normalize(raw: unknown): PaymentSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const qrUrl = typeof o.qrUrl === "string" ? o.qrUrl.trim() : "";
  const upiId = typeof o.upiId === "string" ? o.upiId.trim() : "";
  if (!qrUrl && !upiId) return null;
  return {
    qrUrl: qrUrl || DEFAULT_PAYMENT_QR_URL,
    upiId: upiId || DEFAULT_UPI_ID,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : null,
  };
}

export function loadLocalPaymentSettings(): PaymentSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch {}
  return null;
}

function saveLocalPaymentSettings(s: PaymentSettings) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(s));
  } catch {}
}

/**
 * Compresses and uploads a Payment QR image to Supabase Storage, falling back
 * cleanly to a compressed DataURL if the upload fails.
 */
export async function uploadPaymentQrImage(file: File): Promise<string> {
  const { dataUrl, blob } = await compressChatImage(file, 900, 0.92);
  try {
    const fileName = `payment/qr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { data, error } = await supabase.storage
      .from("lobby-chat-media")
      .upload(fileName, blob, { contentType: "image/jpeg", upsert: false });
    if (!error && data?.path) {
      const { data: pub } = supabase.storage.from("lobby-chat-media").getPublicUrl(data.path);
      if (pub?.publicUrl) return pub.publicUrl;
    }
  } catch {}
  return dataUrl;
}

export async function fetchPaymentSettings(): Promise<PaymentSettings> {
  // 1. Supabase (cross-device source of truth)
  try {
    const { data, error } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", PAYMENT_SETTINGS_KEY)
      .maybeSingle();
    if (!error && data && (data as { value?: unknown }).value) {
      const n = normalize((data as { value: unknown }).value);
      if (n) {
        saveLocalPaymentSettings(n);
        return n;
      }
    }
  } catch {}

  // 2. Local cache
  const local = loadLocalPaymentSettings();
  if (local) return local;

  // 3. Built-in defaults
  return DEFAULT_PAYMENT_SETTINGS;
}

export async function savePaymentSettings(input: {
  qrUrl: string;
  upiId: string;
}): Promise<{ ok: boolean; error?: string; savedToCloud: boolean }> {
  const next: PaymentSettings = {
    qrUrl: input.qrUrl.trim() || DEFAULT_PAYMENT_QR_URL,
    upiId: input.upiId.trim() || DEFAULT_UPI_ID,
    updatedAt: new Date().toISOString(),
  };
  saveLocalPaymentSettings(next);

  try {
    const { error } = await supabase
      .from("app_settings")
      .upsert(
        { key: PAYMENT_SETTINGS_KEY, value: next, updated_at: next.updatedAt },
        { onConflict: "key" }
      );
    if (!error) {
      try {
        window.dispatchEvent(new Event("storage"));
      } catch {}
      return { ok: true, savedToCloud: true };
    }
    return { ok: true, error: error.message, savedToCloud: false };
  } catch (e) {
    return {
      ok: true,
      error: e instanceof Error ? e.message : "sync failed",
      savedToCloud: false,
    };
  }
}

/**
 * Client hook returning the live payment settings, refreshed on focus / cross-tab
 * storage events so an admin's change is picked up without an app restart.
 */
export function usePaymentSettings(): PaymentSettings {
  const [settings, setSettings] = useState<PaymentSettings>(DEFAULT_PAYMENT_SETTINGS);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchPaymentSettings().then((s) => {
        if (alive) setSettings(s);
      });
    };
    load();
    window.addEventListener("storage", load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener("storage", load);
      window.removeEventListener("focus", load);
    };
  }, []);

  return settings;
}
