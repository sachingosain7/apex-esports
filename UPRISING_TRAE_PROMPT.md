# TRAE IMPLEMENTATION PROMPT — Uprising Esports Upgrade

> Paste this whole file into Trae as the task prompt. It is written to be executed phase by phase.
> Do Phase 0 completely and stop for review before starting any other phase.

---

## ROLE

You are a senior product engineer working on **Uprising Esports**, a production India-focused BGMI scrims & tournament platform. Stack: **Next.js 16 (App Router) + React 19 + Tailwind v4 + Supabase (auth/DB/RLS/Realtime/Storage) + Capacitor 9 (Android) + Cashfree (UPI)**. Hosted on **Vercel**; Android APKs built via **GitHub Actions**. Repo root: `apex-esports`. The admin console is `app/admin/page.tsx`.

Read `UPRISING_UPGRADE_REPORT.md` in the repo root first — it contains the full reasoning, evidence, and priorities behind every task below.

## NON-NEGOTIABLE RULES (apply to every phase)

1. **Do NOT redesign existing screens.** Keep the current layout, colors, and component structure. The design work is *additive* (motion, icons) and reversible.
2. **Preserve the brand:** dark navy `#0A1128` + gold `#FFB800`, Geist font, glass navbar.
3. **Never break the wallet money path.** All wallet mutations go through the atomic `wallet_apply()` RPC. No client-side read-modify-write on balances.
4. **Server-side role checks** for any admin mutation. Never trust the client for admin authorization.
5. **Every animation must respect `prefers-reduced-motion`.** No effect may add more than ~150ms of interaction friction.
6. **Keep the payment/UTR step visually calm** — no looping motion on the money screen.
7. **Do not change the DB schema destructively.** New tables/columns only; make SQL idempotent.
8. After each phase, run `npm run build` and `npm run lint`; both must pass. Do not commit secrets (`SUPABASE_SERVICE_ROLE_KEY`, Cashfree keys, `.env`).
9. Work in small commits per task, with clear messages.

---

## PHASE 0 — STABILIZE (do this first, then STOP for review)

### Task 0.1 — Fix truncated navbar brand
- File: `app/page.tsx` L1339 — `<span className="upr-logo-brand truncate">{ORG_NAME}</span>` (and the `upr-logo-brand` rule in `app/globals.css`).
- Remove the desktop truncation so the full brand "Uprising Esports" always shows on desktop. If layout space is tight, reduce nav link padding or hide secondary links at mid widths — **never truncate the brand**.
- Acceptance: at 1280–1440px the full brand name is visible; no ellipsis.

### Task 0.2 — Fix the `/register` dead-end
- File: `app/register/page.tsx` L2263 (`setFetchError("No tournaments selected...")`).
- When `/register` is opened with no selected lobby, do NOT show a bare red error on an empty page. Instead render an inline **open-lobby picker** (reuse the homepage tournament cards) so the user can pick and continue, OR redirect to `/#tournaments` with a toast "Pick a lobby to continue." Preserve selection→register flow.
- Acceptance: visiting `/register` directly is fully usable — a visitor can select a lobby and reach the payment step without going back to the homepage manually.

### Task 0.3 — Fix the APK update gate
- File: `public/app-version.json`.
- `apkUrl` is empty while `forceUpdate` is `true`. Set `forceUpdate` to `false` until a real APK URL exists, OR populate `apkUrl`. Add a comment note. Ensure `lib/appUpdate.ts` degrades gracefully when `apkUrl` is empty (show a dismissible "visit site" message instead of a hard wall).
- Acceptance: no user can be permanently blocked by an empty update prompt.

### Task 0.4 — Apply production hardening (verify, do not edit blindly)
- Confirm `supabase_production_hardening.sql` defines the atomic `wallet_apply()` RPC + oversell protection + `admin_roles` RLS fix. If anything is missing, add it. Output a short note telling the operator to run it in the Supabase SQL editor.
- Acceptance: a one-paragraph "run this SQL" instruction is produced; no destructive change.

### Task 0.5 — Empty-state polish
- Homepage "Open leagues" (and any list) must never render an empty gray box. When empty, render an on-brand animated "Next season — dropping soon" card with a CTA.
- Acceptance: no visible "sad empty box" on any public list.

### Task 0.6 — Admin audit log
- Add idempotent SQL `supabase_admin_audit_log.sql`: table `admin_audit_log(id, actor_id, actor_email, action, target_type, target_id, meta jsonb, created_at)`; service-role only (deny anon/authenticated; RLS enabled with no policies).
- Write a helper `lib/auditLog.ts` and call it from every admin money/safety mutation: refund/credit/seize wallet, process recharge, process withdrawal, ban/unban, role grant/revoke, squad shift, purge slots, prize payout.
- Acceptance: performing each of those admin actions writes exactly one audit row.

### Task 0.7 — Rate-limit + server-guard admin APIs
- Apply `lib/rateLimit.ts` to all `app/api/admin/*` routes and move any admin mutation that currently runs client-side into a server route with a server-side admin role check.
- Acceptance: admin routes return 429 under burst; no admin mutation trusts a client-provided role.

**STOP after Phase 0. Report what changed and wait for go-ahead.**

---

## PHASE 1 — DESIGN & MOTION POLISH (additive, reversible)

Install the minimum: `motion` (Framer Motion v12). Add `gsap` + `lenis` **only** for Task 1.9, and **lazy-load** them (dynamic import inside the component; never in the initial bundle).

Guard everything behind a flag `NEXT_PUBLIC_MOTION` (default `on`), and honor `prefers-reduced-motion`.

### Task 1.1 — Icon system
- Replace all emoji used as UI icons (nav, tabs, feature cards, buttons) with a consistent SVG set (Lucide). Keep emoji only inside chat/WhatsApp message text. Do not change icon sizes/positions structurally.

### Task 1.2 — Design tokens
- In `app/globals.css`, define tokens: neutral ramp, radius scale (8/12/16/24), 3 elevation levels, one accent gradient (indigo→cyan, used sparingly). Refactor repeated Tailwind values to tokens gradually — no visual regressions.

### Task 1.3 — Kinetic hero headline
- `app/page.tsx` hero: reveal "Pick a match." / "Lock your squad." word-by-word (rise + blur-clear) using `motion`, then a slow ambient float. Reduced-motion → static.

### Task 1.4 — Hero background motion
- Enhance `upr-mesh-hero`: slow aurora gradient hue shift + subtle parallax on the grid tied to scroll. Keep it GPU-cheap (transform/opacity only).

### Task 1.5 — Magnetic + spotlight CTA
- Primary hero CTA ("See tournaments") subtly follows the cursor; a soft radial spotlight follows it. Desktop only; disabled on touch.

### Task 1.6 — Live results marquee ticker
- New component `components/LiveResultsTicker.tsx`: infinite horizontal marquee of recent results ("• UPR_ALPHA topped L1 · 14 kills"). Data from the existing public registrations/results feed; graceful if empty. Place between hero and the tournament grid.

### Task 1.7 — Count-up stat numbers
- Hero telemetry stats count up when in view (IntersectionObserver + `motion`).

### Task 1.8 — Card tilt + spotlight border
- Tournament cards in `app/page.tsx`: subtle 3D tilt toward cursor + moving highlight border. Disable on touch & reduced-motion.

### Task 1.9 — Pinned scrollytelling "How it works"
- Replace the dense static 4-card strip with a pinned, scroll-scrubbed sequence (GSAP ScrollTrigger, lazy-loaded). 4 steps: Register → Pay → IDP → Comms. Reduced-motion → fall back to a plain stacked list.

### Task 1.10 — Scroll reveals + progress
- Site-wide `whileInView` fade-up with stagger for sections; thin gold scroll-progress bar. Stagger capped so nothing feels slow.

### Task 1.11 — Micro-motion set
- Add: number scramble on prize pool/standings; enhanced LIVE pulse ring; poster Ken Burns (`InteractivePoster`); confetti on register success; timer pulse in final 10s; animated gradient CTA border; subtle page transitions.

**Acceptance for Phase 1:** hero is kinetic, ticker runs, cards tilt, scrollytelling works, everything reduced-motion safe, `next build` passes, and measured LCP is not worse than before (verify with Lighthouse).

---

## PHASE 2 — PLAYER VALUE (retention)

### Task 2.1 — Player Career Profile
- SQL `supabase_player_stats.sql`: `player_stats(player_key, matches, wins, wwcd, total_kills, avg_placement, kd, earnings_paise, updated_at)`.
- Feed it from confirmed registrations + parsed results.
- New `app/player/[id]/page.tsx` + `app/api/player/[id]/route.ts`. Public, shareable, with a dynamic OG image card (`next/og`). Link from IDP page and points table.

### Task 2.2 — PR/TR Ratings + Leaderboards
- SQL `supabase_ratings.sql`: per-ops-day PR (from placement+kills) and TR (from event placements).
- New `app/leaderboard/page.tsx` + `app/api/leaderboard/route.ts`: filter by mode/timeframe, animated podium.

### Task 2.3 — Push notifications (FCM)
- Add Firebase (Crashlytics + FCM). Android `google-services.json` wiring; web push for PWA.
- New `lib/push.ts`, `app/api/push/register/route.ts`, and a server notify helper. Send on: IDP released, payment approved, results published, payout credited, lobby starting soon.

### Task 2.4 — Shareable results pages + SEO
- `app/results/page.tsx` and `app/results/[eventId]/page.tsx` with OG images, WhatsApp share, and `Event` JSON-LD. Add `Organization`/`SportsTeam` JSON-LD site-wide.

**Acceptance:** a player has a shareable stats page, can climb a public leaderboard, and receives an IDP push notification.

---

## PHASE 3 — AUTOMATION (operational ROI)

### Task 3.1 — Automated points → prize payout (approval-gated)
- Final standings (existing BGIS scoring + parsed results) auto-compute prizes. Admin reviews on the Points tab → "Approve payouts" credits winners via the atomic `wallet_apply` RPC. Every payout writes to `admin_audit_log` + notifies the player. Keep manual override.
- New `app/api/admin/distribute-prizes/route.ts`, SQL `supabase_prize_payouts.sql`.

### Task 3.2 — Dispute/ticket system
- SQL `supabase_tickets.sql`; `app/api/tickets/route.ts`; player UI on `/my-tournaments`; admin tab. Reuse `ISSUE_TAG_META` from `lib/lobbyComms.ts`. Status flow: open → reviewing → resolved/rejected, outcome logged.

### Task 3.3 — Admin analytics (trends)
- Extend `ops-overview` from a "now" snapshot to trends: revenue by day, fill-rate per time slot, conversion funnel (view→book→pay), refund rate, repeat-player rate. Add a charts view in the admin dashboard (reuse `components/*` chart patterns; keep it light).

### Task 3.4 — Tournament brackets (for leagues)
- Seeding, double-elim, grand finals, per-stage scheduling for the "Open leagues" promise.

**Acceptance:** admin can approve computed payouts, disputes are tracked end-to-end, and trend analytics are visible.

---

## PHASE 4 — SCALE & GROWTH

- 4.1 Recurring lobby scheduler (extend Bulk Generator: "every day at 8/9/10 PM").
- 4.2 Referral/loyalty/coupon codes.
- 4.3 Winners wall / Hall of Fame on homepage (animated cards).
- 4.4 Chat moderation: timeout/mute/ban, message delete, profanity filter.
- 4.5 Hindi/Hinglish language toggle (lightweight dictionary, not a heavy i18n lib).
- 4.6 Streaming + Discord integrations; sponsors & merch page.
- 4.7 Android **release signing** + AAB for Play Store; add a release workflow (currently debug-only).

---

## DEFINITION OF DONE (all phases)

- `npm run build` and `npm run lint` pass.
- No regressions to the wallet/payment/UTR flow (test: register → pay → pending → confirmed).
- All motion reduced-motion safe; no interaction friction > 150ms.
- New SQL files are idempotent and documented as "run in Supabase SQL editor."
- No secrets committed; no destructive DB changes.
- Each task is its own commit with a conventional message.

## FIRST ACTION

Start with **Phase 0, Task 0.1**. Then proceed through Phase 0 in order and stop for review.
