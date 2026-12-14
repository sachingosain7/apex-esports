import type { Metadata } from "next";
import Link from "next/link";
import { ORG_NAME } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Fair Play Rules",
  description: `Official competitive integrity & Fair Play rules for all ${ORG_NAME} BGMI custom rooms, scrims, tournaments, and leagues.`,
};

const SECTIONS = [
  {
    num: "1",
    title: "Play on Your Own Merit",
    points: [
      "No hacks, cheats, aim-assists, config edits, GFX mods, scripts, macros, or third-party injectors.",
      "No exploiting map glitches, rock/wall clipping, or game bugs for tactical advantage.",
      "Mobile smartphones ONLY unless an event explicitly permits tablets. Emulators and unapproved peripherals are strictly prohibited.",
    ],
  },
  {
    num: "2",
    title: "Play as One Squad, Against Everyone Else",
    points: [
      "Zero teaming, sparing, or pre-arranged rotation/kill deals with rival teams.",
      "No intentional kill feeding, stream-sniping, or ghosting via streams, Discord calls, or spectator accounts.",
    ],
  },
  {
    num: "3",
    title: "Accounts, Slot Discipline & Players",
    points: [
      "Join strictly in your assigned Slot Number (#5–#25). Sitting in another squad's slot or Slots 1–4 results in an instant kick.",
      "Use the same Team Name you registered with and keep player in-game names respectful.",
      "Each player competes on their own account—no account sharing, smurfing, or unapproved mid-match substitutes.",
    ],
  },
  {
    num: "4",
    title: "Rooms, Timings & Evidence",
    points: [
      "Retrieve your Room ID & Password on My Registrations / Gmail / Lobby WhatsApp group 15 minutes early.",
      "Join the room at least 5 minutes before Start Time. Late squads risk losing slot priority with no refund.",
      "Player-side internet lag, ping spikes, or device crashes do not pause or restart a lobby.",
      "Keep match end-screen screenshots and deathcam/screen-recording proof for any dispute.",
    ],
  },
  {
    num: "5",
    title: "Conduct & Credential Security",
    points: [
      "Never leak or forward Room ID & Passwords outside your registered squad.",
      "Zero harassment, abusive language, spam links, or promotions inside lobby chats, voice rooms, or WhatsApp groups.",
    ],
  },
  {
    num: "6",
    title: "Penalties & Enforcement",
    points: [
      "Rule violations result in warnings, kill/point deductions, match disqualification, prize forfeiture, and permanent platform bans.",
      "Disqualified teams forfeit entry fees without refund. Host & admin decisions after reviewing evidence are final.",
    ],
  },
  {
    num: "7",
    title: "Reporting Violations or Slot Intrusion",
    points: [
      "If someone steals your slot inside the room, alert admins immediately inside Live Lobby Comms (/comms).",
      "For post-match hacker/teaming reports, send screen recording & match details within 15 minutes via Contact Us.",
    ],
  },
];

export default function FairPlayPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/fair-play" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>🛡️</span>
            <span>Competitive Integrity</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">Fair Play Rules</h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Every lobby should be won purely on gunskill and IGL strategy. By registering, your
            entire squad agrees to these rules. · Last updated: December 2026
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-4">
          {SECTIONS.map((sec) => (
            <section
              key={sec.num}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-2.5"
            >
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                {sec.num}. {sec.title}
              </h2>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 list-disc pl-5 leading-relaxed">
                {sec.points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </section>
          ))}

          <div className="rounded-2xl border border-indigo-200 bg-white p-5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <p className="text-xs sm:text-sm font-bold text-slate-700">
              Need to kick a slot intruder right now or report a rule breaker?
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/comms"
                className="rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white font-black px-4 py-2 text-xs transition-colors"
              >
                🎙️ Live Lobby Comms
              </Link>
              <Link
                href="/contact-us"
                className="rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2 text-xs transition-colors"
              >
                Submit Report →
              </Link>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
