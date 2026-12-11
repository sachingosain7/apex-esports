import { supabase } from "@/lib/supabase";
import { compressChatImage } from "@/lib/lobbyComms";

const LOCAL_POSTER_MAP_KEY = "apex_event_posters_v1";
const LOCAL_CATEGORY_DEFAULTS_KEY = "apex_category_default_posters_v1";

export type CategoryPosterDefaults = {
  scrim?: string | null;
  tournament?: string | null;
  league?: string | null;
};

export function loadLocalPosterMap(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(LOCAL_POSTER_MAP_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

function saveLocalPosterMap(map: Record<string, string>) {
  if (typeof window === "undefined") return;
  try {
    // Keep up to 40 most recent entries to stay comfortably within localStorage quota
    const entries = Object.entries(map).slice(-40);
    localStorage.setItem(LOCAL_POSTER_MAP_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

export function loadCategoryDefaultPosters(): CategoryPosterDefaults {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(LOCAL_CATEGORY_DEFAULTS_KEY);
    if (raw) return JSON.parse(raw) || {};
  } catch {}
  return {};
}

export function saveCategoryDefaultPoster(
  kind: "scrim" | "tournament" | "league",
  posterUrl: string | null
) {
  if (typeof window === "undefined") return;
  try {
    const cur = loadCategoryDefaultPosters();
    const next = { ...cur, [kind]: posterUrl || null };
    localStorage.setItem(LOCAL_CATEGORY_DEFAULTS_KEY, JSON.stringify(next));
  } catch {}
}

/**
 * Compresses and uploads an Admin event poster (Scrim / Tournament / League).
 * Attempts Supabase Storage upload first, falling back cleanly to compressed DataURL.
 */
export async function uploadEventPosterImage(
  file: File,
  tag = "poster"
): Promise<string> {
  const { dataUrl, blob } = await compressChatImage(file, 1200, 0.82);

  try {
    const fileName = `posters/${tag}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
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
      if (pub?.publicUrl) return pub.publicUrl;
    }
  } catch {}

  return dataUrl;
}

/**
 * Saves `posterUrl` onto `events.poster_url` AND writes a fallback entry in
 * `points_tables` (match_number = 99) so posters display reliably on all browsers
 * even before `supabase_event_posters.sql` is applied.
 */
export async function savePosterForEvents(
  eventIds: string[],
  posterUrl: string | null
): Promise<void> {
  if (eventIds.length === 0) return;

  // 1. Update local cache
  const localMap = loadLocalPosterMap();
  eventIds.forEach((id) => {
    if (posterUrl) localMap[id] = posterUrl;
    else delete localMap[id];
  });
  saveLocalPosterMap(localMap);

  // 2. Primary: events.poster_url
  try {
    await supabase
      .from("events")
      .update({ poster_url: posterUrl })
      .in("id", eventIds);
  } catch {}

  // 3. Cross-device fallback: points_tables match_number = 99 (isolated from Match 1/2/3 scores)
  try {
    for (const evId of eventIds) {
      if (posterUrl) {
        await supabase.from("points_tables").upsert(
          {
            event_id: evId,
            match_number: 99,
            data: { poster_url: posterUrl },
            is_published: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "event_id,match_number" }
        );
      } else {
        await supabase
          .from("points_tables")
          .delete()
          .eq("event_id", evId)
          .eq("match_number", 99);
      }
    }
  } catch {}
}

/**
 * Fetches fallback posters for a list of event IDs (merged with events.poster_url).
 */
export async function fetchPosterFallbackMap(
  eventIds: string[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = { ...loadLocalPosterMap() };
  if (eventIds.length === 0) return result;

  try {
    const { data } = await supabase
      .from("points_tables")
      .select("event_id, data")
      .in("event_id", eventIds)
      .eq("match_number", 99);

    if (Array.isArray(data)) {
      data.forEach((row: { event_id: string; data: unknown }) => {
        const d = row.data as { poster_url?: string } | null;
        if (d?.poster_url) {
          result[row.event_id] = d.poster_url;
        }
      });
    }
  } catch {}

  return result;
}
