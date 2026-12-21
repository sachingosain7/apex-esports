"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    __uprMotionFailsafe?: ReturnType<typeof setTimeout>;
  }
}

/**
 * Dependency-free motion layer, mounted once in the root layout.
 *
 * Design rules:
 * - Strictly additive: it only *adds* a class (`upr-in`) to elements that opt in
 *   via `data-reveal` / `data-countup`. It never sets colours, sizes or layout.
 * - Fail-safe: if `html[data-motion="on"]` is absent (JS disabled, reduced-motion,
 *   or NEXT_PUBLIC_MOTION=off) this is a complete no-op and all content stays visible.
 *   The hidden state lives in CSS under that same attribute, so motion can never
 *   hide content that it fails to reveal.
 * - Cost: one IntersectionObserver, one MutationObserver (for async lobby lists),
 *   one passive scroll listener driving a rAF-throttled progress rail.
 */
export default function MotionLayer() {
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    // The layer mounted, so disarm the inline "never leave content hidden" timer.
    if (window.__uprMotionFailsafe) {
      clearTimeout(window.__uprMotionFailsafe);
      window.__uprMotionFailsafe = undefined;
    }

    if (document.documentElement.getAttribute("data-motion") !== "on") return;

    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ── Scroll-progress rail ───────────────────────────────────────────────
    let barRaf = 0;
    const updateBar = () => {
      const el = barRef.current;
      if (!el) return;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      const ratio = max > 0 ? doc.scrollTop / max : 0;
      const clamped = Math.min(1, Math.max(0, ratio));
      el.style.transform = `scaleX(${clamped})`;
      el.style.opacity = clamped > 0.005 ? "1" : "0";
    };
    const onScroll = () => {
      if (barRaf) return;
      barRaf = window.requestAnimationFrame(() => {
        barRaf = 0;
        updateBar();
      });
    };

    if (!reduce) {
      updateBar();
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll, { passive: true });
    }

    // ── Reveal + count-up ──────────────────────────────────────────────────
    const counted = new WeakSet<HTMLElement>();

    const startCountUp = (el: HTMLElement) => {
      if (counted.has(el)) return;
      counted.add(el);
      const target = Number(el.getAttribute("data-countup") || "0");
      const suffix = el.getAttribute("data-countup-suffix") || "";
      if (!Number.isFinite(target)) return;

      const duration = 900;
      const t0 = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / duration);
        const eased = 1 - Math.pow(1 - p, 3); // ease-out cubic
        const value = Math.round(target * eased);
        el.textContent = `${value.toLocaleString("en-IN")}${suffix}`;
        if (p < 1) {
          window.requestAnimationFrame(tick);
        } else {
          // Converge on the freshest attribute value in case React re-rendered
          // the count mid-animation (realtime refresh) — never leave a stale number.
          const latest = Number(el.getAttribute("data-countup"));
          const settled = Number.isFinite(latest) ? latest : target;
          el.textContent = `${settled.toLocaleString("en-IN")}${suffix}`;
        }
      };
      window.requestAnimationFrame(tick);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          io.unobserve(el);
          if (el.hasAttribute("data-countup")) startCountUp(el);
          el.classList.add("upr-in");
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
    );

    const scan = () => {
      document
        .querySelectorAll<HTMLElement>("[data-reveal], [data-countup]")
        .forEach((el) => {
          if (el.classList.contains("upr-in") || counted.has(el)) return;
          io.observe(el);
        });
    };
    scan();

    // ── Card tilt + moving spotlight border (desktop, fine pointer only) ───
    // Only children the card opts into via `data-tilt`. Never runs on touch or
    // reduced-motion, and the resting transform is never touched, so the existing
    // `.upr-pop-card` hover lift is preserved exactly.
    const canTilt =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    let tiltEl: HTMLElement | null = null;
    let tiltRaf = 0;
    const pointer = { x: 0, y: 0 };

    const clearTilt = () => {
      if (tiltEl) {
        tiltEl.classList.remove("upr-tilting");
        tiltEl = null;
      }
    };

    const applyTilt = () => {
      tiltRaf = 0;
      const el = tiltEl;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const px = Math.min(1, Math.max(0, (pointer.x - rect.left) / rect.width));
      const py = Math.min(1, Math.max(0, (pointer.y - rect.top) / rect.height));
      el.style.setProperty("--upr-ry", `${(px - 0.5) * 6}deg`);
      el.style.setProperty("--upr-rx", `${(0.5 - py) * 6}deg`);
      el.style.setProperty("--upr-mx", `${px * 100}%`);
      el.style.setProperty("--upr-my", `${py * 100}%`);
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      const target = e.target as Element | null;
      const el = (target?.closest?.("[data-tilt]") as HTMLElement | null) ?? null;
      if (el !== tiltEl) {
        clearTilt();
        tiltEl = el;
        if (el) el.classList.add("upr-tilting");
      }
      if (tiltEl && !tiltRaf) tiltRaf = window.requestAnimationFrame(applyTilt);
    };

    if (canTilt && !reduce) {
      document.addEventListener("pointermove", onPointerMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", clearTilt);
    }

    // Lobby lists, modals and results render asynchronously — catch late nodes.
    let moRaf = 0;
    const mo = new MutationObserver(() => {
      if (moRaf) return;
      moRaf = window.requestAnimationFrame(() => {
        moRaf = 0;
        scan();
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      io.disconnect();
      mo.disconnect();
      if (barRaf) window.cancelAnimationFrame(barRaf);
      if (moRaf) window.cancelAnimationFrame(moRaf);
      if (tiltRaf) window.cancelAnimationFrame(tiltRaf);
      clearTilt();
      document.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", clearTilt);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return <div ref={barRef} className="upr-progress" aria-hidden="true" />;
}
