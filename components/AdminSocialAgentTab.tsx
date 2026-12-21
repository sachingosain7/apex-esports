"use client";

import { useState } from "react";
import { authFetch } from "@/lib/authFetch";
import { resolveGeminiKey } from "@/lib/gemini";
import { SITE_URL, ANDROID_APP_PAGE } from "@/lib/config";
import type { GeneratedSocialPack, SocialChannelSurface, SocialContentKind } from "@/lib/socialAgent";

const PRESET_ANGLES = [
  "Why Uprising Esports 18-team lobbies have ZERO end-zone lag vs overcrowded Discord scrims",
  "How to book a ₹30 BGMI scrim slot in 30 seconds (Matches start 24 December!)",
  "No more Discord bot bugs or late IDPs: Instant 3-Match IDP in Gmail & Android App",
  "Someone stole your slot? Kick intruders live via Uprising Discord Voice Lounge",
  "Underdog squad? Grind ₹30 daily scrims, climb BGIS points table & withdraw prize to UPI",
];

export function AdminSocialAgentTab({
  showToast,
}: {
  showToast: (message: string, type: "success" | "error") => void;
}) {
  const [subTab, setSubTab] = useState<"studio" | "automation" | "connect">("studio");

  // Studio state
  const [kind, setKind] = useState<SocialContentKind>("instagram_reel");
  const [angle, setAngle] = useState(PRESET_ANGLES[0]);
  const [competitorFocus, setCompetitorFocus] = useState("Discord T3/T2 Scrims & WhatsApp Scrims");
  const [language, setLanguage] = useState<"hinglish" | "english" | "hindi">("hinglish");
  const [customNotes, setCustomNotes] = useState(
    "Matches start 24 December. Include website booking steps & connect Instagram + YouTube."
  );
  const [generating, setGenerating] = useState(false);
  const [pack, setPack] = useState<GeneratedSocialPack | null>(null);

  // Automation Simulator & YT Sync state
  const [surface, setSurface] = useState<SocialChannelSurface>("instagram_comment");
  const [authorName, setAuthorName] = useState("rahul_bgmi");
  const [incomingText, setIncomingText] = useState("Bhai slot kaise book karna hai? Price kya hai?");
  const [simulating, setSimulating] = useState(false);
  const [simReply, setSimReply] = useState<string>("");
  const [syncingYt, setSyncingYt] = useState(false);

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      showToast(`Copied ${label}!`, "success");
    });
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      let clientKey = "";
      try {
        clientKey = resolveGeminiKey(localStorage.getItem("apex_gemini_api_key"));
      } catch {}

      const res = await authFetch("/api/social/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(clientKey ? { "x-gemini-api-key": clientKey } : {}),
        },
        body: JSON.stringify({
          mode: "content",
          kind,
          angle,
          competitorFocus,
          language,
          customNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.pack) {
        showToast(data?.message || "Failed to generate script pack", "error");
        return;
      }
      setPack(data.pack);
      showToast("Viral script, hashtags & thumbnail prompt ready!", "success");
    } catch {
      showToast("Network error generating social content", "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleSimulateReply = async () => {
    if (!incomingText.trim()) return;
    setSimulating(true);
    try {
      let clientKey = "";
      try {
        clientKey = resolveGeminiKey(localStorage.getItem("apex_gemini_api_key"));
      } catch {}

      const res = await authFetch("/api/social/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(clientKey ? { "x-gemini-api-key": clientKey } : {}),
        },
        body: JSON.stringify({
          mode: "simulate_reply",
          surface,
          authorName,
          incomingText,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data?.message || "Simulation failed", "error");
        return;
      }
      setSimReply(data.reply || "");
    } catch {
      showToast("Network error running reply simulator", "error");
    } finally {
      setSimulating(false);
    }
  };

  const handleSyncYouTube = async () => {
    setSyncingYt(true);
    try {
      let clientKey = "";
      try {
        clientKey = resolveGeminiKey(localStorage.getItem("apex_gemini_api_key"));
      } catch {}

      const res = await authFetch("/api/social/youtube-comments", {
        method: "POST",
        headers: {
          ...(clientKey ? { "x-gemini-api-key": clientKey } : {}),
        },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data?.message || "YouTube OAuth not configured yet", "error");
        return;
      }
      showToast(data.message || "YouTube comments synced!", "success");
    } catch {
      showToast("Failed to sync YouTube comments", "error");
    } finally {
      setSyncingYt(false);
    }
  };

  const webhookUrl = `${SITE_URL}/api/social/instagram-webhook`;
  const igBio = `🔥 Uprising Esports | Daily BGMI Scrims (Starts 24 Dec)\n⚡ Low-Lag 18-Squad Lobbies · ₹30 Entry\n🔑 Instant 3-Match IDP (Gmail + App)\n📺 YouTube: @UprisingEsports\n👇 Book Slot / Get App:`;
  const ytAbout = `Welcome to Uprising Esports — Built for Underdog BGMI Squads! 🔥\n\nMatches starting 24 December!\n✅ ₹30 Affordable Entry | Top-4 Cash Prizes\n✅ Low-Lag 18-Team Lobbies (No 25-team chaos)\n✅ Instant 3-Match IDP via Gmail, Web & Android APK\n✅ Live In-App Discord Voice Lounge to kick slot intruders\n\n🎮 Book Your Slot (30 Sec): ${SITE_URL}\n📱 Download Android APK: ${ANDROID_APP_PAGE}\n📸 Follow on Instagram: https://instagram.com/uprisingesports.in`;

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-[#0A1128] via-[#121D42] to-[#1E1B4B] p-5 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="rounded-full bg-[#FFB800] text-slate-950 px-2.5 py-0.5 text-[10px] font-black uppercase">
              24 Dec Launch Engine
            </span>
            <span className="text-[11px] font-bold text-emerald-300">
              Instagram + YouTube AI Growth Agent
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-black">
            Agentic Social Studio, Comment/DM Automation &amp; Cross-Linking
          </h2>
          <p className="text-xs text-slate-300 max-w-2xl">
            Generate viral Hinglish Reels, Shorts, YouTube scripts &amp; thumbnails comparing Uprising Esports against laggy Discord scrims — and automate IG comments/DMs (with DM-request protection) + YouTube comment replies.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-white/10 p-1 rounded-xl shrink-0 flex-wrap">
          {[
            { id: "studio" as const, label: "🎬 Script & Thumbnail AI" },
            { id: "automation" as const, label: "🤖 IG & YT Auto-Reply" },
            { id: "connect" as const, label: "🔗 Cross-Link & Env Setup" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                subTab === t.id ? "bg-[#FFB800] text-slate-950 shadow-sm" : "text-slate-200 hover:bg-white/10"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── SUB-TAB 1: SCRIPT & THUMBNAIL STUDIO ── */}
      {subTab === "studio" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">1. Configure Viral Content Pack</h3>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Format</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as SocialContentKind)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
                >
                  <option value="instagram_reel">Instagram Reel (30–40s)</option>
                  <option value="youtube_short">YouTube Short (40s)</option>
                  <option value="youtube_full_video">Full YouTube Video (4m)</option>
                  <option value="competitor_comparison">Competitor Comparison</option>
                  <option value="thumbnail_pack">Thumbnail &amp; Hook Pack</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Language</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "hinglish" | "english" | "hindi")}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
                >
                  <option value="hinglish">Gamer Hinglish (Viral)</option>
                  <option value="hindi">Pure Hindi</option>
                  <option value="english">English</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Quick Viral Angles</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {PRESET_ANGLES.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setAngle(p)}
                    className={`text-left text-[10px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                      angle === p
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    #{idx + 1} {p.slice(0, 42)}…
                  </button>
                ))}
              </div>
              <textarea
                rows={2}
                value={angle}
                onChange={(e) => setAngle(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                Compare Against (Competitors)
              </label>
              <input
                type="text"
                value={competitorFocus}
                onChange={(e) => setCompetitorFocus(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                Extra Instructions / Launch Date
              </label>
              <textarea
                rows={2}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600"
              />
            </div>

            <button
              type="button"
              disabled={generating}
              onClick={handleGenerate}
              className="w-full rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs py-3 shadow-sm cursor-pointer disabled:opacity-50"
            >
              {generating ? "⚡ AI Researching & Writing Script…" : "✨ Generate Viral Script, Hashtags & Thumbnail"}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
            {!pack ? (
              <div className="py-16 text-center space-y-2 text-slate-400">
                <p className="text-3xl">🎬</p>
                <p className="text-sm font-black text-slate-700">Ready to Write Your Next Viral Reel / YouTube Video</p>
                <p className="text-xs max-w-md mx-auto">
                  Select an angle on the left and click Generate. You&apos;ll get a 3-second scroll-stopper hook, scene-by-scene script, thumbnail text &amp; AI prompt, DM keyword trigger, and hashtags.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600">
                      Generated Viral Pack
                    </span>
                    <h4 className="text-base font-black text-slate-900">{pack.title}</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        `${pack.title}\n\nHOOK: ${pack.hook3Sec}\n\n${pack.scriptSections
                          .map((s) => `[${s.timestamp}] (${s.visual})\n${s.voiceover}`)
                          .join("\n\n")}\n\nCAPTION:\n${pack.caption}\n\n${pack.hashtags.join(" ")}`,
                        "Full Script & Caption"
                      )
                    }
                    className="rounded-xl bg-slate-900 text-white px-3 py-1.5 text-xs font-black cursor-pointer shrink-0"
                  >
                    📋 Copy All
                  </button>
                </div>

                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                  <p className="text-[10px] font-black uppercase text-amber-800">0–3s Scroll-Stopper Hook</p>
                  <p className="text-xs font-black text-slate-900 mt-0.5">{pack.hook3Sec}</p>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {pack.scriptSections?.map((sec, i) => (
                    <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <span className="text-[10px] font-mono font-black text-indigo-700">{sec.timestamp}</span>
                      <p className="text-[11px] text-slate-500 font-semibold">🎥 Visual: {sec.visual}</p>
                      <p className="text-xs text-slate-900 font-bold">🎙️ &ldquo;{sec.voiceover}&rdquo;</p>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase text-slate-500">Thumbnail Spec</span>
                      <button
                        type="button"
                        onClick={() => copyText(pack.thumbnailPrompt, "Thumbnail Prompt")}
                        className="text-[10px] font-black text-indigo-600 cursor-pointer"
                      >
                        Copy Prompt
                      </button>
                    </div>
                    <p className="text-xs font-black text-rose-600">{pack.thumbnailTitle}</p>
                    <p className="text-[11px] text-slate-600 leading-snug">{pack.thumbnailPrompt}</p>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase text-slate-500">
                        Hashtags · DM Trigger: {pack.dmTriggerKeyword}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(pack.hashtags.join(" "), "Hashtags")}
                        className="text-[10px] font-black text-indigo-600 cursor-pointer"
                      >
                        Copy Tags
                      </button>
                    </div>
                    <p className="text-[11px] font-mono text-indigo-700 break-words">
                      {pack.hashtags?.join(" ")}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase text-slate-500">
                      Caption + Cross-Platform Pinned Comment
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(`${pack.caption}\n\nPinned: ${pack.crossLinkCta}`, "Caption")}
                      className="text-[10px] font-black text-indigo-600 cursor-pointer"
                    >
                      Copy Caption
                    </button>
                  </div>
                  <p className="text-xs text-slate-800 whitespace-pre-line">{pack.caption}</p>
                  <p className="text-[11px] font-bold text-emerald-700 pt-1">📌 Pinned CTA: {pack.crossLinkCta}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── SUB-TAB 2: IG & YT AUTO-REPLY + SIMULATOR ── */}
      {subTab === "automation" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">🤖 Live AI Reply Simulator (Test Before Going Live)</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Channel Surface</label>
                <select
                  value={surface}
                  onChange={(e) => setSurface(e.target.value as SocialChannelSurface)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
                >
                  <option value="instagram_comment">IG Reel Comment Reply</option>
                  <option value="instagram_dm">IG DM Auto-Reply</option>
                  <option value="instagram_dm_request_nudge">IG Restricted-DM (Ask for DM Request)</option>
                  <option value="youtube_comment">YouTube Comment Reply</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">Player Handle</label>
                <input
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                Sample Incoming Comment / DM
              </label>
              <textarea
                rows={3}
                value={incomingText}
                onChange={(e) => setIncomingText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </div>

            <button
              type="button"
              disabled={simulating}
              onClick={handleSimulateReply}
              className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs py-2.5 cursor-pointer disabled:opacity-50"
            >
              {simulating ? "Generating AI Reply…" : "⚡ Preview Automated AI Reply"}
            </button>

            {simReply && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-emerald-800">AI Would Post:</span>
                  <button
                    type="button"
                    onClick={() => copyText(simReply, "AI Reply")}
                    className="text-[10px] font-black text-emerald-700 cursor-pointer"
                  >
                    Copy
                  </button>
                </div>
                <p className="text-xs font-semibold text-slate-900 whitespace-pre-line">{simReply}</p>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">🔌 Live Automation Endpoints</h3>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900">📸 Instagram Comment &amp; DM Webhook</span>
                <button
                  type="button"
                  onClick={() => copyText(webhookUrl, "Webhook URL")}
                  className="rounded-lg bg-slate-900 text-white px-2.5 py-1 text-[10px] font-black cursor-pointer"
                >
                  Copy URL
                </button>
              </div>
              <p className="text-[11px] font-mono text-indigo-700 break-all">{webhookUrl}</p>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Automatically replies to IG comments + sends booking links in DM. If a user&apos;s DM is restricted, it comments asking them to <strong>send a DM Request first</strong> before messaging back.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900">▶️ YouTube Comment Auto-Responder</span>
                <button
                  type="button"
                  disabled={syncingYt}
                  onClick={handleSyncYouTube}
                  className="rounded-lg bg-rose-600 hover:bg-rose-500 text-white px-3 py-1.5 text-[11px] font-black cursor-pointer disabled:opacity-50"
                >
                  {syncingYt ? "Syncing…" : "▶ Reply New YT Comments"}
                </button>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Scans unanswered YouTube comments on your Shorts/Videos and posts helpful AI replies linking <strong>{SITE_URL}</strong> &amp; Instagram. Can also run automatically via Vercel Cron with <code>CRON_SECRET</code>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 3: CROSS-LINKING & SETUP CHECKLIST ── */}
      {subTab === "connect" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">🔗 Website ↔ Instagram ↔ YouTube Cross-Links</h3>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">Instagram Bio (Copy-Paste)</span>
                <button
                  type="button"
                  onClick={() => copyText(igBio, "Instagram Bio")}
                  className="text-[10px] font-black text-indigo-600 cursor-pointer"
                >
                  Copy Bio
                </button>
              </div>
              <pre className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-800 whitespace-pre-wrap font-sans">
                {igBio}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">YouTube Channel Description (Copy-Paste)</span>
                <button
                  type="button"
                  onClick={() => copyText(ytAbout, "YouTube Description")}
                  className="text-[10px] font-black text-indigo-600 cursor-pointer"
                >
                  Copy Description
                </button>
              </div>
              <pre className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-800 whitespace-pre-wrap font-sans">
                {ytAbout}
              </pre>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-xs">
            <h3 className="text-sm font-black text-slate-900">⚙️ Required Vercel Env Vars for Live Auto-Reply</h3>
            <ul className="text-xs text-slate-700 space-y-2 list-disc pl-4">
              <li>
                <strong>Instagram Graph API:</strong> <code>META_VERIFY_TOKEN</code>, <code>META_PAGE_ACCESS_TOKEN</code>, <code>IG_BUSINESS_ACCOUNT_ID</code> (from Meta Developers → Instagram Messaging + Webhooks).
              </li>
              <li>
                <strong>YouTube Data API v3:</strong> <code>YOUTUBE_CHANNEL_ID</code>, <code>YOUTUBE_CLIENT_ID</code>, <code>YOUTUBE_CLIENT_SECRET</code>, <code>YOUTUBE_REFRESH_TOKEN</code> (from Google Cloud Console).
              </li>
              <li>
                <strong>Cross-Link Handles:</strong> <code>NEXT_PUBLIC_INSTAGRAM_URL</code> &amp; <code>NEXT_PUBLIC_YOUTUBE_URL</code> so AI replies always plug your exact handles.
              </li>
            </ul>
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-950 font-semibold">
              Note: Auto-uploading rendered video files on schedule requires connecting YouTube Studio / Meta Business Suite or a no-code scheduler like Zapier/Buffer using your own account OAuth tokens.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
