import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME, SUPPORT_EMAIL } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `How ${ORG_NAME} collects, uses, and protects your team name, WhatsApp number, Gmail login, and UPI UTR payment verification records.`,
};

export default function PrivacyPolicyPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/privacy-policy" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>🔒</span>
            <span>Data Protection &amp; Privacy</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">Privacy Policy</h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Last updated: December 2026 · Plain-English explanation of what we store and why.
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 shadow-sm space-y-6 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                1. Information We Collect
              </h2>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>Squad &amp; Contact Details:</strong> Team Name and 10-digit WhatsApp
                  number submitted during lobby registration.
                </li>
                <li>
                  <strong>Optional Account Email (Google Sign-In):</strong> Your email address when
                  you sign in to track bookings or receive automated 3-Match IDP alerts in Gmail.
                </li>
                <li>
                  <strong>Payment Proof:</strong> Order IDs, 12-digit UPI UTR numbers, and receipt
                  screenshots uploaded for entry verification. We never ask for or store card PINs,
                  UPI PINs, or bank passwords.
                </li>
                <li>
                  <strong>Support &amp; Comms Messages:</strong> Messages, images, or live lobby
                  chat reports shared in Lobby Comms or support channels.
                </li>
              </ul>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                2. How We Use Your Data
              </h2>
              <p>
                We use your details solely to verify UPI entry fees, publish your team on official
                slot lists (with WhatsApp numbers masked publicly like{" "}
                <code>+91 98••••••10</code>), deliver Room ID &amp; Passwords, transfer cash
                prizes, and prevent fraud or Fair Play violations.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                3. Cookies &amp; Local Browser Storage
              </h2>
              <p>
                We use secure authentication cookies (Supabase Auth) and browser{" "}
                <code>localStorage</code> to remember your saved Team Name, WhatsApp number, lobby
                cart selections, and notification read status so mobile checkouts stay fast.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                4. Third-Party Services
              </h2>
              <p>
                Our infrastructure relies on trusted cloud services for authentication/database
                storage (Supabase), hosting (Vercel), and transactional email delivery where enabled.
                We never sell or rent player data to third-party advertisers.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                5. Your Rights &amp; Deletion Requests
              </h2>
              <p>
                You can view your past bookings under{" "}
                <Link href="/profile" className="text-blue-600 font-bold underline">
                  My Profile
                </Link>{" "}
                or request corrections/deletion of personal details by emailing{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    `${ORG_NAME} Privacy Request`
                  )}`}
                  className="text-blue-600 font-bold underline"
                >
                  {SUPPORT_EMAIL}
                </a>
                .
              </p>
              <p>
                <strong>Delete your account:</strong> signed-in players can permanently delete
                their account, profile and wallet data at any time from{" "}
                <Link href="/profile" className="text-blue-600 font-bold underline">
                  My Profile &rarr; Danger Zone &rarr; Delete My Account
                </Link>
                . A deletion can also be requested by email using the address above. Payment and
                order records are retained for accounting, tax and fraud-prevention purposes as
                required by law, and are unlinked from your deleted account.
              </p>
            </section>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
