"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ANDROID_APK_BUILD_URL,
  ORG_NAME,
  SITE_URL,
  SOCIAL_DISCORD_URL,
  SOCIAL_FACEBOOK_URL,
  SOCIAL_INSTAGRAM_URL,
  SOCIAL_LINKTREE_URL,
  SOCIAL_YOUTUBE_URL,
} from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export default function DownloadAppPage() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2200);
    });
  };

  const links = [
    {
      key: "website",
      label: "Official Website Link",
      badge: "Web · iOS · Mac · PC",
      url: SITE_URL,
      desc: "Share with players using Safari, Chrome, Desktop, or iPad.",
    },
    {
      key: "app",
      label: "Dedicated Android App Link (.APK)",
      badge: "Android Mobile App",
      url: `${SITE_URL}/download-app`,
      desc: "Separate dedicated link for BGMI players installing the Uprising Esports Android APK.",
    },
    {
      key: "discord",
      label: "Live Match Discord & Voice Chat Link",
      badge: "Chat · Private Host DM · Voice",
      url: `${SITE_URL}/comms`,
      desc: "Direct link for verified slot buyers to join #general-chat, Private Host DM, and live Voice Lounge.",
    },
    {
      key: "linktree",
      label: "Official Social Hub (Linktree)",
      badge: "IG · YouTube · FB · Discord",
      url: SOCIAL_LINKTREE_URL,
      desc: "All Uprising Esports social accounts in one place: Instagram, YouTube #1, Facebook, and Community Discord.",
    },
    {
      key: "instagram",
      label: "Instagram (@uprisingesports.vercel.apps)",
      badge: "Daily Reels · Comment SCRIM",
      url: SOCIAL_INSTAGRAM_URL,
      desc: "Daily scrim reels, highlights, and instant DM slot booking support.",
    },
    {
      key: "youtube",
      label: "YouTube (Uprising Esports #1)",
      badge: "Shorts · Zone Guides",
      url: SOCIAL_YOUTUBE_URL,
      desc: "Subscribe for BGMI scrim Shorts, zone breakdowns, and tournament highlights.",
    },
    {
      key: "facebook",
      label: "Facebook (Uprising Esports)",
      badge: "Posters · Community",
      url: SOCIAL_FACEBOOK_URL,
      desc: "Official tournament posters and daily scrim lobby announcements.",
    },
    {
      key: "discord-community",
      label: "Community Discord Server",
      badge: "Announcements · Squads",
      url: SOCIAL_DISCORD_URL,
      desc: "Official Uprising Esports community server invite for squads and alerts.",
    },
  ];

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/download-app" />

      <section className="upr-mesh-hero text-white py-10 sm:py-16 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-300">
              <span>📱</span>
              <span>Official Android App (.APK)</span>
            </span>
            <h1 className="upr-fluid-h1 font-black text-white">
              Get the {ORG_NAME} Android App
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Built for BGMI mobile players: zero text overlap, native Picture-in-Picture voice
              floating over BGMI &amp; WhatsApp, and background voice continuity until you tap End.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-2">
              <a
                href={ANDROID_APK_BUILD_URL}
                className="upr-shine rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-5 py-3 text-xs sm:text-sm shadow-lg shadow-amber-500/20 inline-flex items-center gap-2"
              >
                <span>⬇️</span>
                <span>Download Uprising-Esports.apk</span>
              </a>
              <Link
                href="/comms"
                className="upr-shine rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white font-black px-5 py-3 text-xs sm:text-sm inline-flex items-center gap-2"
              >
                <span>🎙️</span>
                <span>Open Lobby Discord &amp; Voice</span>
              </Link>
            </div>
          </div>

          <img
            src="/uprising-logo.jpg"
            alt={`${ORG_NAME} App Icon`}
            className="upr-logo-motion w-24 h-24 sm:w-28 sm:h-28 rounded-3xl object-cover border-2 border-[#FFB800]/60 shadow-2xl shrink-0"
          />
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-6">
          {/* App Advantages */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 space-y-2 shadow-sm">
              <span className="text-2xl">🪟</span>
              <h2 className="text-sm font-black text-slate-900">Floating Over BGMI &amp; WhatsApp</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Android Picture-in-Picture keeps your live Lobby Voice window visible and audio active while switching apps.
              </p>
            </div>
            <div className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 space-y-2 shadow-sm">
              <span className="text-2xl">🎙️</span>
              <h2 className="text-sm font-black text-slate-900">No Call Drop on Screen Switch</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Dedicated Android Foreground Microphone Service keeps voice connected cleanly until you tap End Call.
              </p>
            </div>
            <div className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 space-y-2 shadow-sm">
              <span className="text-2xl">⚡</span>
              <h2 className="text-sm font-black text-slate-900">Quick UPI, IDP &amp; Discord</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                1-tap lobby selection, PhonePe/GPay UPI intent, live Slot # allocation, and match chat in one app.
              </p>
            </div>
          </div>

          {/* Separate Share Links (Website vs App vs Discord) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
            <div>
              <h2 className="text-lg font-black text-slate-900">
                Official Invite &amp; Platform Links (Copy &amp; Share)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Separate links for your Website, Dedicated Android App, and Match Discord Voice Hub.
              </p>
            </div>

            <div className="space-y-3">
              {links.map((item) => (
                <div
                  key={item.key}
                  className="upr-pop-subcard rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs sm:text-sm font-black text-slate-900">
                        {item.label}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                        {item.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">{item.desc}</p>
                    <p className="text-xs font-mono font-bold text-blue-700 break-all pt-0.5">
                      {item.url}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.key, item.url)}
                    className="shrink-0 rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2 text-xs cursor-pointer transition-colors"
                  >
                    {copiedKey === item.key ? "✓ Copied!" : "📋 Copy Link"}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* How to Install on Android + iPhone Home Screen Tip */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3 text-xs sm:text-sm text-slate-600">
            <h2 className="text-base sm:text-lg font-black text-slate-900">
              How Players Install in 30 Seconds
            </h2>
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                <strong>Android (.APK):</strong> Tap{" "}
                <a
                  href={ANDROID_APK_BUILD_URL}
                  className="text-blue-600 font-bold underline"
                >
                  Download Uprising-Esports.apk
                </a>{" "}
                above → open the downloaded <strong>Uprising-Esports.apk</strong> file → tap <strong>Install</strong> (allow &ldquo;Install unknown apps&rdquo; from Chrome once if prompted).
              </li>
              <li>
                <strong>iPhone / iPad (iOS):</strong> Open <strong>{SITE_URL}</strong> in Safari → tap the <strong>Share</strong> icon → tap <strong>Add to Home Screen</strong> for full-screen app mode!
              </li>
            </ol>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
