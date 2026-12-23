"use client";

import Link from "next/link";
import {
  ORG_NAME,
  SUPPORT_EMAIL,
  SUPPORT_WHATSAPP,
  LEGAL_BUSINESS_NAME,
  PROPRIETOR_NAME,
  BUSINESS_ENTITY_TYPE,
  BUSINESS_ADDRESS,
  SUPPORT_PHONE,
  GSTIN,
  SOCIAL_INSTAGRAM_URL,
  SOCIAL_YOUTUBE_URL,
  SOCIAL_FACEBOOK_URL,
  SOCIAL_DISCORD_URL,
  SOCIAL_LINKTREE_URL,
} from "@/lib/config";

export function SiteFooter({
  showPreFooter = true,
  isAdmin = false,
  onOpenUtrModal,
}: {
  showPreFooter?: boolean;
  isAdmin?: boolean;
  onOpenUtrModal?: () => void;
}) {
  return (
    <div className="upr-web-only">
      {showPreFooter && (
        <section className="bg-gradient-to-r from-[#0F1B3D] via-[#13224A] to-[#0A1128] border-t border-slate-800/80 text-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
            <div className="space-y-1.5">
              <p className="text-[11px] font-black uppercase tracking-widest text-[#FFB800]">
                Built for the Underdogs
              </p>
              <h2 className="upr-pop-text text-xl sm:text-2xl font-black tracking-tight text-white">
                Ready to drop in?
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                Pick a BGMI lobby, pay by instant UPI QR, and receive your 3-Match IDP, Gmail
                notification, and live squad voice comms in minutes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full md:w-auto">
              <Link
                href="/how-it-works"
                className="upr-shine flex-1 sm:flex-none text-center rounded-xl border border-white/25 bg-white/10 hover:bg-white/15 text-white font-bold px-4 py-3 text-xs sm:text-sm transition-colors"
              >
                How it works
              </Link>
              <Link
                href="/#tournaments"
                className="upr-shine flex-1 sm:flex-none text-center rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-5 py-3 text-xs sm:text-sm shadow-lg shadow-amber-500/20 transition-colors inline-flex items-center justify-center gap-1.5"
              >
                <span>🏆</span>
                <span>See tournaments</span>
              </Link>
            </div>
          </div>
        </section>
      )}

      <footer className="bg-[#070E1E] text-slate-400 pt-12 pb-16 border-t border-slate-800 text-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 mb-10">
          {/* Col 1: Brand + Trust Badges */}
          <div className="space-y-3.5">
            <Link href="/" className="upr-logo-wrap flex items-center gap-2.5 font-black text-base text-white">
              <img
                src="/uprising-logo.jpg"
                alt={`${ORG_NAME} Logo`}
                className="upr-logo-motion w-8 h-8 rounded-lg object-cover border border-amber-400/40 shrink-0"
              />
              <span className="upr-logo-brand">{ORG_NAME}</span>
            </Link>
            <p className="text-slate-400 leading-relaxed">
              Custom-room tournaments, daily scrims &amp; leagues built for underdog squads. Fair
              rooms, clear 3-match schedules, auto Gmail IDPs, and fast UPI payouts.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="upr-pop-text inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                <span>✓</span>
                <span>UPI Payments</span>
              </span>
              <span className="upr-pop-text inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-bold text-[#FFB800]">
                <span>🛡️</span>
                <span>Verified Teams</span>
              </span>
            </div>
            <div className="pt-2 space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Official Channels
              </p>
              <div className="flex flex-wrap gap-1.5">
                <a
                  href={SOCIAL_INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-pink-500/35 bg-pink-500/10 hover:bg-pink-500/20 px-2.5 py-1 text-[11px] font-bold text-pink-300 transition-colors"
                >
                  <span>📸</span>
                  <span>Instagram</span>
                </a>
                <a
                  href={SOCIAL_YOUTUBE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1 text-[11px] font-bold text-red-300 transition-colors"
                >
                  <span>📺</span>
                  <span>YouTube</span>
                </a>
                <a
                  href={SOCIAL_FACEBOOK_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-500/35 bg-blue-500/10 hover:bg-blue-500/20 px-2.5 py-1 text-[11px] font-bold text-blue-300 transition-colors"
                >
                  <span>📘</span>
                  <span>Facebook</span>
                </a>
                <a
                  href={SOCIAL_DISCORD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 px-2.5 py-1 text-[11px] font-bold text-indigo-300 transition-colors"
                >
                  <span>🎮</span>
                  <span>Discord</span>
                </a>
                <a
                  href={SOCIAL_LINKTREE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition-colors"
                >
                  <span>🔗</span>
                  <span>Linktree</span>
                </a>
              </div>
            </div>
          </div>

          {/* Col 2: Explore */}
          <div className="space-y-2.5">
            <p className="text-white font-black text-xs uppercase tracking-wider">Explore</p>
            <ul className="space-y-2">
              <li>
                <Link href="/#tournaments" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>🎮</span>
                  <span>Tournaments &amp; Scrims</span>
                </Link>
              </li>
              <li>
                <Link href="/how-it-works" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>⚡</span>
                  <span>How it works</span>
                </Link>
              </li>
              <li>
                <Link href="/download-app" className="upr-pop-link hover:text-[#FFB800] text-amber-300 font-bold transition-colors inline-flex items-center gap-1.5">
                  <span>📱</span>
                  <span>Download Android App</span>
                </Link>
              </li>
              <li>
                <Link href="/comms" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>🎙️</span>
                  <span>Lobby Discord &amp; Voice</span>
                </Link>
              </li>
              <li>
                <Link href="/my-tournaments" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>🔑</span>
                  <span>My registrations &amp; IDP</span>
                </Link>
              </li>
              <li>
                <Link href="/about-us" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>ℹ️</span>
                  <span>About us</span>
                </Link>
              </li>
            </ul>
          </div>

          {/* Col 3: Help */}
          <div className="space-y-2.5">
            <p className="text-white font-black text-xs uppercase tracking-wider">Help</p>
            <ul className="space-y-2">
              <li>
                <Link href="/faq" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>❓</span>
                  <span>FAQ</span>
                </Link>
              </li>
              <li>
                <Link href="/contact-us" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>✉️</span>
                  <span>Contact us</span>
                </Link>
              </li>
              <li>
                <Link href="/fair-play" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>🛡️</span>
                  <span>Fair play rules</span>
                </Link>
              </li>
              <li>
                {onOpenUtrModal ? (
                  <button
                    type="button"
                    onClick={onOpenUtrModal}
                    className="upr-pop-link hover:text-[#FFB800] transition-colors inline-flex items-center gap-1.5 text-left cursor-pointer"
                  >
                    <span>🔍</span>
                    <span>UTR Room Finder</span>
                  </button>
                ) : (
                  <Link href="/comms" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                    <span>🎙️</span>
                    <span>Live Lobby Chat &amp; Voice</span>
                  </Link>
                )}
              </li>
            </ul>
            <div className="pt-1 text-[11px] text-slate-400 space-y-0.5">
              <p>
                Email:{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-slate-200 hover:text-white underline">
                  {SUPPORT_EMAIL}
                </a>
              </p>
              <p>
                WhatsApp:{" "}
                <a
                  href={`https://wa.me/${SUPPORT_WHATSAPP}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:underline font-semibold"
                >
                  +{SUPPORT_WHATSAPP}
                </a>
              </p>
            </div>
          </div>

          {/* Col 4: Legal */}
          <div className="space-y-2.5">
            <p className="text-white font-black text-xs uppercase tracking-wider">Legal</p>
            <ul className="space-y-2">
              <li>
                <Link href="/terms-and-conditions" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>📄</span>
                  <span>Terms and conditions</span>
                </Link>
              </li>
              <li>
                <Link href="/privacy-policy" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>🔒</span>
                  <span>Privacy policy</span>
                </Link>
              </li>
              <li>
                <Link href="/refund-policy" className="upr-pop-link hover:text-white transition-colors inline-flex items-center gap-1.5">
                  <span>↩️</span>
                  <span>Refund &amp; Cancellation Policy</span>
                </Link>
              </li>
              {isAdmin && (
                <li className="pt-1">
                  <Link href="/admin" className="upr-pop-link text-[#FFB800] hover:underline font-bold inline-flex items-center gap-1">
                    <span>⚡</span>
                    <span>Admin Command Center →</span>
                  </Link>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* Business & Legal Information (payment-gateway / KYC compliance) */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4 sm:p-5 mb-10">
            <p className="text-white font-black text-xs uppercase tracking-wider mb-3">
              Business &amp; Legal Information
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-2.5 text-[11px] leading-relaxed">
              <div>
                <p className="text-slate-500 font-bold uppercase tracking-wide">Legal Name</p>
                <p className="text-slate-200 font-semibold">{LEGAL_BUSINESS_NAME}</p>
                <p className="text-slate-400">({BUSINESS_ENTITY_TYPE} of {PROPRIETOR_NAME})</p>
              </div>
              <div>
                <p className="text-slate-500 font-bold uppercase tracking-wide">Registered Address</p>
                <p className="text-slate-200 font-semibold">{BUSINESS_ADDRESS}</p>
              </div>
              <div>
                <p className="text-slate-500 font-bold uppercase tracking-wide">Customer Care</p>
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="text-slate-200 font-semibold hover:text-white block">
                  {SUPPORT_PHONE}
                </a>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-slate-200 font-semibold hover:text-white block break-all">
                  {SUPPORT_EMAIL}
                </a>
              </div>
              <div>
                <p className="text-slate-500 font-bold uppercase tracking-wide">GSTIN</p>
                <p className="text-slate-200 font-semibold">{GSTIN || "Not Applicable"}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Copyright & Legal Trademark Disclaimer */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 border-t border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-slate-500">
          <div className="space-y-1">
            <p className="font-semibold text-slate-400">
              © 2026 {ORG_NAME}. All rights reserved.
            </p>
            <p className="text-[11px] leading-relaxed">
              BGMI is a trademark of KRAFTON, Inc. Free Fire is a trademark of Garena. {ORG_NAME}{" "}
              is an independent community organiser and is not affiliated with or endorsed by them.
            </p>
          </div>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="shrink-0 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 hover:text-white px-3.5 py-2 font-bold text-slate-300 transition-colors"
          >
            ^ Back to top
          </a>
        </div>
      </footer>
    </div>
  );
}
