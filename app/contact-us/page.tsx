import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SUPPORT_EMAIL, SUPPORT_WHATSAPP, LEGAL_BUSINESS_NAME, PROPRIETOR_NAME, BUSINESS_ENTITY_TYPE, BUSINESS_ADDRESS, SUPPORT_PHONE, GSTIN } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Contact Us",
  description: `Reach ${ORG_NAME} support via email (${SUPPORT_EMAIL}), WhatsApp, or Live Lobby Comms for UTR, IDP, refund, or rule queries.`,
};

export default function ContactUsPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/contact-us" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>💬</span>
            <span>Captain &amp; Payment Support</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">Contact Us</h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
            Need help with a pending UTR, refund request, slot shift, or live match issue? Reach
            our team cleanly using any channel below—and always include your order details so we
            resolve it in one reply.
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-6">
          {/* Primary Support Channels (High-Contrast Accessible Buttons) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="upr-pop-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <span className="text-2xl">✉️</span>
                <h2 className="upr-pop-text text-base font-black text-slate-900">Email Support</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Best for refund claims, duplicate UPI payments, account queries, and screenshot
                  proof.
                </p>
              </div>
              <a
                href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                  `${ORG_NAME} Support Request`
                )}`}
                className="w-full text-center rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2.5 text-xs transition-colors break-all"
              >
                {SUPPORT_EMAIL}
              </a>
            </div>

            <div className="upr-pop-card rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <span className="text-2xl">📲</span>
                <h2 className="upr-pop-text text-base font-black text-slate-900">WhatsApp Desk</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Fast replies for urgent pre-match lobby schedule, group link, or verification
                  questions.
                </p>
              </div>
              <a
                href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(
                  `Hi ${ORG_NAME} Support, I need help with my registration.`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full text-center rounded-xl bg-[#25D366] hover:bg-[#1fb957] text-slate-950 font-black px-4 py-2.5 text-xs transition-colors"
              >
                Message on WhatsApp →
              </a>
            </div>

            <div className="upr-pop-card rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <span className="text-2xl">🎙️</span>
                <h2 className="upr-pop-text text-base font-black text-slate-900">Live Lobby Comms</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Inside an active lobby &amp; someone stole your slot? Message or join voice chat
                  with hosts directly.
                </p>
              </div>
              <Link
                href="/comms"
                className="w-full text-center rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white font-black px-4 py-2.5 text-xs transition-colors"
              >
                Open Discord Comms →
              </Link>
            </div>
          </div>

          {/* Business & Legal Information (payment-gateway / KYC compliance) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-lg">🏢</span>
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                Business &amp; Legal Information
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-semibold text-slate-800">
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                Legal Name: <strong>{LEGAL_BUSINESS_NAME}</strong>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                Proprietor: <strong>{PROPRIETOR_NAME}</strong> ({BUSINESS_ENTITY_TYPE})
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 sm:col-span-2">
                Registered Address: <strong>{BUSINESS_ADDRESS}</strong>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                Customer Care Phone:{" "}
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="text-indigo-700 underline font-bold">
                  {SUPPORT_PHONE}
                </a>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                Support Email:{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-indigo-700 underline font-bold break-all">
                  {SUPPORT_EMAIL}
                </a>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                GSTIN: <strong>{GSTIN || "Not Applicable"}</strong>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                Website: <strong>uprisingesports.vercel.app</strong>
              </div>
            </div>
          </section>

          {/* Designated Grievance Officer (Indian IT Rules & Banking Compliance) */}
          <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 sm:p-6 shadow-sm space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-lg">🛡️</span>
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                Grievance &amp; Compliance Desk
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
              In accordance with the Information Technology (Intermediary Guidelines) Rules,
              complaints regarding payments, refunds, restricted-state compliance, or tournament
              disputes are reviewed by our Grievance Officer within <strong>48 business hours</strong>.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-semibold text-slate-800 pt-1">
              <div className="rounded-xl bg-white border border-indigo-200/80 px-3.5 py-2.5">
                Entity: <strong>{LEGAL_BUSINESS_NAME}</strong> ({BUSINESS_ENTITY_TYPE} of{" "}
                {PROPRIETOR_NAME})
              </div>
              <div className="rounded-xl bg-white border border-indigo-200/80 px-3.5 py-2.5">
                Address: <strong>{BUSINESS_ADDRESS}</strong>
              </div>
              <div className="rounded-xl bg-white border border-indigo-200/80 px-3.5 py-2.5">
                Grievance Email:{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-indigo-700 underline font-bold">
                  {SUPPORT_EMAIL}
                </a>
              </div>
              <div className="rounded-xl bg-white border border-indigo-200/80 px-3.5 py-2.5">
                Grievance Phone:{" "}
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="text-indigo-700 underline font-bold">
                  {SUPPORT_PHONE}
                </a>
              </div>
            </div>
          </section>

          {/* Checklist */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3">
            <h2 className="text-lg font-black text-slate-900">
              Include These Details for Fast Resolution
            </h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs sm:text-sm text-slate-700">
              <li className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-semibold">
                1. Registered 10-digit WhatsApp number
              </li>
              <li className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-semibold">
                2. Team Name &amp; Lobby Title (e.g. UPR 7-9PM L1)
              </li>
              <li className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-semibold">
                3. 12-digit UTR / UPI Transaction Reference ID
              </li>
              <li className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-semibold">
                4. Payment receipt or room screenshot (if applicable)
              </li>
            </ul>
          </section>

          {/* Self-service Shortcuts */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3">
            <h2 className="text-lg font-black text-slate-900">Try Instant Self-Service First</h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Most questions resolve in under 30 seconds without waiting for an admin reply:
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link
                href="/my-tournaments"
                className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-4 py-2.5 text-xs transition-colors"
              >
                🔑 Find My Registrations &amp; IDP
              </Link>
              <Link
                href="/faq"
                className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-bold px-4 py-2.5 text-xs transition-colors"
              >
                ❓ Search FAQ
              </Link>
              <Link
                href="/refund-policy"
                className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-bold px-4 py-2.5 text-xs transition-colors"
              >
                ↩️ Refund &amp; Cancellation Policy
              </Link>
              <Link
                href="/fair-play"
                className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-bold px-4 py-2.5 text-xs transition-colors"
              >
                🛡️ Fair Play Rules
              </Link>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
