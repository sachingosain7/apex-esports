import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "How It Works",
  description: `Learn how ${ORG_NAME} works: pick BGMI lobbies, pay securely via UPI, submit your 12-digit UTR, get 3-Match IDP on web & Gmail, and win cash payouts.`,
};

const STEPS = [
  {
    step: "01",
    badge: "BROWSE & SELECT",
    title: "Pick Your Scrims, Tournament, or League Lobby",
    description:
      "Browse open BGMI lobbies on the homepage. Check match start timings, map rotation (Erangel / Miramar / Rondo), entry fee, top-4 prize pool breakdown, and live slot availability. You can even select multiple lobbies at once.",
    tips: [
      "Slots 1–4 are reserved for hosts, casters, and invited teams.",
      "Slots 5–25 are open for registered underdog squads.",
    ],
    ctaLabel: "Browse Open Lobbies →",
    ctaHref: "/#tournaments",
    accent: "bg-blue-50 text-blue-700 border-blue-200",
  },
  {
    step: "02",
    badge: "SQUAD DETAILS",
    title: "Enter Your Team Name & WhatsApp Number",
    description:
      "Tap 'Register selected' to go to checkout. Enter your official in-game Team Name and 10-digit WhatsApp number. Signing in with Google also saves your bookings and lets you receive Room ID & Password directly in Gmail.",
    tips: [
      "Use the same Team Name inside the BGMI room so admins can verify kills and placements.",
      "Your WhatsApp number acts as your permanent lookup key on My Registrations.",
    ],
    ctaLabel: "Go to Registration Page →",
    ctaHref: "/register",
    accent: "bg-amber-50 text-amber-800 border-amber-200",
  },
  {
    step: "03",
    badge: "INSTANT UPI + UTR",
    title: "Pay via 5-Minute UPI QR & Submit Your 12-Digit UTR",
    description:
      "Scan the dynamic UPI QR or open your UPI app (PhonePe / GPay / Paytm) directly on mobile. After paying, copy the 12-digit UTR / Transaction ID (and optionally upload your receipt screenshot for instant AI + Admin verification).",
    tips: [
      "Always complete payment before the 5-minute QR timer expires.",
      "Free promotional lobbies skip payment and lock your slot immediately.",
    ],
    ctaLabel: "Read Refund & UTR Rules →",
    ctaHref: "/refund-policy",
    accent: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  {
    step: "04",
    badge: "3-MATCH IDP & COMMS",
    title: "Get Your Slot Number, Room ID & Password (Site + Gmail + WhatsApp)",
    description:
      "Once approved, open My Registrations (or check your Gmail inbox and Notification Bell) 15 minutes before Match 1. You get your assigned Slot Number, all 3 Match Room IDs & Passwords, and the official lobby WhatsApp link.",
    tips: [
      "Someone sitting in your allotted slot? Open Lobby Chat & Voice Comms immediately so admins can kick the intruder.",
      "Join the room at least 5 minutes before Match Start time.",
    ],
    ctaLabel: "Open My Registrations & IDP →",
    ctaHref: "/my-tournaments",
    secondaryLabel: "Open Live Lobby Comms →",
    secondaryHref: "/comms",
    accent: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  {
    step: "05",
    badge: "STANDINGS & PAYOUT",
    title: "Compete Fairly, Track Live Points Table & Win Cash",
    description:
      "All lobbies strictly enforce Fair Play (mobile devices only—no emulators/tablets, no teaming or hacks). After Match 3, admins publish verified Points Table standings and transfer cash prizes directly via UPI within 30 minutes.",
    tips: [
      "Keep match end-screen screenshots if you spot a rule violation.",
      "Review our Fair Play policy before dropping in.",
    ],
    ctaLabel: "Read Fair Play Rules →",
    ctaHref: "/fair-play",
    accent: "bg-purple-50 text-purple-800 border-purple-200",
  },
];

export default function HowItWorksPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/how-it-works" />

      {/* Hero Header */}
      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>⚡</span>
            <span>Complete Platform Guide &amp; Quick Shortcuts</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight">
            How {ORG_NAME} Works
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
            Everything from locking your squad slot to receiving your 3-Match IDP, resolving room
            disputes in live Discord-style voice chat, and claiming fast UPI cash prizes.
          </p>
          <div className="flex flex-wrap gap-2.5 pt-2">
            <Link
              href="/#tournaments"
              className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-5 py-2.5 text-xs sm:text-sm transition-colors"
            >
              Browse Open Lobbies →
            </Link>
            <Link
              href="/my-tournaments"
              className="rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 text-white font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
            >
              🔑 Find My Room / UTR
            </Link>
            <Link
              href="/comms"
              className="rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/25 hover:bg-[#5865F2]/35 text-white font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
            >
              🎙️ Lobby Chat &amp; Voice
            </Link>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="flex-1 py-8 sm:py-12">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
          {/* 5 Step Cards */}
          <div className="space-y-4">
            {STEPS.map((item) => (
              <article
                key={item.step}
                className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-11 h-11 rounded-2xl bg-[#0A1128] text-[#FFB800] font-black text-base flex items-center justify-center shrink-0">
                      {item.step}
                    </span>
                    <div>
                      <span
                        className={`inline-block text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${item.accent}`}
                      >
                        {item.badge}
                      </span>
                      <h2 className="upr-pop-text text-lg sm:text-xl font-black text-slate-900 mt-1">
                        {item.title}
                      </h2>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-slate-600 leading-relaxed">{item.description}</p>

                <ul className="space-y-1.5 bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 text-xs text-slate-700 font-medium">
                  {item.tips.map((tip) => (
                    <li key={tip} className="flex items-start gap-2">
                      <span className="text-emerald-600 font-black mt-0.5">✓</span>
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-2.5 pt-1">
                  <Link
                    href={item.ctaHref}
                    className="upr-shine inline-flex items-center gap-1.5 rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
                  >
                    {item.ctaLabel}
                  </Link>
                  {item.secondaryHref && item.secondaryLabel && (
                    <Link
                      href={item.secondaryHref}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
                    >
                      {item.secondaryLabel}
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>

          {/* IDP vs Start Timing Guide */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-4">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              Understanding IDP Time vs Start Time
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 space-y-1.5">
                <span className="inline-block rounded bg-blue-100 text-blue-800 px-2 py-0.5 text-[10px] font-black uppercase">
                  IDP TIME (Room Opens)
                </span>
                <p className="text-sm font-bold text-slate-900">
                  When Room ID &amp; Password Go Live
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Usually 6–15 minutes before Match Start. Join the custom room immediately and
                  take your exact allotted Slot Number (between Slots 5 and 25).
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-1.5">
                <span className="inline-block rounded bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-black uppercase">
                  START TIME (Match Begins)
                </span>
                <p className="text-sm font-bold text-slate-900">
                  Exact Plane Launch / Kickoff Time
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Matches start strictly on schedule. Late squads lose priority on unoccupied
                  slots without refund—check My Registrations &amp; Gmail early.
                </p>
              </div>
            </div>
          </section>

          {/* Direct Help Banner */}
          <section className="rounded-2xl border border-blue-200 bg-white p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                Still have a question before registering?
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Browse our searchable FAQ or message host support directly on WhatsApp.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <Link
                href="/faq"
                className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
              >
                Read FAQ →
              </Link>
              <a
                href={`https://wa.me/${SUPPORT_WHATSAPP}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-slate-950 font-black px-4 py-2.5 text-xs sm:text-sm transition-colors"
              >
                WhatsApp Support →
              </a>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
