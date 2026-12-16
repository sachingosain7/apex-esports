"use client";

import { supabase } from "@/lib/supabase";

export type PlayerRole = "IGL" | "Assaulter" | "Support" | "Sniper" | "All-Rounder";

export interface PlayerProfileData {
  displayName: string;
  ign: string;
  bgmiUid: string;
  squadName: string;
  role: PlayerRole;
  whatsapp: string;
  avatarEmoji: string;
}

export const AVATAR_EMOJIS = ["🦅", "👑", "⚡", "🔥", "🎯", "🛡️", "🐺", "🎮"];
export const PLAYER_ROLES: PlayerRole[] = ["IGL", "Assaulter", "Support", "Sniper", "All-Rounder"];

export const PLAYER_PROFILE_STORAGE_KEY = "apex_player_profile_v1";
const TEAM_STORAGE_KEY = "apex_saved_team_name";
const WA_STORAGE_KEY = "apex_saved_whatsapp";

export const DEFAULT_PLAYER_PROFILE: PlayerProfileData = {
  displayName: "",
  ign: "",
  bgmiUid: "",
  squadName: "",
  role: "Assaulter",
  whatsapp: "",
  avatarEmoji: "🦅",
};

export function loadLocalPlayerProfile(): PlayerProfileData {
  if (typeof window === "undefined") return { ...DEFAULT_PLAYER_PROFILE };
  try {
    const raw = localStorage.getItem(PLAYER_PROFILE_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PlayerProfileData>) : {};
    const savedTeam = localStorage.getItem(TEAM_STORAGE_KEY) || "";
    const savedWa = (localStorage.getItem(WA_STORAGE_KEY) || "").replace(/\D/g, "").slice(-10);

    return {
      displayName: parsed.displayName || "",
      ign: parsed.ign || "",
      bgmiUid: parsed.bgmiUid || "",
      squadName: parsed.squadName || savedTeam || "",
      role: (parsed.role as PlayerRole) || "Assaulter",
      whatsapp: (parsed.whatsapp || savedWa || "").replace(/\D/g, "").slice(-10),
      avatarEmoji: parsed.avatarEmoji || "🦅",
    };
  } catch {
    return { ...DEFAULT_PLAYER_PROFILE };
  }
}

export function saveLocalPlayerProfile(profile: PlayerProfileData) {
  if (typeof window === "undefined") return;
  const cleanWa = profile.whatsapp.replace(/\D/g, "").slice(-10);
  const normalized: PlayerProfileData = {
    ...profile,
    whatsapp: cleanWa,
  };
  try {
    localStorage.setItem(PLAYER_PROFILE_STORAGE_KEY, JSON.stringify(normalized));
    if (normalized.squadName.trim()) {
      localStorage.setItem(TEAM_STORAGE_KEY, normalized.squadName.trim());
    }
    if (cleanWa.length === 10) {
      localStorage.setItem(WA_STORAGE_KEY, cleanWa);
    }
    window.dispatchEvent(new CustomEvent("uprising-profile-updated", { detail: normalized }));
  } catch {}
}

export async function loadSyncedPlayerProfile(): Promise<{
  profile: PlayerProfileData;
  email: string | null;
  isAdmin: boolean;
}> {
  const local = loadLocalPlayerProfile();
  try {
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user) {
      return { profile: local, email: null, isAdmin: false };
    }

    const meta = (user.user_metadata || {}) as Record<string, string | undefined>;
    const merged: PlayerProfileData = {
      displayName: meta.display_name || meta.full_name || meta.name || local.displayName || "",
      ign: meta.ign || local.ign || "",
      bgmiUid: meta.bgmi_uid || local.bgmiUid || "",
      squadName: meta.squad_name || local.squadName || "",
      role: (meta.role as PlayerRole) || local.role || "Assaulter",
      whatsapp: (meta.whatsapp || local.whatsapp || "").replace(/\D/g, "").slice(-10),
      avatarEmoji: meta.avatar_emoji || local.avatarEmoji || "🦅",
    };
    saveLocalPlayerProfile(merged);

    const { data: roleRows } = await supabase
      .from("admin_roles")
      .select("role")
      .eq("user_id", user.id);

    return {
      profile: merged,
      email: user.email ?? null,
      isAdmin: Boolean(roleRows && roleRows.length > 0),
    };
  } catch {
    return { profile: local, email: null, isAdmin: false };
  }
}

export async function saveSyncedPlayerProfile(profile: PlayerProfileData): Promise<{
  savedToCloud: boolean;
  error?: string;
}> {
  saveLocalPlayerProfile(profile);
  try {
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      return { savedToCloud: false };
    }
    const cleanWa = profile.whatsapp.replace(/\D/g, "").slice(-10);
    const { error } = await supabase.auth.updateUser({
      data: {
        display_name: profile.displayName.trim(),
        ign: profile.ign.trim(),
        bgmi_uid: profile.bgmiUid.trim(),
        squad_name: profile.squadName.trim(),
        role: profile.role,
        whatsapp: cleanWa,
        avatar_emoji: profile.avatarEmoji,
      },
    });
    if (error) {
      return { savedToCloud: false, error: error.message };
    }
    return { savedToCloud: true };
  } catch (err) {
    return { savedToCloud: false, error: err instanceof Error ? err.message : "Could not sync cloud profile" };
  }
}
