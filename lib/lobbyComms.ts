import { supabase } from "@/lib/supabase";

export type LobbyChannelType = "general" | "private";
export type SenderRole = "captain" | "admin";
export type IssueTag = "intruder" | "query" | "slot_shift" | "hacker" | "announcement";
export type VoiceRoomPolicy = "stage" | "open" | "locked";
export type VoiceRequestStatus = "pending" | "approved" | "declined" | "ended";

export interface LobbyMessage {
  id: string;
  event_id: string;
  channel_type: LobbyChannelType;
  target_reg_id?: string | null; // Registration ID of the squad for private DM threads
  sender_role: SenderRole;
  sender_reg_id?: string | null;
  sender_name: string;
  sender_slot?: number | null;
  message: string;
  image_url?: string | null;
  issue_tag?: IssueTag | null;
  is_pinned?: boolean;
  is_deleted?: boolean;
  created_at: string;
}

export interface VoiceCallRequest {
  id: string;
  event_id: string;
  registration_id: string;
  team_name: string;
  slot_number?: number | null;
  reason: string;
  status: VoiceRequestStatus;
  host_note?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface VoicePeerState {
  peerId: string; // registration_id or "HOST_ADMIN"
  teamName: string;
  slotNumber?: number | null;
  role: SenderRole;
  isMuted: boolean;
  hasMicPermission: boolean; // In Stage Mode, host grants this
  handRaised: boolean;
  isSpeaking: boolean;
  listenOnly?: boolean;
  joinedAt: string;
}

export interface VerifiedSquadSummary {
  registration_id: string;
  team_name: string;
  slot_number?: number | null;
  whatsapp?: string | null;
}

export const ISSUE_TAG_META: Record<
  IssueTag,
  { label: string; badge: string; colorClass: string }
> = {
  intruder: {
    label: "Intruder in Slot",
    badge: "🚨 SLOT INTRUDER",
    colorClass: "bg-rose-100 text-rose-800 border-rose-300",
  },
  hacker: {
    label: "Cheater / Teaming",
    badge: "⚠️ HACKER REPORT",
    colorClass: "bg-amber-100 text-amber-900 border-amber-300",
  },
  slot_shift: {
    label: "Slot / Timing Help",
    badge: "🔄 SLOT HELP",
    colorClass: "bg-blue-100 text-blue-800 border-blue-300",
  },
  query: {
    label: "Match Query",
    badge: "❓ QUERY",
    colorClass: "bg-indigo-100 text-indigo-800 border-indigo-300",
  },
  announcement: {
    label: "Host Notice",
    badge: "📢 HOST NOTICE",
    colorClass: "bg-amber-400 text-slate-950 border-amber-500",
  },
};

export function createUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function formatChatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return "";
  }
}

/**
 * Compresses mobile screenshots/gallery photos cleanly so uploads work on 4G
 * and fit safely inside both Supabase Storage & Realtime DataURL fallbacks.
 */
export async function compressChatImage(
  file: File,
  maxDimension = 1080,
  quality = 0.78
): Promise<{ dataUrl: string; blob: Blob }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image format"));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unavailable"));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve({ dataUrl, blob });
            } else {
              reject(new Error("Failed to compress image"));
            }
          },
          "image/jpeg",
          quality
        );
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads compressed gallery photo to Supabase Storage bucket `lobby-chat-media`.
 * Seamlessly falls back to compressed JPEG DataURL if Storage bucket is not yet created.
 */
export async function uploadChatPhoto(eventId: string, file: File): Promise<string> {
  const { dataUrl, blob } = await compressChatImage(file);
  try {
    const fileName = `${eventId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { data, error } = await supabase.storage
      .from("lobby-chat-media")
      .upload(fileName, blob, {
        contentType: "image/jpeg",
        upsert: false,
      });

    if (!error && data?.path) {
      const { data: pub } = supabase.storage
        .from("lobby-chat-media")
        .getPublicUrl(data.path);
      if (pub?.publicUrl) {
        return pub.publicUrl;
      }
    }
  } catch {
    // Storage bucket fallback handled cleanly below
  }
  return dataUrl;
}

/**
 * Lightweight Web Audio API alert synthesizer (works offline without mp3 assets)
 */
export function playAlertTone(kind: "message" | "call_ring" | "call_granted" | "join") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const beep = (freq: number, start: number, dur: number, gainPeak = 0.08) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === "call_ring" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    if (kind === "message") {
      beep(880, now, 0.1, 0.05);
    } else if (kind === "join") {
      beep(523.25, now, 0.12, 0.05);
      beep(659.25, now + 0.1, 0.14, 0.06);
    } else if (kind === "call_granted") {
      beep(587.33, now, 0.12, 0.07);
      beep(880, now + 0.12, 0.2, 0.08);
    } else if (kind === "call_ring") {
      beep(784, now, 0.18, 0.09);
      beep(987.77, now + 0.2, 0.22, 0.09);
      beep(784, now + 0.45, 0.18, 0.09);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1200);
  } catch {}
}

// ─────────────────────────────────────────────────────────────────────────────
// Persistence Helpers (Supabase Postgres + LocalStorage Cache)
// ─────────────────────────────────────────────────────────────────────────────

const MSG_CACHE_PREFIX = "apex_lobby_msgs_";
const VOICE_REQ_CACHE_PREFIX = "apex_lobby_voice_reqs_";

export function loadCachedMessages(eventId: string): LobbyMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${MSG_CACHE_PREFIX}${eventId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function saveCachedMessages(eventId: string, messages: LobbyMessage[]) {
  if (typeof window === "undefined") return;
  try {
    // Keep last 120 messages cached locally per lobby to avoid quota limits
    const trimmed = messages.slice(-120);
    localStorage.setItem(`${MSG_CACHE_PREFIX}${eventId}`, JSON.stringify(trimmed));
  } catch {}
}

export async function fetchLobbyMessages(eventId: string): Promise<LobbyMessage[]> {
  const cached = loadCachedMessages(eventId);
  try {
    const { data, error } = await supabase
      .from("lobby_messages")
      .select("*")
      .eq("event_id", eventId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: true })
      .limit(150);

    if (!error && Array.isArray(data)) {
      const byId = new Map<string, LobbyMessage>();
      for (const m of cached) byId.set(m.id, m);
      for (const m of data as LobbyMessage[]) byId.set(m.id, m);
      const merged = Array.from(byId.values())
        .filter((m) => !m.is_deleted)
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      saveCachedMessages(eventId, merged);
      return merged;
    }
  } catch {}
  return cached;
}

export async function persistLobbyMessage(msg: LobbyMessage): Promise<void> {
  const existing = loadCachedMessages(msg.event_id);
  if (!existing.some((m) => m.id === msg.id)) {
    saveCachedMessages(msg.event_id, [...existing, msg]);
  }
  try {
    await supabase.from("lobby_messages").insert({
      id: msg.id,
      event_id: msg.event_id,
      channel_type: msg.channel_type,
      target_reg_id: msg.target_reg_id || null,
      sender_role: msg.sender_role,
      sender_reg_id: msg.sender_reg_id || null,
      sender_name: msg.sender_name,
      sender_slot: msg.sender_slot ?? null,
      message: msg.message,
      image_url: msg.image_url || null,
      issue_tag: msg.issue_tag || null,
      is_pinned: Boolean(msg.is_pinned),
      is_deleted: false,
      created_at: msg.created_at,
    });
  } catch {}
}

export async function updateMessagePinOrDelete(
  eventId: string,
  messageId: string,
  updates: { is_pinned?: boolean; is_deleted?: boolean }
): Promise<void> {
  const existing = loadCachedMessages(eventId);
  const next = existing
    .map((m) => (m.id === messageId ? { ...m, ...updates } : m))
    .filter((m) => !m.is_deleted);
  saveCachedMessages(eventId, next);

  try {
    await supabase.from("lobby_messages").update(updates).eq("id", messageId);
  } catch {}
}

export function loadCachedVoiceRequests(eventId: string): VoiceCallRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${VOICE_REQ_CACHE_PREFIX}${eventId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function saveCachedVoiceRequests(eventId: string, reqs: VoiceCallRequest[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${VOICE_REQ_CACHE_PREFIX}${eventId}`, JSON.stringify(reqs.slice(0, 40)));
  } catch {}
}

export async function fetchVoiceRequests(eventId: string): Promise<VoiceCallRequest[]> {
  const cached = loadCachedVoiceRequests(eventId);
  try {
    const { data, error } = await supabase
      .from("lobby_voice_requests")
      .select("*")
      .eq("event_id", eventId)
      .order("created_at", { ascending: false })
      .limit(40);

    if (!error && Array.isArray(data)) {
      const map = new Map<string, VoiceCallRequest>();
      for (const r of cached) map.set(r.id, r);
      for (const r of data as VoiceCallRequest[]) map.set(r.id, r);
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      saveCachedVoiceRequests(eventId, merged);
      return merged;
    }
  } catch {}
  return cached;
}

export async function persistVoiceRequest(req: VoiceCallRequest): Promise<void> {
  const existing = loadCachedVoiceRequests(req.event_id).filter((r) => r.id !== req.id);
  saveCachedVoiceRequests(req.event_id, [req, ...existing]);
  try {
    await supabase.from("lobby_voice_requests").upsert({
      id: req.id,
      event_id: req.event_id,
      registration_id: req.registration_id,
      team_name: req.team_name,
      slot_number: req.slot_number ?? null,
      reason: req.reason,
      status: req.status,
      host_note: req.host_note || null,
      created_at: req.created_at,
      updated_at: req.updated_at || req.created_at,
    });
  } catch {}
}
