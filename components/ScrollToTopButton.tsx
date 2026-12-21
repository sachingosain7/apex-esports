"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useDeviceProfile } from "@/lib/deviceCompat";

/**
 * Floating circular Back-to-Top ("↑") control that appears after scrolling
 * down long feeds, wallet lists, points tables, or admin queues.
 * Automatically stays clear of the native bottom tab bar and AI Support pill.
 */
export function ScrollToTopButton() {
  const pathname = usePathname() || "/";
  const device = useDeviceProfile();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 360);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Comms fills the viewport cleanly without outer page scroll
  if (!visible || pathname.startsWith("/comms")) {
    return null;
  }

  const isAdmin = pathname.startsWith("/admin");

  const positionStyle: React.CSSProperties = isAdmin
    ? { bottom: "1.25rem", right: "1.25rem" }
    : device.isNativeApp
    ? { bottom: "calc(146px + env(safe-area-inset-bottom))", right: "0.85rem" }
    : { bottom: "4.85rem", right: "0.85rem" };

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      style={positionStyle}
      aria-label="Scroll back to top"
      title="Back to top"
      className={`fixed z-40 w-10 h-10 rounded-full border shadow-xl flex items-center justify-center transition-all active:scale-90 cursor-pointer animate-in fade-in duration-150 ${
        isAdmin
          ? "bg-white hover:bg-slate-100 border-slate-300 text-slate-900"
          : "bg-[#0E1730]/95 hover:bg-[#17254D] border-amber-400/45 text-[#FFB800] backdrop-blur-md"
      }`}
    >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.6} viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
      </svg>
    </button>
  );
}
