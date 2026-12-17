"use client";

import { useEffect, useState } from "react";

type NetState = "online" | "offline" | "restored";

/**
 * Global connectivity indicator.
 *
 * A production app must tell the user *why* actions fail on a flaky mobile network.
 * When the device goes offline we surface a small transient pill; when it comes back we
 * briefly confirm it and re-dispatch a window "focus" event so the app's existing,
 * throttled focus-refresh handlers (home / comms / profile / my-tournaments) reload data
 * after a reconnect without duplicating refresh logic.
 */
export function NetworkStatusBanner() {
  const [state, setState] = useState<NetState>("online");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setState("offline");
    }

    let restoredTimer: ReturnType<typeof setTimeout> | null = null;

    const handleOffline = () => {
      if (restoredTimer) {
        clearTimeout(restoredTimer);
        restoredTimer = null;
      }
      setState("offline");
    };

    const handleOnline = () => {
      setState("restored");
      try {
        // Reuse the app's existing focus-based refresh handlers to reload stale data.
        window.dispatchEvent(new Event("focus"));
      } catch {}
      if (restoredTimer) clearTimeout(restoredTimer);
      restoredTimer = setTimeout(() => {
        restoredTimer = null;
        setState("online");
      }, 2500);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (restoredTimer) clearTimeout(restoredTimer);
    };
  }, []);

  if (!mounted || state === "online") return null;

  const offline = state === "offline";

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ top: "calc(env(safe-area-inset-top, 0px) + 10px)" }}
      className={`fixed left-1/2 -translate-x-1/2 z-[80] rounded-full border px-4 py-2 text-xs font-bold shadow-lg backdrop-blur-xl pointer-events-none ${
        offline
          ? "border-amber-400/40 bg-black/85 text-amber-200"
          : "border-emerald-400/40 bg-black/85 text-emerald-200"
      }`}
    >
      {offline ? "📶 No internet — check your connection" : "✅ Back online"}
    </div>
  );
}
