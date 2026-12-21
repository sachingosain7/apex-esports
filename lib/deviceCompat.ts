"use client";

import { useEffect, useState } from "react";

export type PlatformOS = "android" | "ios" | "ipados" | "macos" | "windows" | "other";
export type DeviceFormFactor = "mobile" | "tablet" | "desktop";

export interface DeviceProfile {
  os: PlatformOS;
  formFactor: DeviceFormFactor;
  isTouch: boolean;
  isNativeApp: boolean;
  isIOSLike: boolean;
  viewportWidth: number;
}

declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
    UprisingNative?: {
      setVoiceCallActive?: (active: boolean, label?: string) => void;
      enterPipMode?: () => void;
      showSystemNotification?: (
        notifId: string,
        title: string,
        body: string,
        deepLinkPath: string,
        category: string
      ) => void;
      requestNotificationPermission?: () => void;
      setNotificationIdentity?: (deviceToken: string) => void;
    };
  }
}

export function detectDeviceProfile(): DeviceProfile {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      os: "other",
      formFactor: "desktop",
      isTouch: false,
      isNativeApp: false,
      isIOSLike: false,
      viewportWidth: 1280,
    };
  }

  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const w = window.innerWidth || 1280;

  let os: PlatformOS = "other";
  if (/Android/i.test(ua)) {
    os = "android";
  } else if (/iPad/i.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1)) {
    os = "ipados";
  } else if (/iPhone|iPod/i.test(ua)) {
    os = "ios";
  } else if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    os = "macos";
  } else if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    os = "windows";
  }

  let formFactor: DeviceFormFactor = "desktop";
  if (w < 640) {
    formFactor = "mobile";
  } else if (w < 1024 || os === "ipados") {
    formFactor = "tablet";
  } else {
    formFactor = "desktop";
  }

  const isTouch = maxTouchPoints > 0 || "ontouchstart" in window;
  let previewFlag = false;
  try {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("native") === "1") {
      sessionStorage.setItem("upr_native_mode", "1");
      previewFlag = true;
    } else if (sp.get("native") === "0") {
      sessionStorage.removeItem("upr_native_mode");
      previewFlag = false;
    } else if (sessionStorage.getItem("upr_native_mode") === "1") {
      previewFlag = true;
    }
  } catch {}

  const isNativeApp = Boolean(
    window.Capacitor?.isNativePlatform?.() ||
      window.UprisingNative ||
      /UprisingEsportsApp/i.test(ua) ||
      document.documentElement?.getAttribute("data-native") === "true" ||
      previewFlag
  );
  const isIOSLike = os === "ios" || os === "ipados";

  return {
    os,
    formFactor,
    isTouch,
    isNativeApp,
    isIOSLike,
    viewportWidth: w,
  };
}

export function useDeviceProfile(): DeviceProfile {
  const [profile, setProfile] = useState<DeviceProfile>(() => ({
    os: "other",
    formFactor: "desktop",
    isTouch: false,
    isNativeApp: false,
    isIOSLike: false,
    viewportWidth: 1280,
  }));

  useEffect(() => {
    const sync = () => {
      const next = detectDeviceProfile();
      setProfile(next);
      if (typeof document !== "undefined") {
        const root = document.documentElement;
        root.setAttribute("data-os", next.os);
        root.setAttribute("data-device", next.formFactor);
        root.setAttribute("data-native", next.isNativeApp ? "true" : "false");
      }
    };

    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  return profile;
}

/**
 * Notifies the native Android Capacitor wrapper (MainActivity) when a voice call starts/ends
 * so it can start/stop the Microphone Foreground Service and enable Picture-in-Picture over other apps.
 */
export function notifyNativeVoiceState(active: boolean, label?: string) {
  if (typeof window === "undefined") return;
  try {
    window.UprisingNative?.setVoiceCallActive?.(active, label || "Uprising Lobby Voice");
  } catch {}
}
