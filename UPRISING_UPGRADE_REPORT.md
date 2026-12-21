# Uprising Esports — Master Upgrade Report
**Prepared by:** Senior Product Engineer review
**Date:** 2026-12-19
**Scope:** Full audit of `uprisingesports.vercel.app` + the codebase at `apex-esports` (Next.js 16 / React 19 / Supabase / Capacitor)
**Deliverable:** Analysis + prioritized work list. Implementation prompt for Trae lives in `UPRISING_TRAE_PROMPT.md`.

> How to use this: Section 3 (Critical Fixes) and Section 5 (Design & Motion) are the highest-ROI. Section 4 (Feature Gaps) is the "make it best-in-class" list. Section 8 gives the build order. Hand `UPRISING_TRAE_PROMPT.md` to Trae; keep this report as the reasoning behind it.

---

## 1. Executive summary

What you have is genuinely strong: a working, India-specific BGMI scrims platform with a **sophisticated payment layer** (Cashfree + manual UPI/UTR + wallet, all atomic), **real-time comms** (chat + WebRTC voice that survives navigation), a **10-tab admin console**, **AI assistance** (Gemini for screenshot/receipt parsing and support), and a **native Android shell**. That is more than most "scrims" competitors ship.

Where it falls short of "top-notch":

1. **A few real bugs/disconnects are live right now** — the navbar brand is truncated on desktop, and opening `/register` directly is a **dead-end** (empty white screen). Both hurt first impressions and conversion. (Section 3)
2. **It's an operations tool, not yet a retention/growth product.** There is no player career profile, no persistent rating/leaderboard, no automated points → prize flow, and no push notifications. These are the features that make players come back daily and make a scrims org look professional. (Section 4)
3. **The visual design is competent but static.** It reads "clean SaaS" rather than "esports arena." The good news: the foundations (dark navy `#0A1128` + gold `#FFB800`, Geist, an existing micro-animation CSS layer, glass nav) mean a **motion + iconography upgrade can be layered in without a redesign**. (Section 5)
4. **Technical debt will bite at scale** — 14 hand-run SQL files (no migrations), zero admin audit log, emoji-as-icons, and client-side admin checks. (Section 7)

**Recommended mindset:** keep the design language and *elevate* it — do not repaint. Add motion, replace emoji with a proper icon set, and layer the retention features behind it.

---

## 2. What's already built (inventory)

**Player-facing**
- Homepage (`app/page.tsx`): hero + live "squads locked today" pill, category/format/search/sort filters, tournament grid, separate leagues section, prize-distribution modal, public points-table modal, poster lightbox, registered-teams accordion, realtime refresh (jittered to avoid thundering herd), 3AM auto-cleanup of finished scrims.
- Register (`app/register/page.tsx`, ~2,400 lines): 4 phases — **Details → Pay → Pending → Confirmed**. Includes localStorage draft autosave, ban gate, existing-registration detection, early-bird pricing, "book additional slot", **3 payment paths** (wallet, Cashfree checkout, manual UPI QR + 12-digit UTR), UTR validation (RPC + table fallback), optional screenshot upload with **AI UTR auto-detect**, 5-min slot hold with auto-release, realtime status polling on the pending screen.
- My Tournaments (`app/my-tournaments/page.tsx`): lookup by UTR or WhatsApp phone, 3-tier fallback, registration cards with 3-match IDP, slot-shift request, history with date filters.
- Profile (`app/profile/page.tsx`): gamer identity card, copyable Player ID/username, editable IGN/UID/squad/role, bookings, self-service account deletion.
- Wallet (`components/AppWalletPanel.tsx`): recharge (Cashfree + manual UPI), withdraw to UPI/Paytm, history, ban display.
- IDP display (`components/MatchIDPSection.tsx`): 3-match room ID/password, per-match LOCKED/READY states, **anti-leak watermark**, copy buttons, email-the-IDP, join instructions.
- Points table (`components/PublicPointsTableModal.tsx`): BGIS 10-point scoring, podium, DQ/penalty handling, share-to-WhatsApp.
- AI support bot (`components/AISupportBot.tsx`), notification bell (`components/PlayerNotificationBell.tsx`), lobby comms hub with chat + voice (`components/LobbyCommsHub.tsx`), global persistent voice w/ PiP (`components/GlobalVoiceProvider.tsx`).

**Admin**
- `app/admin/page.tsx` (~8,900 lines), 10 role-gated tabs: **Today's Ops**, Bulk Generator, Live Lobbies & IDP, Slot & Squad Shift, Payments & UTR, Users/Wallet/Bans, Points & Results, Match Chat & Voice, Roles, Payment QR & Settings. Includes voice-call alerts, live payment alerts, broadcast templates (WhatsApp/Gmail), squad-shift modal, roster/slot manager, AI match-screenshot result parsing.

**Backend**
- 13 API routes: `admin/ops-overview`, `admin/users-and-wallet`, `notifications`, `account/delete`, `ai/{parse-match-screenshot,verify-payment-receipt,support-chat}`, `email/send-idp`, `wallet`, `wallet/pay-order`, `payments/{cashfree-webhook,create-cashfree-order,verify-cashfree}`.
- 24 `lib/` modules (atomic wallet via `wallet_apply` RPC, Cashfree server, rate limiting via Upstash, lobby lifecycle, WebRTC voice, Gemini, posters, notifications).
- 14 `supabase_*.sql` scripts (atomic wallet, oversell protection, RLS hardening, 3AM cleanup, 1000-user indexes).

**Native/CI**
- Capacitor Android app (`in.uprisingesport.app` v2.2 / versionCode 4), voice foreground service, PiP, hardware-back bridge, in-app APK update gate. GitHub Action builds a **debug** APK on push.

---

## 3. Critical fixes (do these first — P0)

These are live issues I verified against the deployed site and code.

| # | Issue | Evidence | Fix |
|---|-------|----------|-----|
| P0-1 | **Navbar brand truncated on desktop**: shows "Uprising Es…" | Live desktop screenshot; `app/page.tsx` L1339 `<span className="upr-logo-brand truncate">{ORG_NAME}</span>` | Remove `truncate` (or raise/remove the brand `max-w`), keep it for mobile only. Never truncate the brand. |
| P0-2 | **`/register` is a dead-end when opened directly** — full-screen empty page with a red "No tournaments selected." and no action | Live screenshot; `app/register/page.tsx` L2263 | If no lobby selected, render an inline **open-lobby picker** on `/register` (reuse home cards) or redirect to `/#tournaments` with a toast. Never show a bare empty state. |
| P0-3 | **APK update gate is armed but has no URL** — `forceUpdate:true`, `apkUrl:""` | `public/app-version.json` | Set `apkUrl` before shipping any newer `versionCode`, or lower `forceUpdate` to `false` until the APK is hosted. Otherwise users get a permanent update wall. |
| P0-4 | **Production hardening SQL not applied** | `supabase_production_hardening.sql` unrun (confirmed in project notes) | Run it — it installs the atomic `wallet_apply` RPC, oversell protection, and `admin_roles` RLS fix. Under high traffic the current wallet path can desync. |
| P0-5 | **"No active leagues right now" looks like a bug** | Live homepage | Hide the section when empty, or show an animated "Next season — dropping soon" card with a CTA. Don't show a sad empty box. |
| P0-6 | **Admin actions have no audit trail** | No audit table in any `supabase_*.sql` | Add `admin_audit_log` (actor, action, target, before/after, ts). Financial actions (refund, seizure, prize credit, ban) must be logged. |
| P0-7 | **Admin endpoints are unrated & client-guarded** | `app/api/admin/*` have no rate limit; many admin actions run client-side | Move mutations behind API routes with server-side role checks + rate limiting (reuse `lib/rateLimit.ts`). |

---

## 4. Feature gaps — make it best-in-class

Ranked by impact on **retention → revenue → trust**. Each has the *why*, the *flow*, and *where it lives*.

### P1 — Differentiators (build these to stand out)

**4.1 Player Career Profile + Public Stats Page** ⭐ highest impact
- *Why:* Direct competitor **Virtual Esports** markets "verifiable PR & TR record" as its core hook. Players stay where their growth is visible. You already have `lib/playerProfile.ts` and `lib/playerId.ts` — extend, don't rebuild.
- *Flow:* every confirmed registration + parsed result feeds a `player_stats` table (matches, wins, avg placement, kills, K/D, WWCDs, earnings). Public shareable route `/player/[id]` with an OG image card ("@handle · 42 matches · 3.8 K/D · ₹4,200 earned"). Link from IDP page and points table.
- *Where:* new `app/player/[id]/page.tsx`, `app/api/player/[id]/route.ts`, `supabase_player_stats.sql`.

**4.2 Persistent Ratings (PR / TR) + Season Leaderboards**
- *Why:* Turns casual scrimmers into a ranked community. Drives daily logins to "climb."
- *Flow:* compute PR (performance rating) from placement+kills per match, TR (tournament rating) from event placements. Store per ops-day; show weekly/season ladders. Public `/leaderboard` page with filter by mode/timeframe + podium animation.
- *Where:* `supabase_ratings.sql`, `app/leaderboard/page.tsx`, `app/api/leaderboard/route.ts`.

**4.3 Automated Points → Prize Distribution (with approval gate)**
- *Why:* Right now prize payout is fully manual and prize tables are hardcoded (`calculateDefaultPrizes()` in admin). This is the single biggest operational win.
- *Flow:* parsed final standings auto-compute points (you already have BGIS scoring) → admin reviews on the Points tab → "Approve payouts" credits winners' wallets via the existing atomic `wallet_apply` RPC → notification + receipt to each player. Keep a manual override.
- *Where:* `app/api/admin/distribute-prizes/route.ts`, extend `app/admin/page.tsx` points tab, `supabase_prize_payouts.sql`.

**4.4 Push Notifications (FCM)**
- *Why:* IDP drops, results, and payouts are time-critical. In-app-only notifications mean players who aren't in the app miss the room credentials → disputes and refunds.
- *Flow:* Wire FCM in the Android app (Google Services plugin is already conditionally referenced in `android/app/build.gradle`) + web push for PWA. Server sends on: IDP released, payment approved, results published, payout credited, lobby starting soon.
- *Where:* `lib/push.ts`, `app/api/push/register/route.ts`, Android `google-services.json` + a notify route.

**4.5 Dispute / Support Ticket System**
- *Why:* Currently disputes only happen over WhatsApp — untracked, unscalable. A ticket system creates accountability and evidence trails.
- *Flow:* Player opens a ticket from a registration (intruder, wrong result, payment issue), attaches the match screenshot, admin resolves with status (open → reviewing → resolved/rejected) and the outcome is logged. Reuse the `ISSUE_TAG_META` types already in `lib/lobbyComms.ts`.
- *Where:* `supabase_tickets.sql`, `app/api/tickets/route.ts`, player UI on `/my-tournaments`, admin tab.

**4.6 Dedicated, Shareable Results/Points Pages**
- *Why:* The points table is modal-only on the homepage — not shareable, not SEO-indexable. Players want to share "we topped the table" links.
- *Flow:* `/results` and `/results/[eventId]` pages with OG images + WhatsApp share, `Event` JSON-LD for SEO.
- *Where:* `app/results/page.tsx`, `app/results/[eventId]/page.tsx`.

### P2 — Pro polish & operations

- **4.7 Recurring lobby scheduler** — "every day at 8/9/10 PM" auto-create lobbies (extends the existing Bulk Generator).
- **4.8 Tournament brackets** — for the "Open leagues" promise: seeding, double-elim, grand finals, per-stage scheduling.
- **4.9 Team/roster management** — formal rosters with substitutes + substitution window, so "roster change" disputes shrink.
- **4.10 Admin analytics** — revenue trend, fill-rate per time slot, conversion funnel (view→book→pay), refund rate, repeat-player rate. Extend `ops-overview` from *now* to *trends*.
- **4.11 Referral / loyalty / coupon codes** — refer-a-squad credit, "3rd scrim free", promo codes for slow slots.
- **4.12 Winners wall / Hall of Fame** — social proof on the homepage (with animated cards).
- **4.13 Moderation tools** — chat timeout/mute/ban, message delete, profanity filter (today only tags exist).

### P3 — Growth & reach

- **4.14 Hindi (and Hinglish) language toggle** — big for the target audience; keep it a lightweight i18n dictionary, not a library.
- **4.15 Streaming/Discord integrations** — embed finals stream, Discord invite, community hub.
- **4.16 Sponsors & merch storefront** — sponsor slots for revenue + a simple merch/partner page.
- **4.17 SEO structured data** — `Event`, `Organization`, and `SportsTeam` JSON-LD; dynamic OG images per lobby (next/og).

---

## 5. Design & motion upgrade plan

**Principle:** *elevate, don't repaint.* Keep the dark-navy + gold identity. The current static feel comes from (a) emoji used as UI icons, (b) no hero motion, (c) hard light↔dark section transitions. Fix those three and it will read as a premium esports site.

> Note: an earlier project preference was "don't change the design, only function." You've now explicitly asked for design/animation ideas, so I've included them — but every item below is **layered and reversible** (new sections/classes), so nothing existing breaks. Recommend a feature flag `NEXT_PUBLIC_MOTION=on` so you can dial motion up/down without a redeploy of logic.

### 5.1 Design-system refresh (established tokens, no rebuild)

- **Iconography:** replace all emoji-in-UI (`🎮 📋 🏆 🎟️ 💬 🏦 …`) with a **consistent SVG set** (Lucide or a custom stroke set). This alone removes ~70% of the "amateur" feel. Keep emoji only inside WhatsApp/chat message text.
- **Color:** keep `#FFB800` (gold) + `#0A1128` (navy). Add **one** energetic accent gradient (electric indigo → cyan) for live/hero energy, used sparingly. Define a proper neutral ramp so the navy hero → light `#F4F6FB` content transition is intentional (currently abrupt).
- **Typography:** keep Geist for body. Add a **display font for headlines only** (e.g. Bebas Neue / Anton / a condensed heavy) to get that esports-poster energy on the hero + section titles. Do not change body text.
- **Surfaces & elevation:** standardize an 8pt spacing scale, a radius scale (8/12/16/24), and 3 elevation levels with consistent shadows/glass. Move from many ad-hoc Tailwind values to tokens in `app/globals.css`.
- **Dark-first:** make the *whole* site dark by default (the light content area is what makes it feel like a generic dashboard). Introduce a light option later.

### 5.2 Motion library choice (keeps bundle sane)

- **`motion` (Framer Motion v12)** → all React component animations (reveals, layout, hover, presence). This is the primary tool.
- **GSAP + ScrollTrigger** → only the *one* pinned scrollytelling section (How it Works). **Lazy-load it** so it never touches initial JS.
- **Lenis** → optional smooth scroll, lazy-loaded, disabled on reduced-motion.
- Rule: no full-page transition that adds >150ms of friction (research-backed: slow transitions kill conversion). Prefer fast, small, purposeful motion.
- **Mandatory:** every effect respects `prefers-reduced-motion` (you already do this in `globals.css` — keep it). Watch LCP on the hero.

### 5.3 The 15 hero/top animations to add (concrete, with placement)

1. **Kinetic hero headline** — "Pick a match. / Lock your squad." reveals word-by-word with a slight rise+blur-clear on load, then a slow ambient float. (Homepage hero)
2. **Animated aurora/mesh gradient + parallax grid** — the hero background grid drifts subtly on scroll; an aurora gradient slowly shifts hue. (Hero — you already have `upr-mesh-hero`)
3. **Cursor spotlight / magnetic primary CTA** — the "See tournaments" button subtly attracts toward the cursor; a soft radial spotlight follows it. (Hero CTAs)
4. **Live results marquee ticker** — an infinite horizontal marquee: "• UPR_ALPHA topped L1 · 14 kills • UPR_SIGMA won M2 …". Pure CSS/infinite loop. (Between hero and tournaments — huge "alive" signal)
5. **Count-up stat numbers** — the 4 telemetry stats (Lobbies, 30-Min UPI payout, IDP, Voice) count up when scrolled into view. (Hero stat bar)
6. **3D tilt + spotlight-border cards** — tournament cards tilt toward cursor with a moving highlight border (Aceternity-style). (Tournament grid)
7. **Scroll reveals (fade-up + stagger)** — every section fades/rises in with staggered children via `whileInView`. (Site-wide)
8. **Scroll progress bar / section rail** — thin gold progress bar at top; optional right-side section dots. (Site-wide)
9. **Pinned scrollytelling "How it works"** — the 4 steps pin while scroll scrubs through them (GSAP ScrollTrigger). Replaces the current dense static 4-card strip. (Homepage "How Uprising Works")
10. **Number scramble** — prize pool + standings numbers scramble-in on reveal. (Cards + points table)
11. **Live pulse** — animated concentric ring on the "LIVE NOW" badge (extend existing `glow-pulse`). (Cards)
12. **Poster Ken Burns** — poster images slow-zoom; hover pops with haptic on mobile. (Cards — `InteractivePoster` already does hover; add ambient Ken Burns)
13. **Confetti/burst on payment confirmed** — celebration on the success phase. (Register success)
14. **Animated countdown timers** — the slot-hold + IDP-release timers scale/pulse on the final 10s. (Register + IDP)
15. **Page transitions** — subtle fade/slide via `AnimatePresence` or the View Transitions API on navigation. (Site-wide)

**Bonus flourish:** animated section dividers (gradient shimmer line), an animated gradient border on the primary CTA, and a **scramble/glitch** effect on the 404 page.

### 5.4 Where motion should NOT go

- No auto-playing sound. No motion on form inputs. No looping animations inside the payment/UTR fields (distraction = lost UTR digits). Keep the **pay step calm and focused** — this is a money screen.

---

## 6. UX / conversion flow improvements

1. **Fix the register dead-end** (P0-2) — top priority.
2. **"What is a UTR?" microcopy + animated tooltip** — first-time UPI users don't know what a 12-digit UTR is. Add an inline animated help bubble with a mini screenshot ("Open GPay → tap the payment → look for the 12-digit reference"). Low effort, big drop-off reduction.
3. **Sticky order summary on desktop checkout** — players lose track of which lobby + amount they're paying for across the long register page.
4. **Reduce hero CTA overload** — 5 buttons compete for attention. Pick 2 primary ("See tournaments", "Paid? Get room details") and demote the rest to a text row.
5. **Exact IDP countdown, not "15 min before"** — show "Room ID unlocks in 14:32" with seconds. Removes anxiety-refresh loops.
6. **Persist the pending-verification state across devices** — currently the pending screen is localStorage/realtime; if a player closes the app they may not find it. Surface pending bookings prominently on `/my-tournaments` (phone login) and via the notification bell.
7. **Trust strip near payment** — payment-method logos, "verified payouts" badge, refund guarantee, and live "N squads paid today." You have the pieces; surface them at the pay step.
8. **First-run onboarding** — a 3-slide "how it works" overlay for first-time visitors (with "don't show again").
9. **Clear multi-lobby billing** — when a player selects several lobbies, show a running total and a single combined pay amount.
10. **Empty states everywhere** — audit every list for an on-brand, actionable empty state (home league section, results, leaderboard, tickets).

---

## 7. Backend / schema / infra & tech-debt

| Area | Issue | Recommendation |
|------|-------|----------------|
| Migrations | 14 hand-run `supabase_*.sql` files, no versioning | Adopt **Supabase CLI migrations** (or at minimum a numbered `migrations/` folder + a `schema_migrations` table). Stop pasting SQL manually — it's how prod drifts from repo. |
| Audit | No admin action log | `admin_audit_log` table + write on every financial/admin mutation. (P0-6) |
| Admin security | Client-side role checks; unrated admin APIs | Server-side role gate + `lib/rateLimit.ts` on all admin routes. (P0-7) |
| Scale | List endpoints load everything (users, payments) | Add pagination + indexes (you have `supabase_scalability_1000_users.sql`; extend it). |
| Money safety | Wallet races mitigated but hardening SQL unrun | Apply `supabase_production_hardening.sql`; add a reconciliation job (Cashfree payout ↔ wallet ledger). |
| Observability | No error tracking / structured logs | Add Sentry (web + native) and request logging with a request-id. Currently you're blind in prod. |
| Native release | Debug APK only, no signing / no AAB | Set up a **release signing** keystore + AAB for Play Store; add a release workflow. |
| Native crash/Push | No Crashlytics, no FCM | Add Firebase (Crashlytics + FCM) — also unlocks 4.4. |
| Voice scale | P2P WebRTC degrades past ~4–5 peers | For larger lobbies, plan an SFU later; short-term cap room size with a clear UI message. |
| Cold start | Homepage is heavy; lots of client logic | Move listing data to server components / ISR where possible; lazy-load GSAP/Three/Lenis. |
| Moderation | No chat moderation controls | Timeout/mute/delete + profanity filter (4.13). |

---

## 8. Prioritized roadmap (suggested build order)

**Phase 0 — Stabilize (highest ROI, smallest effort)**
- P0-1 navbar brand, P0-2 register dead-end, P0-3 apkUrl, P0-4 run hardening SQL, P0-5 empty league state, P0-6 audit log, P0-7 admin rate limit.
- *Exit criteria:* no truncated brand, `/register` direct visit is usable, hardening SQL applied, audit log capturing admin money actions.

**Phase 1 — Motion & design polish (visible "wow")**
- 5.1 icon set + tokens, 5.2 libraries, 5.3 items 1–8, 5.4 guards.
- *Exit criteria:* hero is kinetic, cards tilt/reveal, live ticker running, all motion reduced-motion safe, LCP unchanged.

**Phase 2 — Player value (retention)**
- 4.1 career profile, 4.2 PR/TR + leaderboard, 4.6 shareable results, 4.4 push notifications.
- *Exit criteria:* a player can see a shareable stats page and receive an IDP push.

**Phase 3 — Automation (operational ROI)**
- 4.3 automated points→prizes, 4.5 disputes, 4.10 analytics, 4.8 brackets.
- *Exit criteria:* admin approves computed payouts; disputes tracked; revenue trends visible.

**Phase 4 — Scale & growth**
- 4.7 scheduler, 4.11 referrals, 4.12 winners wall, 4.13 moderation, 4.14 Hindi, 4.15/4.16 integrations, 4.17 SEO/schema, release signing + AAB.

---

## 9. References & inspiration

- [ESPN-style esports website design breakdown — Muffin Group](https://muffingroup.com/blog/esports-website-design/)
- [BattleXO — scrims/ladder/payout platform reference](https://www.battlexo.com/)
- [Virtual Esports — BGMI PR/TR rating competitor (feature benchmark)](https://virtualesports.in/)
- [Gamerji — Indian esports app benchmark](https://www.gamerji.com/)
- [Scrim template — motion-driven landing conventions](https://www.rocket.new/templates/scrim-dynamic-esports-landing-page-template)
- [GSAP ScrollTrigger — pin/scrub/scrollytelling](https://gsap.com/scroll/)
- [GSAP animation examples (text, tilt, particles, cursors)](https://gsapvault.com/blog/gsap-animation-examples)
- [Animated libraries for Next.js/React 2026 (Motion + GSAP + Lenis)](https://snigdhachandrapaik.vercel.app/blogs/animated-website-libraries-nextjs-react)
- [GSAP effects catalog (spotlight cursor, waveforms)](https://gsapify.com/gsap-animations/)

---

## Appendix A — Verified live-site observations (2026-12-19)

- Desktop: navbar shows **"Uprising Es…"** (truncated). Hero is strong and legible; 5 CTAs cluster; feature strip is dense; "No active leagues" empty box visible; footer clean + professional; only 1 lobby live.
- Mobile: brand displays fully ("Uprising Esports"); hero + stat cards stack well; CTA cluster wraps busy.
- `/register` opened directly: **empty white page** with red "No tournaments selected. Please choose a lobby from the homepage." and no next step.
