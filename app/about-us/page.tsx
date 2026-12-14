import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SITE_DOMAIN, SUPPORT_EMAIL } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "About Us",
  description: `${ORG_NAME} (${SITE_DOMAIN}) — Built for the underdogs. Daily competitive BGMI scrims, transparent slot management, instant UPI payouts, and fair custom rooms.`,
};

const PILLARS = [
  {
    icon: "🔥",
    title: "Built for Underdog Squads",
    body: "Every Tier-1 roster started as an unranked underdog squad. We built a transparent, low-entry-fee daily grind where upcoming IGLs and fraggers prove themselves cleanly.",
  },
  {
    icon: "🔒",
    title: "Zero-Confusion Slot Locking",
    body: "Live slot progress bars, published team lists with masked verification, and allotted Slot #5–#25 assignments mean no fake promises or overbooked lobbies.",
  },
  {
    icon: "⚡",
    title: "Auto Gmail + Web IDP Delivery",
    body: "Room IDs and passwords appear simultaneously on My Registrations, in your notification bell, and in your Gmail inbox with 1-tap copy.",
  },
  {
    icon: "🎙️",
    title: "Live Lobby Chat & Voice Support",
    body: "Got a wrong squad sitting in your slot or a quick rule query? Registered captains get direct match chat, screenshot upload, and live voice room support.",
  },
];

export default function AboutUsPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/about-us" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-16 border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center gap-6 justify-between">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
              <span>🛡️</span>
              <span>About {ORG_NAME}</span>
            </span>
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight">
              Built for the Underdogs.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              {ORG_NAME} ({SITE_DOMAIN}) is an Indian grassroots mobile esports platform running
              daily BGMI scrims, 3-match custom lobbies, and cash-prize leagues with verified
              payments and fast payouts.
            </p>
          </div>
          <img
            src="/uprising-logo.jpg"
            alt={`${ORG_NAME} Crest`}
            className="upr-logo-motion w-24 h-24 sm:w-32 sm:h-32 rounded-3xl object-cover border-2 border-[#FFB800]/50 shadow-2xl shrink-0 cursor-pointer"
          />
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-12">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-3">
            <h2 className="text-xl sm:text-2xl font-black text-slate-900">Why We Started</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Too many upcoming BGMI squads waste time on unorganised custom rooms where organizers
              delay Room IDs on cluttered WhatsApp groups, ignore slot hijackers, or hold prize
              payouts for days. We built {ORG_NAME} as a structured, automated tournament platform
              where every step—slot booking, UPI verification, 3-Match IDP release, dispute voice
              comms, points tables, and cash payouts—happens reliably in the open.
            </p>
          </section>

          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {PILLARS.map((pillar) => (
              <div
                key={pillar.title}
                className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-2"
              >
                <span className="text-2xl">{pillar.icon}</span>
                <h3 className="upr-pop-text text-base sm:text-lg font-black text-slate-900">{pillar.title}</h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{pillar.body}</p>
              </div>
            ))}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-black text-slate-900">
                Questions, Collabs, or Sponsorships?
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Reach us anytime at{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-blue-600 font-bold underline">
                  {SUPPORT_EMAIL}
                </a>{" "}
                or via WhatsApp support.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <Link
                href="/how-it-works"
                className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-bold px-4 py-2.5 text-xs sm:text-sm transition-colors"
              >
                How It Works
              </Link>
              <Link
                href="/contact-us"
                className="rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2.5 text-xs sm:text-sm transition-colors"
              >
                Contact Us →
              </Link>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
