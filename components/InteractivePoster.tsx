"use client";

import { useRef, useState } from "react";

interface InteractivePosterProps {
  src: string;
  alt: string;
  title?: string;
  badgeText?: string;
  onOpenLightbox?: () => void;
  className?: string;
  imgClassName?: string;
}

/**
 * InteractivePoster
 * - Desktop: hovering lifts & zooms the poster cleanly with a glint indicator; clicking opens full view.
 * - Mobile: tight/long-press (~260ms) triggers tactile squeeze + haptic pulse + pops the poster out
 *   large without opening the browser context menu; normal tap opens full lightbox cleanly.
 */
export function InteractivePoster({
  src,
  alt,
  title,
  badgeText = "🔍 Hover / Hold to Pop Out",
  onOpenLightbox,
  className = "",
  imgClassName = "",
}: InteractivePosterProps) {
  const [pressing, setPressing] = useState(false);
  const [poppedOut, setPoppedOut] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  const clearPress = () => {
    setPressing(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressedRef.current = false;
    setPressing(true);

    timerRef.current = setTimeout(() => {
      longPressedRef.current = true;
      setPressing(false);
      setPoppedOut(true);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(18);
        } catch {}
      }
    }, 260);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - touchStartRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartRef.current.y);
    if (dx > 10 || dy > 10) {
      clearPress();
    }
  };

  const handleTouchEnd = () => {
    clearPress();
  };

  const handleClick = (e: React.MouseEvent) => {
    if (longPressedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      longPressedRef.current = false;
      return;
    }
    if (onOpenLightbox) {
      onOpenLightbox();
    } else {
      setPoppedOut(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onContextMenu={(e) => {
          e.preventDefault();
        }}
        className={`upr-poster-frame group relative overflow-hidden cursor-pointer block text-left select-none ${
          pressing ? "upr-poster-pressing" : ""
        } ${className}`}
        title={title ? `${title} — Click or press & hold to pop out` : "Click or press & hold to enlarge"}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={`w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.06] ${imgClassName}`}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/15 pointer-events-none transition-opacity duration-200 group-hover:opacity-90" />
        <span className="absolute bottom-2 right-2 px-2.5 py-1 rounded-lg bg-black/75 group-hover:bg-[#FFB800] group-hover:text-slate-950 text-white text-[10px] font-bold backdrop-blur-xs border border-white/20 transition-all duration-200 group-hover:scale-105 shadow-sm">
          {badgeText}
        </span>
      </button>

      {/* Peek & Pop Full-Resolution Poster Overlay */}
      {poppedOut && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/88 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPoppedOut(false)}
        >
          <div
            className="upr-pop-overlay relative max-w-3xl w-full rounded-3xl bg-[#0A1128] border-2 border-[#FFB800]/60 p-2.5 sm:p-4 shadow-2xl shadow-amber-500/20 space-y-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FFB800] text-slate-950 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shrink-0">
                  ⚡ Enlarged View
                </span>
                {title && (
                  <p className="text-xs sm:text-sm font-black text-white truncate">{title}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPoppedOut(false)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white font-black flex items-center justify-center cursor-pointer shrink-0 transition-transform hover:scale-110 active:scale-95"
                aria-label="Close enlarged poster"
              >
                ✕
              </button>
            </div>

            <div className="rounded-2xl overflow-hidden bg-slate-950 border border-white/10 flex items-center justify-center">
              <img
                src={src}
                alt={alt}
                className="w-full h-auto max-h-[78vh] object-contain rounded-xl"
              />
            </div>

            <p className="text-center text-[11px] text-slate-400 font-semibold">
              Tap anywhere outside or ✕ to close
            </p>
          </div>
        </div>
      )}
    </>
  );
}
