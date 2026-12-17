"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ORG_NAME, SUPPORT_EMAIL } from "@/lib/config";
import { PublicSubHeader } from "@/components/PublicSubHeader";
import { SiteFooter } from "@/components/SiteFooter";

type FaqCategory = "all" | "registering" | "payment" | "after" | "prizes";

interface FaqItem {
  id: string;
  category: Exclude<FaqCategory, "all">;
  question: string;
  answer: string;
  shortcutLabel?: string;
  shortcutHref?: string;
}

const CATEGORY_LABELS: Record<FaqCategory, string> = {
  all: "All Questions",
  registering: "Registering",
  payment: "Payment & UTR",
  after: "After You Register",
  prizes: "Prizes & Fair Play",
};

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "how-to-register",
    category: "registering",
    question: "How do I register my squad?",
    answer:
      "Pick one or more open lobbies on the homepage, enter your Team Name and 10-digit WhatsApp number, and pay the entry fee via UPI QR. Once approved, your slot is locked and your 3-Match IDP, schedule, and WhatsApp group link unlock on My Registrations.",
    shortcutLabel: "Open Lobbies & Register →",
    shortcutHref: "/#tournaments",
  },
  {
    id: "multiple-lobbies",
    category: "registering",
    question: "Can I join more than one lobby in a single order?",
    answer:
      "Yes! Tap 'Select lobby' on multiple lobbies from the homepage and use the sticky bottom bar to register and pay one combined total in a single checkout order.",
    shortcutLabel: "Go to Quick Checkout →",
    shortcutHref: "/register",
  },
  {
    id: "leagues-wildcard",
    category: "registering",
    question: "How do leagues and multi-stage tournaments work?",
    answer:
      "Leagues and major tournaments run in stages or multiple lobbies. Check each event's poster, prize breakdown, and schedule badge on the card before booking. If later stages allow direct wildcard entry, they appear under Open Leagues.",
  },
  {
    id: "free-lobbies",
    category: "registering",
    question: "Are there free lobbies?",
    answer:
      "Yes—when promotional or community underdog lobbies have a Free (₹0) entry fee, checkout skips UPI payment and confirms your squad slot directly.",
  },
  {
    id: "group-full",
    category: "registering",
    question: "A lobby says FULL / SOLD OUT. What can I do?",
    answer:
      "Pick the next open time slot on the homepage (hosts publish back-to-back lobbies throughout the day) or use Filter tabs to view upcoming scrims with open slots.",
    shortcutLabel: "Check Other Open Lobbies →",
    shortcutHref: "/#tournaments",
  },
  {
    id: "change-team-name",
    category: "registering",
    question: "Can I change my team name or request a slot shift after registering?",
    answer:
      "Minor roster/team-name corrections or slot-shift requests before IDP drop can be handled directly by admins. Message us on Lobby Comms Chat or WhatsApp with your Order ID and WhatsApp number.",
    shortcutLabel: "Open Lobby Comms →",
    shortcutHref: "/comms",
  },
  {
    id: "how-do-i-pay",
    category: "payment",
    question: "How do I pay the entry fee?",
    answer:
      "At checkout, scan the dynamic UPI QR code using PhonePe, Google Pay, Paytm, or any UPI app—or tap the mobile 'Pay via UPI App' button. Then enter your 12-digit UTR / Transaction Reference ID (or upload your payment screenshot) to lock your slot.",
  },
  {
    id: "qr-expiry",
    category: "payment",
    question: "How long does the payment QR code last?",
    answer:
      "Each checkout QR session is valid for 5 minutes while your slot hold is reserved. Always finish paying before the timer hits zero; if it expires, refresh the checkout to start a fresh hold.",
  },
  {
    id: "paid-page-stuck",
    category: "payment",
    question: "I paid and entered my UTR, when is my slot confirmed?",
    answer:
      "Submitted UTRs trigger instant admin notification and verification. Your registration shows as Verified usually within 1–5 minutes, and you receive an in-app bell notification as well.",
    shortcutLabel: "Check My Verification Status →",
    shortcutHref: "/my-tournaments",
  },
  {
    id: "money-deducted-not-confirmed",
    category: "payment",
    question: "Money was deducted from my bank, but my registration is still pending or failed.",
    answer:
      "First open My Registrations and search with your 12-digit UTR or WhatsApp number. If it is not verified within 10 minutes, send your Order ID, WhatsApp number, UTR, and payment screenshot via Contact Us.",
    shortcutLabel: "Contact Payment Support →",
    shortcutHref: "/contact-us",
  },
  {
    id: "paid-twice",
    category: "payment",
    question: "I accidentally paid twice for the same order.",
    answer:
      "Do not worry—duplicate payments for the same order are refunded in full after verification. Check our Refund Policy and message support with both UTR numbers.",
    shortcutLabel: "View Refund & Cancellation Policy →",
    shortcutHref: "/refund-policy",
  },
  {
    id: "is-paying-safe",
    category: "payment",
    question: "Is paying on this website safe?",
    answer:
      "Yes. Payments go directly through standard NPCI UPI verification without storing card numbers or net-banking passwords on our servers. Verified payments and refund rules are transparently documented.",
  },
  {
    id: "where-is-idp",
    category: "after",
    question: "Where do I get my Room ID, Password (IDP), and WhatsApp group link?",
    answer:
      "Open My Registrations and look up your registered WhatsApp number or UTR. Once verified, you see your assigned Slot Number, 3-Match Room ID & Password with 1-click copy, and WhatsApp group link. If you signed in with Gmail, IDPs are also delivered by email.",
    shortcutLabel: "Open My Registrations & IDP →",
    shortcutHref: "/my-tournaments",
  },
  {
    id: "find-registrations-later",
    category: "after",
    question: "How do I find my bookings later?",
    answer:
      "Visit My Registrations anytime and enter your 10-digit WhatsApp number or 12-digit UTR—or view all saved bookings inside your Profile.",
    shortcutLabel: "View My Bookings →",
    shortcutHref: "/my-tournaments",
  },
  {
    id: "idp-vs-start",
    category: "after",
    question: "What do IDP Time and Start Time mean?",
    answer:
      "IDP Time is when the custom room opens and credentials drop (usually 6–15 minutes early). Start Time is when the plane launches. Be inside your assigned slot (#5–#25) at least 5 minutes before Start Time.",
    shortcutLabel: "View Full Guide →",
    shortcutHref: "/how-it-works",
  },
  {
    id: "slot-hijacked",
    category: "after",
    question: "What if someone else is sitting in my allotted slot inside the BGMI room?",
    answer:
      "Open Live Lobby Comms Chat or Voice Room (/comms) right away and drop your Slot Number and team name with a screenshot. Hosts monitor match rooms live and kick unauthorized players immediately.",
    shortcutLabel: "Open Lobby Chat & Voice →",
    shortcutHref: "/comms",
  },
  {
    id: "share-with-teammates",
    category: "after",
    question: "Can I share my registration details with my squadmates?",
    answer:
      "Yes—you can share your slot number and lobby timings with your 3 squad teammates, but NEVER leak the Room ID & Password publicly outside your registered squad (sharing IDP with non-registered players leads to ban without refund).",
  },
  {
    id: "how-winnings-paid",
    category: "prizes",
    question: "How fast and where are cash winnings paid?",
    answer:
      "Top-position cash prizes are verified right after Match 3 via final standings and Points Table screenshots, then sent via direct UPI to the winning captain within 30 minutes of match completion.",
  },
  {
    id: "cheating-hackers",
    category: "prizes",
    question: "What happens if someone uses hacks, macros, teaming, or emulators?",
    answer:
      "Zero tolerance. Confirmed cheaters, teaming squads, or unapproved emulator players are immediately disqualified, lose any prize eligibility without refund, and get permanently banned from Uprising Esports.",
    shortcutLabel: "Read Fair Play Rules →",
    shortcutHref: "/fair-play",
  },
  {
    id: "disputes",
    category: "prizes",
    question: "Who decides match or points disputes?",
    answer:
      "Hosts and tournament admins review match logs, slot records, and player-submitted screen recordings or deathcam clips. Submit proof within 15 minutes of match end on Lobby Comms or Contact Us; organiser decisions are final.",
  },
];

export default function FaqPage() {
  const [category, setCategory] = useState<FaqCategory>("all");
  const [query, setQuery] = useState("");
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({
    "how-to-register": true,
    "where-is-idp": true,
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const toggle = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setAllOpen = (open: boolean) => {
    const next: Record<string, boolean> = {};
    filtered.forEach((f) => {
      next[f.id] = open;
    });
    setOpenIds(next);
  };

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6FB] text-slate-900">
      <PublicSubHeader activePath="/faq" />

      <section className="bg-[#0A1128] text-white py-10 sm:py-14 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-[#FFB800]">
            <span>❓</span>
            <span>Help Center · {ORG_NAME}</span>
          </span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight">
            Frequently Asked Questions
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
            Quick answers about registering, UPI payments, UTR verification, Gmail &amp; live IDP
            delivery, and fair play—plus direct shortcuts to every tool.
          </p>
        </div>
      </section>

      <main className="flex-1 py-8 sm:py-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-5">
          {/* Search + Controls */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any question (e.g. UTR, QR, IDP, refund, slot)..."
                className="flex-1 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white px-4 py-2.5 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-600"
              />
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setAllOpen(true)}
                  className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Expand all
                </button>
                <button
                  type="button"
                  onClick={() => setAllOpen(false)}
                  className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Collapse all
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(CATEGORY_LABELS) as FaqCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition-colors cursor-pointer ${
                    category === cat
                      ? "bg-[#0A1128] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          {/* Accordion List */}
          <div className="space-y-2.5">
            {filtered.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-2">
                <p className="text-sm font-bold text-slate-700">
                  No FAQ matched &ldquo;{query}&rdquo;
                </p>
                <p className="text-xs text-slate-500">
                  Ask our AI Support bot (bottom-right) or reach host support on Contact Us.
                </p>
              </div>
            ) : (
              filtered.map((item) => {
                const isOpen = Boolean(openIds[item.id]);
                return (
                  <div
                    key={item.id}
                    className="upr-pop-subcard rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggle(item.id)}
                      className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <span className="upr-pop-text text-xs sm:text-sm font-extrabold text-slate-900">
                        {item.question}
                      </span>
                      <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-700 font-black text-sm flex items-center justify-center shrink-0">
                        {isOpen ? "−" : "+"}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-slate-100 space-y-3">
                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                          {item.answer}
                        </p>
                        {item.shortcutHref && item.shortcutLabel && (
                          <Link
                            href={item.shortcutHref}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 font-bold px-3 py-1.5 text-xs transition-colors"
                          >
                            {item.shortcutLabel}
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Still Stuck Box */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
            <div>
              <p className="text-sm font-black text-slate-900">Still stuck with an order?</p>
              <p className="text-xs text-slate-600">
                Contact us with your WhatsApp number &amp; 12-digit UTR at{" "}
                <span className="font-semibold">{SUPPORT_EMAIL}</span>.
              </p>
            </div>
            <Link
              href="/contact-us"
              className="shrink-0 rounded-xl bg-[#0A1128] hover:bg-slate-800 text-white font-black px-4 py-2.5 text-xs sm:text-sm transition-colors"
            >
              Contact Us →
            </Link>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
