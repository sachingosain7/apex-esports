/**
 * APK in-app update helpers.
 *
 * The installed versionCode is read from the WebView User-Agent, which Capacitor
 * appends as `UprisingEsportsApp/<versionCode>` (see capacitor.config.ts →
 * appendUserAgent). The latest version is read from `/app-version.json` hosted
 * on Vercel. When the installed build is older, NativeAppShell shows a blocking
 * update modal that opens the APK download (Android upgrades in place — no
 * uninstall needed, same package + signing key).
 */

import { ANDROID_APK_BUILD_URL } from "@/lib/config";

// The versionCode of the FIRST build that started appending the number to the
// User-Agent. Any installed APK whose UA has no number is at most this old.
export const UA_INTRODUCED_VERSION_CODE = 4;

export interface AppVersionManifest {
  latestVersionCode: number;
  latestVersionName: string;
  apkUrl: string;
  forceUpdate: boolean;
  releaseNotes: string;
}

/**
 * Returns the installed APK's versionCode by parsing the User-Agent.
 * Falls back to UA_INTRODUCED_VERSION_CODE for older builds that don't carry
 * the number (so they still get forced to update).
 */
export function getInstalledVersionCode(): number {
  if (typeof navigator === "undefined") return UA_INTRODUCED_VERSION_CODE;
  const match = navigator.userAgent.match(/UprisingEsportsApp\/(\d+)/);
  if (match) {
    const n = parseInt(match[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  // Old build (no UA number) → treat as the last pre-UA version.
  return UA_INTRODUCED_VERSION_CODE;
}

/** Fetches the latest published version manifest from Vercel. */
export async function fetchLatestManifest(
  signal?: AbortSignal
): Promise<AppVersionManifest | null> {
  try {
    const res = await fetch(`/app-version.json?t=${Date.now()}`, {
      cache: "no-store",
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<AppVersionManifest>;
    if (typeof json.latestVersionCode !== "number") return null;
    return {
      latestVersionCode: json.latestVersionCode,
      latestVersionName: json.latestVersionName || "",
      // Never leave users stuck on the update screen with no download link:
      // fall back to the official release URL if the manifest omits apkUrl.
      apkUrl: json.apkUrl || ANDROID_APK_BUILD_URL,
      forceUpdate: json.forceUpdate !== false,
      releaseNotes: json.releaseNotes || "A new version is available.",
    };
  } catch {
    return null;
  }
}

/** True when the installed build is older than the latest published one. */
export function needsUpdate(
  installedVersionCode: number,
  manifest: AppVersionManifest
): boolean {
  return installedVersionCode < manifest.latestVersionCode;
}
