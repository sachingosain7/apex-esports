import { ANDROID_APP_PAGE, ORG_NAME, SITE_URL } from "@/lib/config";
import { executeGeminiGenerateContent, resolveGeminiKey } from "@/lib/gemini";

export const SOCIAL_DEFAULTS = {
  websiteUrl: SITE_URL,
  apkUrl: ANDROID_APP_PAGE,
  instagramUrl:
    process.env.NEXT_PUBLIC_INSTAGRAM_URL || "https://instagram.com/uprisingesports.in",
  youtubeUrl:
    process.env.NEXT_PUBLIC_YOUTUBE_URL || "https://youtube.com/@UprisingEsports",
  launchDateLabel: "24 December",
};

export const COMPETITOR_BENCHMARK_CONTEXT = `
BRAND: ${ORG_NAME} (${SOCIAL_DEFAULTS.websiteUrl})
ANDROID APP: ${SOCIAL_DEFAULTS.apkUrl}
INSTAGRAM: ${SOCIAL_DEFAULTS.instagramUrl}
YOUTUBE: ${SOCIAL_DEFAULTS.youtubeUrl}
MATCHES START: ${SOCIAL_DEFAULTS.launchDateLabel}

WHY UPRISING ESPORTS BEATS TYPICAL DISCORD / WHATSAPP / THIRD-PARTY SCRIMS:
1. LOW-LAG 18-TEAM LOBBIES (SLOTS 5–25): Typical T3 Discord scrims cram 24–25+ teams into chaotic end-circles causing severe frame drops and ping spikes. Uprising keeps competitive 18-squad lobbies so underdogs get smooth, tournament-grade endgame fights.
2. AFFORDABLE ₹30 ENTRY (vs ₹50–₹500 elsewhere): Built for underdog squads grinding daily without burning pocket money, with transparent Top-4 prize pools and BGIS 10-point scoring.
3. ZERO DISCORD BOT LAG OR FAKE REACTIONS: Other servers suffer bot crashes and slot-booking chaos within 60 seconds. On Uprising Esports, you pick 1 or multiple lobbies, reserve Slots 5–25 for 10 minutes, and pay cleanly via UPI QR + 12-digit UTR or App Wallet.
4. AUTOMATIC 3-MATCH IDP (GMAIL + APP + WEB): No waiting for leaked Discord pins. Confirmed captains receive Match 1–3 Room ID & Password (Erangel, Miramar, Rondo) 15 minutes before match start inside My Tournaments, Gmail inbox, and Android APK taskbar notifications.
5. LIVE DISCORD-STYLE VOICE LOUNGE FOR SLOT INTRUDERS: If a random player sits in your slot, you don't spam #helpdesk hoping an admin sees it—you tap the lobby's built-in Voice & Chat Lounge to alert the host immediately.
6. APP WALLET & PARTIAL WITHDRAWALS: Refunds and prize payouts stay safely in your App Wallet (1-tap lobby booking, recharge anytime, or withdraw to UPI/Paytm).
`.trim();

export type SocialContentKind =
  | "instagram_reel"
  | "youtube_short"
  | "youtube_full_video"
  | "thumbnail_pack"
  | "competitor_comparison";

export interface GeneratedSocialPack {
  title: string;
  hook3Sec: string;
  scriptSections: { timestamp: string; visual: string; voiceover: string }[];
  caption: string;
  hashtags: string[];
  thumbnailTitle: string;
  thumbnailPrompt: string;
  dmTriggerKeyword: string;
  crossLinkCta: string;
}

export async function generateSocialContent(params: {
  kind: SocialContentKind;
  angle: string;
  competitorFocus?: string;
  language?: "hinglish" | "english" | "hindi";
  customNotes?: string;
  clientApiKey?: string | null;
}): Promise<GeneratedSocialPack> {
  const apiKey = resolveGeminiKey(params.clientApiKey);
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const formatLabel =
    params.kind === "instagram_reel"
      ? "Instagram Reel (30–40 seconds, vertical 9:16, fast retention pacing)"
      : params.kind === "youtube_short"
      ? "YouTube Short (35–50 seconds, vertical 9:16, high swipe-stay hook)"
      : params.kind === "youtube_full_video"
      ? "Full YouTube Video (3–5 minutes, deep competitor breakdown + website slot-booking walkthrough)"
      : params.kind === "thumbnail_pack"
      ? "Viral YouTube & Reels Thumbnail Pack (high-contrast BGMI esports visual + 3-word bold text)"
      : "Competitor Comparison Video Script (side-by-side Uprising Esports vs Other BGMI Scrims)";

  const prompt = `You are the Chief Growth Strategist & Viral BGMI Esports Scriptwriter for ${ORG_NAME}.
Perform deep analysis of Indian underdog BGMI gamers' real pain points and create a high-converting ${formatLabel}.

CORE PRODUCT & COMPETITOR FACTS:
${COMPETITOR_BENCHMARK_CONTEXT}

REQUEST DETAILS:
- Angle / Topic: ${params.angle}
- Language Style: ${params.language || "hinglish"} (natural gamer Hinglish like top Indian BGMI creators — punchy, authentic, zero cringe corporate tone)
- Competitor / App Comparison Focus: ${params.competitorFocus || "Typical Discord/WhatsApp Scrims & overpriced scrim apps"}
- Extra Owner Notes: ${params.customNotes || "Matches start 24 December. Include exact 30-second slot booking steps and drive viewers across Website, Instagram, and YouTube."}

STRICT RULES:
1. Keep scripts punchy and retention-optimized so viewers watch to the end and act immediately.
2. Clearly explain WHY ${ORG_NAME} is better (less lag / cleaner 18-team lobbies, cheaper ₹30 entry, automated 3-match IDP on Gmail & Android App, live voice intruder kick support, transparent BGIS points table, App Wallet).
3. Include clear step-by-step slot booking flow on ${SOCIAL_DEFAULTS.websiteUrl}.
4. Include a strong comment-to-DM keyword CTA (e.g. Comment "SCRIM" or "24DEC" to get link in DM; remind private accounts to send a DM request first).
5. Interconnect Instagram (${SOCIAL_DEFAULTS.instagramUrl}) + YouTube (${SOCIAL_DEFAULTS.youtubeUrl}) + Website (${SOCIAL_DEFAULTS.websiteUrl}).

Return ONLY raw JSON (no markdown fences) matching this exact schema:
{
  "title": "Catchy video/reel title",
  "hook3Sec": "Exact 0-3s scroll-stopping spoken & text-overlay hook",
  "scriptSections": [
    { "timestamp": "0:00 - 0:04", "visual": "What appears on screen", "voiceover": "Exact spoken line" }
  ],
  "caption": "Full ready-to-post caption with Website, Instagram, and YouTube cross-links + comment CTA",
  "hashtags": ["#bgmi", "#bgmiscrims", "...12-15 high-reach tags"],
  "thumbnailTitle": "BOLD 2-4 WORD THUMBNAIL TEXT",
  "thumbnailPrompt": "Detailed Canva / AI image prompt for high-CTR BGMI thumbnail",
  "dmTriggerKeyword": "SCRIM",
  "crossLinkCta": "Short pinned comment linking Website + IG + YT"
}`;

  const data = (await executeGeminiGenerateContent(apiKey, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.75,
      responseMimeType: "application/json",
    },
  })) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const parsed = JSON.parse(cleaned) as GeneratedSocialPack;
  return parsed;
}

export type SocialChannelSurface =
  | "instagram_comment"
  | "instagram_dm"
  | "instagram_dm_request_nudge"
  | "youtube_comment";

export async function generateSocialReply(params: {
  surface: SocialChannelSurface;
  incomingText: string;
  authorName?: string;
  postContext?: string;
  clientApiKey?: string | null;
}): Promise<string> {
  const apiKey = resolveGeminiKey(params.clientApiKey);
  if (!apiKey) {
    // Deterministic safe fallback when GEMINI_API_KEY isn't loaded
    if (params.surface === "instagram_dm_request_nudge") {
      return `Bhai @${params.authorName || "champ"} DM restricted aa raha hai — pehle humein ek DM Request ("SCRIM" likh ke) bhejo, phir turant ${SOCIAL_DEFAULTS.launchDateLabel} scrim link & booking steps DM kar denge! 🔥🎮`;
    }
    return `Matches ${SOCIAL_DEFAULTS.launchDateLabel} se start ho rahe hain! ₹30 entry, low-lag 18-team lobbies & instant 3-Match IDP (Gmail + App). Book now: ${SOCIAL_DEFAULTS.websiteUrl} 🎮🔥`;
  }

  const surfaceInstructions: Record<SocialChannelSurface, string> = {
    instagram_comment:
      "Reply publicly to an Instagram Reel comment in 1–2 short, hype Hinglish lines. Mention that matches start 24 December, tell them to check DM (or bio link uprisingesports.vercel.app), and plug YouTube @UprisingEsports.",
    instagram_dm:
      "Reply inside Instagram DM cleanly with clear 1-2-3 steps to book a ₹30 low-lag 18-squad scrim slot on https://uprisingesports.vercel.app (and Android APK /download-app), starting 24 December, plus our YouTube channel link.",
    instagram_dm_request_nudge:
      "Reply politely and urgently to an Instagram comment where we CANNOT send a DM because their privacy blocks DMs from non-connections. Tell them clearly: 'Send us a DM Request first (say SCRIM) — we can only DM you back once your DM request arrives!' Keep it under 220 characters in crisp Hinglish.",
    youtube_comment:
      "Reply to a YouTube comment in 2–3 friendly Hinglish lines answering their query, highlighting why Uprising Esports has less lag & ₹30 slots starting 24 Dec, and linking https://uprisingesports.vercel.app + Instagram bio.",
  };

  const prompt = `You are the official ${ORG_NAME} Social AI Agent.
${COMPETITOR_BENCHMARK_CONTEXT}

SURFACE: ${params.surface}
INSTRUCTIONS: ${surfaceInstructions[params.surface]}
AUTHOR: ${params.authorName || "Player"}
POST/VIDEO CONTEXT: ${params.postContext || "Uprising Esports BGMI Scrims Promo (Matches start 24 December)"}
INCOMING MESSAGE/COMMENT: "${params.incomingText}"

Write ONLY the exact reply text to post (no quotes, no markdown labels, keep it concise, helpful, and natural Hinglish/English).`;

  const data = (await executeGeminiGenerateContent(apiKey, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.55 },
  })) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };

  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
  return (
    reply ||
    `Matches ${SOCIAL_DEFAULTS.launchDateLabel} se live hain! ₹30 entry, low-lag lobbies -> ${SOCIAL_DEFAULTS.websiteUrl}`
  );
}
