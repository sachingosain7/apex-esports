import { supabase } from "@/lib/supabase";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the UTC timestamp (ms) of the most recent 3:00 AM IST boundary
 * that has already passed relative to `nowMs`.
 *
 * Example (IST):
 * - At Dec 12, 01:24 AM IST -> returns Dec 11, 03:00:00 AM IST
 * - At Dec 12, 03:01 AM IST -> returns Dec 12, 03:00:00 AM IST
 */
export function getLatest3AmIstCutoffMs(nowMs: number = Date.now()): number {
  const istShifted = new Date(nowMs + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();
  const day = istShifted.getUTCDate();
  const hour = istShifted.getUTCHours();

  const today3AmShifted = Date.UTC(year, month, day, 3, 0, 0, 0);
  const cutoffShifted = hour < 3 ? today3AmShifted - DAY_MS : today3AmShifted;
  return cutoffShifted - IST_OFFSET_MS;
}

/**
 * Returns the UTC timestamp (ms) of the next upcoming 3:00 AM IST boundary.
 */
export function getNext3AmIstMs(nowMs: number = Date.now()): number {
  return getLatest3AmIstCutoffMs(nowMs) + DAY_MS;
}

export interface LifecycleEventLike {
  id: string;
  status: string;
  starts_at: string;
  is_published?: boolean;
  archived_at?: string | null;
}

/**
 * Returns true ONLY if the lobby is `completed` AND belongs to an esports day
 * whose 3:00 AM IST cutoff has already passed (starts_at < latest 3:00 AM IST).
 *
 * Open, live, draft, or cancelled lobbies NEVER return true here.
 */
export function isCompletedLobbyRemovedAfter3Am(
  event: LifecycleEventLike,
  nowMs: number = Date.now()
): boolean {
  if (!event) return false;
  // Strict rule: ONLY lobbies whose status is 'completed' are auto-removed
  if (event.status !== "completed") return false;

  if (event.archived_at) return true;

  const startsAtMs = event.starts_at ? new Date(event.starts_at).getTime() : NaN;
  if (Number.isNaN(startsAtMs)) return false;

  const cutoffMs = getLatest3AmIstCutoffMs(nowMs);
  return startsAtMs < cutoffMs;
}

/**
 * Runs the backend RPC + fallback update to mark completed lobbies
 * before the latest 3:00 AM IST cutoff as archived/unpublished in Supabase.
 * Non-completed lobbies (`open`, `live`, `cancelled`) are untouched.
 */
export async function syncAndRemoveCompletedLobbiesAfter3Am<T extends LifecycleEventLike>(
  events: T[],
  nowMs: number = Date.now()
): Promise<string[]> {
  try {
    await supabase.rpc("auto_update_lobby_statuses");
  } catch {
    // RPC may not exist yet if SQL migration hasn't been executed
  }

  // Ensure any 'live' lobby whose 3 matches finished (80m after start) is transitioned to 'completed'
  const concludedLiveIds = events
    .filter((ev) => {
      if (ev.status !== "live" || ev.archived_at) return false;
      const startMs = ev.starts_at ? new Date(ev.starts_at).getTime() : NaN;
      return !Number.isNaN(startMs) && nowMs >= startMs + 80 * 60 * 1000;
    })
    .map((ev) => ev.id);

  if (concludedLiveIds.length > 0) {
    try {
      await supabase
        .from("events")
        .update({ status: "completed" })
        .in("id", concludedLiveIds)
        .eq("status", "live");
    } catch {}
  }

  const expiredCompletedIds = events
    .filter((ev) => {
      const effectiveCompleted =
        ev.status === "completed" || concludedLiveIds.includes(ev.id);
      if (!effectiveCompleted || ev.archived_at) return false;
      return isCompletedLobbyRemovedAfter3Am({ ...ev, status: "completed" }, nowMs);
    })
    .map((ev) => ev.id);

  if (expiredCompletedIds.length > 0) {
    const nowIso = new Date(nowMs).toISOString();
    try {
      // Try setting both archived_at and is_published = false
      const { error } = await supabase
        .from("events")
        .update({ is_published: false, archived_at: nowIso })
        .in("id", expiredCompletedIds)
        .eq("status", "completed");

      if (error) {
        // Fallback if archived_at column hasn't been added yet
        await supabase
          .from("events")
          .update({ is_published: false })
          .in("id", expiredCompletedIds)
          .eq("status", "completed");
      }
    } catch {}
  }

  return expiredCompletedIds;
}
