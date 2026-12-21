import { ORG_NAME, SITE_URL } from "@/lib/config";

export async function shareContent(opts: {
  title: string;
  text: string;
  url?: string;
}): Promise<"shared" | "copied" | "failed"> {
  const fullCopy = opts.url && !opts.text.includes(opts.url)
    ? `${opts.text}\n${opts.url}`
    : opts.text;

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: opts.title,
        text: opts.text,
        url: opts.url,
      });
      return "shared";
    } catch (err: unknown) {
      // If user explicitly cancelled the OS share sheet, treat gracefully
      if ((err as { name?: string })?.name === "AbortError") {
        return "failed";
      }
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(fullCopy);
      return "copied";
    } catch {}
  }

  return "failed";
}

export function openWhatsAppShare(text: string) {
  if (typeof window === "undefined") return;
  window.open(
    `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`,
    "_blank",
    "noopener,noreferrer"
  );
}

export function buildGroupShareText(params: {
  lobbyTitle: string;
  lobbyTag?: string;
  whatsappGroupLink: string;
}): string {
  const tag = params.lobbyTag ? ` (${params.lobbyTag})` : "";
  return [
    `💬 *${ORG_NAME} — Official Lobby WhatsApp Group${tag}*`,
    `🎮 Match: ${params.lobbyTitle}`,
    `👉 Join Group: ${params.whatsappGroupLink}`,
    ``,
    `Join here to receive Room ID, Password & live host announcements!`,
  ].join("\n");
}

export function buildVoiceShareText(params: {
  lobbyTitle: string;
  eventId: string;
  channelTab?: "voice" | "general";
}): string {
  const tab = params.channelTab === "general" ? "general" : "voice";
  const url = `${SITE_URL}/comms?event=${encodeURIComponent(params.eventId)}&tab=${tab}`;
  return [
    `🎙️ *Join ${ORG_NAME} ${tab === "voice" ? "Discord Voice Chat" : "Match Chat"}!*`,
    `🎮 Lobby: ${params.lobbyTitle}`,
    `👉 Tap to Join Directly: ${url}`,
    ``,
    `Works with floating voice window over BGMI & other apps!`,
  ].join("\n");
}

export function buildIdpShareText(params: {
  lobbyTitle: string;
  teamName?: string;
  slotNumber?: number | null;
  whatsappGroupLink?: string | null;
  matches: {
    matchNumber: number;
    map: string;
    roomId: string | null;
    password: string | null;
    idpTime?: string | null;
    startTime?: string | null;
  }[];
}): string {
  const lines: string[] = [
    `🔑 *${ORG_NAME.toUpperCase()} — ROOM ID & PASSWORD*`,
    `🎮 *Lobby:* ${params.lobbyTitle}`,
  ];
  if (params.teamName) {
    lines.push(
      `👥 *Squad:* ${params.teamName}${params.slotNumber ? ` · Slot #${params.slotNumber}` : ""}`
    );
  }
  lines.push(`━━━━━━━━━━━━━━━━━━━━`);
  for (const m of params.matches) {
    lines.push(`🎯 *Match ${m.matchNumber} (${m.map})*`);
    lines.push(`🆔 Room ID: ${m.roomId || "Pending"}`);
    lines.push(`🔑 Password: ${m.password || "Pending"}`);
    if (m.idpTime || m.startTime) {
      lines.push(
        `⏰ ${m.idpTime ? `IDP: ${m.idpTime}` : ""}${m.idpTime && m.startTime ? " · " : ""}${
          m.startTime ? `Start: ${m.startTime}` : ""
        }`
      );
    }
    lines.push(``);
  }
  if (params.whatsappGroupLink) {
    lines.push(`💬 *Lobby WhatsApp Group:* ${params.whatsappGroupLink}`);
  }
  lines.push(`📲 View live in app: ${SITE_URL}/my-tournaments`);
  return lines.join("\n").trim();
}
