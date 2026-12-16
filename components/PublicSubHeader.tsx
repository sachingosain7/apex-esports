import Link from "next/link";
import { ORG_NAME } from "@/lib/config";

export function PublicSubHeader({ activePath }: { activePath?: string }) {
  const navItems = [
    { href: "/#tournaments", label: "Tournaments", icon: "🏆" },
    { href: "/how-it-works", label: "How it works", icon: "⚡" },
    { href: "/my-tournaments", label: "My registrations", icon: "🔑" },
    { href: "/comms", label: "Voice & Chat", icon: "🎙️" },
    { href: "/download-app", label: "Android App", icon: "📱" },
    { href: "/faq", label: "FAQ", icon: "❓" },
  ];

  return (
    <header className="upr-web-only sticky top-0 z-30 border-b border-white/10 bg-[#0A1128]/95 backdrop-blur-md text-white w-full">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-3 sm:px-6 py-3 gap-2 sm:gap-4">
        <Link
          href="/"
          className="upr-logo-wrap flex items-center gap-2 text-base sm:text-lg font-black tracking-tight shrink-0"
        >
          <img
            src="/uprising-logo.jpg"
            alt={`${ORG_NAME} Logo`}
            className="upr-logo-motion w-8 h-8 rounded-lg object-cover border border-amber-400/40 shrink-0"
          />
          <span className="upr-logo-brand truncate">{ORG_NAME}</span>
        </Link>

        <nav className="hidden md:flex items-center gap-5 text-xs sm:text-sm font-semibold text-slate-300">
          {navItems.map((item) => {
            const isActive = activePath === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`upr-pop-link transition-colors whitespace-nowrap ${
                  isActive ? "text-[#FFB800] font-bold" : "hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/my-tournaments"
            className="md:hidden inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-white/20 transition-all"
          >
            <span>🔑</span>
            <span>IDP</span>
          </Link>
          <Link
            href="/#tournaments"
            className="upr-shine inline-flex items-center gap-1.5 rounded-full bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-3.5 sm:px-4 py-1.5 text-xs shadow-sm transition-colors whitespace-nowrap"
          >
            <span>🎮</span>
            <span>Join Lobby</span>
          </Link>
        </div>
      </div>

      {/* Compact mobile horizontal quick-nav */}
      <div className="md:hidden border-t border-white/10 px-3 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar text-[11px] font-bold">
        {navItems.map((item) => {
          const isActive = activePath === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full transition-colors ${
                isActive
                  ? "bg-[#FFB800] text-slate-950 font-black"
                  : "bg-white/10 text-slate-200 hover:bg-white/15"
              }`}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </header>
  );
}
