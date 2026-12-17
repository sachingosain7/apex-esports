import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SITE_DOMAIN, SUPPORT_EMAIL, LEGAL_BUSINESS_NAME, PROPRIETOR_NAME, BUSINESS_ENTITY_TYPE, BUSINESS_ADDRESS, SUPPORT_PHONE } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Terms & Conditions",
  description: `Official Terms and Conditions governing tournament registrations, UPI entry fees, fair play, and cash prizes on ${ORG_NAME}.`,
};

export default function TermsAndConditionsPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/terms-and-conditions" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>📄</span>
            <span>Platform Legal Terms</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">
            Terms and Conditions
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Last updated: December 2026 · Applicable to {ORG_NAME} ({SITE_DOMAIN})
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 shadow-sm space-y-6 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">1. Who We Are</h2>
              <p>
                {LEGAL_BUSINESS_NAME} (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) is a{" "}
                {BUSINESS_ENTITY_TYPE} owned by <strong>{PROPRIETOR_NAME}</strong>, operating{" "}
                <strong>{SITE_DOMAIN}</strong> — an online organiser of community BGMI custom-room
                scrims, tournaments, and leagues in India.
              </p>
              <p>
                Registered Address: <strong>{BUSINESS_ADDRESS}</strong> · Customer Care:{" "}
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="text-blue-600 font-bold underline">
                  {SUPPORT_PHONE}
                </a>{" "}
                · Email:{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-blue-600 font-bold underline break-all">
                  {SUPPORT_EMAIL}
                </a>
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                2. Eligibility, Skill-Based Format &amp; Restricted States
              </h2>
              <p>
                Participants must be 18+ (or play with parent/guardian consent where permitted) and
                abide by our{" "}
                <Link href="/fair-play" className="text-blue-600 font-bold underline">
                  Fair Play Rules
                </Link>
                . All lobbies are competitive skill-based esports events where match results depend
                strictly on player skill, strategy, and official tournament scoring—never chance,
                betting, or gambling. In compliance with applicable Indian state laws, residents of{" "}
                <strong>
                  Assam, Odisha, Telangana, Nagaland, Sikkim, Andhra Pradesh, and Tamil Nadu
                </strong>{" "}
                are not eligible for paid cash-prize contests and may join free community lobbies only.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                3. Registrations &amp; Entry Fees
              </h2>
              <p>
                All entry fees and slot capacities are enforced server-side. Submitting checkout
                creates a temporary hold; a slot is permanently locked only once payment is verified
                (or confirmed directly for free lobbies). One order binds to one Team Name and
                captain WhatsApp number.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">4. Payments &amp; App Wallet</h2>
              <p>
                Entry fees are accepted via UPI QR / UPI intent (verified via 12-digit UTR /
                receipt submission) or via pre-loaded Uprising App Wallet balance. App Wallet
                credits are strictly closed-platform event/refund balances for booking tournaments
                or requesting verified organizer refunds—they cannot be transferred peer-to-peer.
                Refund eligibility is governed strictly by our{" "}
                <Link href="/refund-policy" className="text-blue-600 font-bold underline">
                  Refund &amp; Cancellation Policy
                </Link>
                .
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                5. Schedules, Rescheduling &amp; Cancellations
              </h2>
              <p>
                IDP and Start timings are listed in IST. While lobbies run strictly on time, we may
                reschedule, merge low-fill rooms, or cancel a lobby for server or technical reasons,
                in which case eligible refunds or slot shifts apply.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                6. Conduct &amp; Penalties
              </h2>
              <p>
                Cheating, teaming, emulator usage in mobile-only rooms, abusive behaviour, or leaking
                Room ID &amp; Passwords results in immediate disqualification, loss of prizes, and
                account suspension without refund.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                7. Cash Prizes &amp; Taxes
              </h2>
              <p>
                All lobbies reward genuine in-game skill and match points. Cash winnings are paid via
                UPI to the winning captain&apos;s verified number/UPI handle after match review.
                Any statutory tax/TDS deductions, where applicable under Indian law, apply.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                8. Games &amp; Trademarks
              </h2>
              <p>
                BGMI (Battlegrounds Mobile India) is a trademark of KRAFTON, Inc. Free Fire is a
                trademark of Garena. {ORG_NAME} is an independent esports community organiser and is
                neither sponsored by nor affiliated with KRAFTON, Inc. or Garena.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                9. Limitation of Liability
              </h2>
              <p>
                We are not responsible for game server outages, third-party UPI app downtime, or
                player internet issues. Our maximum aggregate liability for any disputed booking is
                limited to the entry fee paid by your squad for that lobby.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                10. Governing Law &amp; Contact
              </h2>
              <p>
                These Terms are governed by the laws of India. Questions regarding these Terms can be
                directed to{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    `Question about ${ORG_NAME} Terms`
                  )}`}
                  className="text-blue-600 font-bold underline"
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                or via{" "}
                <Link href="/contact-us" className="text-blue-600 font-bold underline">
                  Contact Us
                </Link>
                .
              </p>
            </section>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
