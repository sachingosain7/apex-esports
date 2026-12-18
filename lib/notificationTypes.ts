// ============================================================
// Uprising Esports — Notification shared types & display metadata.
// PURE module (no server imports) so it can be used from client
// components and server routes alike.
// ============================================================

export type NotificationAudience = "user" | "admin";
export type NotificationPriority = "low" | "normal" | "high";

/** A notification as delivered to the client. */
export interface NotificationDTO {
  id: string;
  audience: NotificationAudience;
  category: string;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  eventId: string | null;
  priority: NotificationPriority;
  requiresAction: boolean;
  read: boolean;
  createdAt: string;
  meta: Record<string, unknown>;
}

export interface NotificationCounts {
  unread: number;
  byCategory: Record<string, number>;
}

export interface NotificationFeed {
  isAdmin: boolean;
  items: NotificationDTO[];
  userUnread: number;
  adminUnread: number;
  adminByCategory: Record<string, number>;
  schemaMissing?: boolean;
}

/** Per-category display metadata (label shown in tabs, icon, accent colour). */
export const CATEGORY_META: Record<string, { label: string; icon: string; tone: string }> = {
  payments: { label: "Payments", icon: "💳", tone: "amber" },
  slot: { label: "Bookings", icon: "🎫", tone: "emerald" },
  idp: { label: "Room IDP", icon: "🔑", tone: "sky" },
  lobby: { label: "Lobbies", icon: "🎮", tone: "violet" },
  wallet: { label: "Wallet", icon: "👛", tone: "emerald" },
  recharges: { label: "Top-ups", icon: "➕", tone: "amber" },
  withdrawals: { label: "Payouts", icon: "🏧", tone: "rose" },
  account: { label: "Account", icon: "🛡️", tone: "slate" },
  reminder: { label: "Reminders", icon: "⏰", tone: "amber" },
  fact: { label: "Tips", icon: "💡", tone: "sky" },
};

export function categoryMeta(category: string) {
  return CATEGORY_META[category] || { label: category, icon: "🔔", tone: "slate" };
}

/** Workflow tabs for a logged-in PLAYER. */
export const PLAYER_TABS: { id: string; label: string; cats: string[] | null }[] = [
  { id: "all", label: "All", cats: null },
  { id: "bookings", label: "Bookings", cats: ["slot", "lobby"] },
  { id: "payments", label: "Payments", cats: ["payments"] },
  { id: "idp", label: "Room IDP", cats: ["idp"] },
  { id: "wallet", label: "Wallet", cats: ["wallet"] },
  { id: "messages", label: "Tips", cats: ["reminder", "fact"] },
  { id: "account", label: "Account", cats: ["account"] },
];

/** Workflow tabs for an ADMIN — grouped by the exact task flow to action. */
export const ADMIN_TABS: { id: string; label: string; cats: string[] | null }[] = [
  { id: "all", label: "All tasks", cats: null },
  { id: "payments", label: "Payments", cats: ["payments"] },
  { id: "lobbies", label: "Lobbies", cats: ["slot", "idp", "lobby"] },
  { id: "recharges", label: "Top-ups", cats: ["recharges"] },
  { id: "withdrawals", label: "Payouts", cats: ["withdrawals"] },
  { id: "account", label: "Users", cats: ["account"] },
];

/**
 * Build the list of recipient keys (wallet keys) a caller can own.
 * Mirrors lib/cashfreeServer.ts resolveWalletKey() so notifications
 * created for a booking (keyed by phone/uid) can be located here.
 */
export function buildRecipientKeys(params: {
  userId?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}): string[] {
  const keys: string[] = [];
  const uid = (params.userId || "").trim();
  if (uid.length > 4) keys.push(`u:${uid}`);

  const digits = (params.whatsapp || "").replace(/\D/g, "");
  if (digits.length >= 10) keys.push(`w:${digits.slice(-10)}`);

  const email = (params.email || "").trim().toLowerCase();
  if (email.includes("@")) keys.push(`e:${email}`);

  return Array.from(new Set(keys));
}

/** All plausible stored phone formats for lookup. */
export function phoneVariants(raw: string): string[] {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.length < 10) return [];
  const p10 = digits.slice(-10);
  return [p10, `91${p10}`, `+91${p10}`];
}
