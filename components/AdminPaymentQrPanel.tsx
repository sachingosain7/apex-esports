"use client";

import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_PAYMENT_QR_URL,
  fetchPaymentSettings,
  loadLocalPaymentSettings,
  savePaymentSettings,
  uploadPaymentQrImage,
} from "@/lib/appSettings";

interface AdminPaymentQrPanelProps {
  showToast: (message: string, type: "success" | "error") => void;
}

export function AdminPaymentQrPanel({ showToast }: AdminPaymentQrPanelProps) {
  const [qrUrl, setQrUrl] = useState<string>(DEFAULT_PAYMENT_QR_URL);
  const [upiId, setUpiId] = useState<string>("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [cloudSynced, setCloudSynced] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const cached = loadLocalPaymentSettings();
    if (cached) {
      setQrUrl(cached.qrUrl);
      setUpiId(cached.upiId);
    }
    fetchPaymentSettings().then((s) => {
      setQrUrl(s.qrUrl);
      setUpiId(s.upiId);
      setLoaded(true);
    });
  }, []);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      showToast("QR image must be under 8MB", "error");
      return;
    }
    setUploading(true);
    try {
      const url = await uploadPaymentQrImage(file);
      setQrUrl(url);
      showToast("🖼️ New QR loaded! Tap Save to publish it to all players.", "success");
    } catch {
      showToast("Could not process that image. Please try another file.", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleSave = async () => {
    if (!/^[\w.\-]{2,}@[\w.\-]{2,}$/.test(upiId.trim())) {
      showToast("Enter a valid UPI ID, e.g. name@bank", "error");
      return;
    }
    setSaving(true);
    const res = await savePaymentSettings({ qrUrl, upiId });
    setSaving(false);
    setCloudSynced(res.savedToCloud);
    if (res.savedToCloud) {
      showToast("✅ Payment QR & UPI ID updated for all players!", "success");
    } else {
      showToast("Saved on this device. Run supabase_app_settings.sql to sync to all players.", "error");
    }
  };

  const handleReset = () => {
    setQrUrl(DEFAULT_PAYMENT_QR_URL);
    showToast("Default QR restored in the preview. Tap Save to apply.", "success");
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900">Payment QR &amp; Settings</h2>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Change the official UPI payment QR shown at checkout and wallet top-up — no code change
          needed. Update this whenever you switch payment apps.
        </p>
      </div>

      {cloudSynced === false && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
          <p className="font-black">⚠️ Cloud sync not enabled yet</p>
          <p>
            Your change is live only on this device. Run{" "}
            <span className="font-mono font-bold">supabase_app_settings.sql</span> in the Supabase
            SQL Editor (once) so every player sees the new QR.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5">
        {/* Preview */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-sm">
          <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">
            Current QR Preview
          </p>
          <div className="flex items-center justify-center rounded-xl border-2 border-slate-900/10 bg-white p-3">
            {qrUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrUrl}
                alt="Payment QR preview"
                className="w-44 h-44 object-contain rounded-lg bg-white"
              />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-slate-300 text-xs">
                No QR
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-500 text-center font-mono break-all">
            {upiId || "—"}
          </p>
        </div>

        {/* Controls */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5 shadow-sm">
          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">
              Upload / Replace Payment QR
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-black px-4 py-2.5 text-xs cursor-pointer"
              >
                {uploading ? "Processing…" : "📤 Choose QR Image"}
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold px-4 py-2.5 text-xs cursor-pointer"
              >
                ↺ Use Default QR
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Use a clear, square QR image (PNG/JPG). It is auto-compressed and hosted securely.
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">
              UPI ID (VPA) shown to players
            </label>
            <input
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value.trim())}
              placeholder="e.g. 7678539690@yespop"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-blue-500"
            />
            <p className="text-[11px] text-slate-500">
              Must match the UPI ID inside your QR image.
            </p>
          </div>

          <button
            type="button"
            disabled={saving || uploading || !loaded}
            onClick={handleSave}
            className="w-full sm:w-auto rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black px-6 py-3 text-sm cursor-pointer"
          >
            {saving ? "Saving…" : "💾 Save & Publish to All Players"}
          </button>
        </div>
      </div>
    </div>
  );
}
