import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SUPPORT_EMAIL } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy",
  description: `Clear entry-fee refund eligibility, cancellation rules, duplicate payment rules, and how to claim a refund on ${ORG_NAME}.`,
};

const ELIGIBLE_CASES = [
  {
    situation: "You paid after the 5-minute QR timer expired and your slot did not lock",
    outcome: "Full refund",
  },
  {
    situation: "The lobby filled up or closed just before your UPI transaction verified",
    outcome: "Full refund",
  },
  {
    situation: "You accidentally paid twice for the same checkout order",
    outcome: "Extra payment refunded",
  },
  {
    situation: "You paid less than the required lobby entry fee",
    outcome: "Top-up balance or refund paid amount",
  },
  {
    situation: "Organiser cancels a lobby",
    outcome: "Full refund (or optional slot shift)",
  },
  {
    situation: "Organiser reschedules a lobby and your squad cannot play the new time",
    outcome: "Full refund if requested before new start time",
  },
  {
    situation: "A platform technical fault on our side prevents your squad from participating",
    outcome: "Full refund",
  },
];

const INELIGIBLE_CASES = [
  {
    situation: "Your slot is confirmed and your squad changes its mind",
    outcome: "No refund",
  },
  {
    situation: "Your squad fails to show up or tries joining after room close / Start Time",
    outcome: "No refund",
  },
  {
    situation: "Issues with your own device, mobile internet, ping, or BGMI game version",
    outcome: "No refund",
  },
  {
    situation: "Your team is disqualified or banned for breaking Fair Play rules",
    outcome: "No refund",
  },
  {
    situation: "You leaked Room ID / Password or entered the wrong lobby by mistake",
    outcome: "No refund",
  },
];

export default function RefundPolicyPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/refund-policy" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>↩️</span>
            <span>Transparent Payment Protection</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">
            Refund &amp; Cancellation Policy
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            How to cancel a booking, when an entry fee is refunded, when it is not, and how to claim
            one quickly. · Last updated: December 2026
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-6">
          {/* Cancellation Policy */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">Cancellation Policy</h2>
            <p>
              A tournament slot is a limited-capacity reservation. Once your payment is verified and
              your slot is confirmed, cancellation is governed as follows:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Cancel before slot confirmation:</strong> if you have only placed a temporary
                hold (or your UTR is still pending verification) you may cancel any time before the
                organiser confirms your slot — no amount is deducted.
              </li>
              <li>
                <strong>Cancel after slot confirmation:</strong> a confirmed slot cannot be cancelled
                for a refund because your seat is removed from the sellable pool. You may instead
                request a one-time <strong>slot shift</strong> to another lobby of equal value, subject
                to availability and organiser approval, if requested at least <strong>30 minutes
                before</strong> the IDP time.
              </li>
              <li>
                <strong>Cancellation by {ORG_NAME}:</strong> if we cancel, reschedule, or merge a
                lobby, you automatically qualify for the refunds or slot shift listed in the tables
                below.
              </li>
              <li>
                <strong>How to cancel:</strong> raise a request from{" "}
                <Link href="/contact-us" className="text-blue-600 font-bold underline">
                  Contact Us
                </Link>{" "}
                with your registered WhatsApp number, Team Name, and 12-digit UTR.
              </li>
            </ul>
          </section>

          {/* Eligible Table */}
          <section className="space-y-3">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              When You Get a Refund
            </h2>
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
              <div className="grid grid-cols-12 bg-slate-100 px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-slate-600">
                <div className="col-span-7 sm:col-span-8">Situation</div>
                <div className="col-span-5 sm:col-span-4 text-right">Refund Outcome</div>
              </div>
              <div className="divide-y divide-slate-100">
                {ELIGIBLE_CASES.map((row) => (
                  <div
                    key={row.situation}
                    className="grid grid-cols-12 gap-2 px-4 py-3 text-xs sm:text-sm items-center"
                  >
                    <div className="col-span-7 sm:col-span-8 text-slate-700 font-medium">
                      {row.situation}
                    </div>
                    <div className="col-span-5 sm:col-span-4 text-right font-extrabold text-emerald-700">
                      {row.outcome}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Ineligible Table */}
          <section className="space-y-3">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              When You Do Not Get a Refund
            </h2>
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
              <div className="grid grid-cols-12 bg-slate-100 px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-slate-600">
                <div className="col-span-7 sm:col-span-8">Situation</div>
                <div className="col-span-5 sm:col-span-4 text-right">Refund Outcome</div>
              </div>
              <div className="divide-y divide-slate-100">
                {INELIGIBLE_CASES.map((row) => (
                  <div
                    key={row.situation}
                    className="grid grid-cols-12 gap-2 px-4 py-3 text-xs sm:text-sm items-center"
                  >
                    <div className="col-span-7 sm:col-span-8 text-slate-700 font-medium">
                      {row.situation}
                    </div>
                    <div className="col-span-5 sm:col-span-4 text-right font-extrabold text-rose-600">
                      {row.outcome}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* How to Request + Timeline */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <div className="space-y-2">
              <h2 className="text-lg font-black text-slate-900">How to Ask for a Refund</h2>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  First verify whether your slot actually locked by searching your UTR or WhatsApp on{" "}
                  <Link href="/my-tournaments" className="text-blue-600 font-bold underline">
                    My Registrations
                  </Link>
                  .
                </li>
                <li>
                  If not confirmed, contact us within <strong>7 days</strong> of payment at{" "}
                  <a
                    href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                      `${ORG_NAME} Refund Request`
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
                </li>
                <li>
                  Include your registered <strong>WhatsApp number</strong>,{" "}
                  <strong>Team Name</strong>, <strong>12-digit UTR / Transaction ID</strong>, and
                  your <strong>UPI payment screenshot</strong>.
                </li>
              </ol>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <h3 className="text-base font-black text-slate-900">How &amp; When You Are Refunded</h3>
              <p>
                Approved refunds are sent back strictly to the original UPI ID or source bank
                account within <strong>5 to 7 working days</strong> (exact credit time depends on
                your bank / UPI handle).
              </p>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <h3 className="text-base font-black text-slate-900">Prizes</h3>
              <p>
                Entry fees and cash winnings are handled separately. Refund of an entry fee never
                affects completed prize payouts, and prize winnings cannot be swapped for entry-fee
                refunds.
              </p>
            </div>
          </section>

          <div className="rounded-2xl border border-amber-200 bg-white p-5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <p className="text-xs sm:text-sm font-bold text-slate-800">
              Questions about a specific UTR or refund? Check your booking or contact support.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/my-tournaments"
                className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-4 py-2 text-xs transition-colors"
              >
                🔍 Check My UTR First
              </Link>
              <Link
                href="/contact-us"
                className="rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2 text-xs transition-colors"
              >
                Contact Support →
              </Link>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
