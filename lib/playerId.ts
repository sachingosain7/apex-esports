/**
 * Deterministic short Player ID & Username helper shared between Player Profile and Admin Directory.
 * Example: "UPR-8F3C1A"
 */
export function formatPlayerId(params: {
  userId?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}): string {
  const uid = (params.userId || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (uid.length >= 6) {
    return `UPR-${uid.slice(0, 6)}`;
  }
  const phone = (params.whatsapp || "").replace(/\D/g, "").slice(-10);
  if (phone.length >= 5) {
    return `UPR-W${phone.slice(-5)}`;
  }
  const mail = (params.email || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (mail.length >= 4) {
    return `UPR-E${mail.slice(0, 5)}`;
  }
  return "UPR-GUEST";
}

export function formatPlayerUsername(params: {
  ign?: string | null;
  displayName?: string | null;
  email?: string | null;
  squadName?: string | null;
}): string {
  const raw =
    params.ign?.trim() ||
    params.displayName?.trim() ||
    (params.email ? params.email.split("@")[0].trim() : "") ||
    params.squadName?.trim() ||
    "player";
  const cleaned = raw.replace(/^@+/, "").replace(/\s+/g, "_");
  return `@${cleaned}`;
}
