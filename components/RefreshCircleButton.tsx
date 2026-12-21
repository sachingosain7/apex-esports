"use client";

import React, { useState } from "react";

interface RefreshCircleButtonProps {
  onRefresh: () => void | Promise<unknown>;
  loading?: boolean;
  tone?: "light" | "dark" | "gold";
  size?: "sm" | "md";
  title?: string;
  className?: string;
}

/**
 * Small circular in-place refresh button (no full page reload) so players
 * and admins can pull fresh scores, IDPs, slots, and payments immediately.
 */
export function RefreshCircleButton({
  onRefresh,
  loading = false,
  tone = "light",
  size = "sm",
  title = "Refresh data",
  className = "",
}: RefreshCircleButtonProps) {
  const [localSpin, setLocalSpin] = useState(false);
  const spinning = loading || localSpin;

  const sizeCls = size === "md" ? "w-9 h-9" : "w-8 h-8";
  const iconCls = size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";

  const toneCls =
    tone === "dark"
      ? "bg-white/10 hover:bg-white/20 border-white/20 text-white"
      : tone === "gold"
      ? "bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950"
      : "bg-white hover:bg-slate-100 border-slate-300 text-slate-700 shadow-2xs";

  const handleClick = async () => {
    if (spinning) return;
    setLocalSpin(true);
    try {
      await Promise.resolve(onRefresh());
    } finally {
      window.setTimeout(() => setLocalSpin(false), 450);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={spinning}
      title={title}
      aria-label={title}
      className={`${sizeCls} rounded-full border flex items-center justify-center shrink-0 transition-all active:scale-90 disabled:opacity-70 cursor-pointer ${toneCls} ${className}`}
    >
      <svg
        className={`${iconCls} ${spinning ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.3}
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
        />
      </svg>
    </button>
  );
}
