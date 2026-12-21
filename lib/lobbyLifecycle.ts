import { supabase } from "@/lib/supabase";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

let lastAutoCleanupSyncMs = 0;

/**
 * Returns the UTC timestamp (ms) of the most recent 3:00 AM IST boundary
 * that has already passed relative to `nowMs`.
 *
 * Example (IST):
 * - At Dec 16, 11:00 PM IST -> returns Dec 16, 03:00:00 AM IST (16th lobbies still live)
 * - At Dec 17, 01:30 AM IST -> returns Dec 16, 03:00:00 AM IST (11-1 AM lobby still live)
 * - At Dec 17, 03:01 AM IST -> returns Dec 17, 03:00:00 AM IST (ALL Dec 16 daily scrim lobbies removed)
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
  kind?: string | null;
  status: string;
  starts_at: string;
  created_at?: string | null;
  is_published?: boolean;
  archived_at?: string | null;
}

/**
 * Strict 3:00 AM IST Daily Lobby Auto-Removal Rule:
 * - Applies ONLY to daily scrim lobbies (`kind === "scrim"`, or unset kind).
 * - Tournaments (`kind === "tournament"`) and Leagues (`kind === "league"`) are NEVER auto-removed at 3 AM.
 * - As soon as 3:00 AM IST passes on the next day, ALL previous-day daily lobbies (open, live, completed, or cancelled)
 *   whose `starts_at` is before the latest 3:00 AM IST cutoff are automatically removed from live listings.
 */
export function isCompletedLobbyRemovedAfter3Am(
  event: LifecycleEventLike,
  nowMs: number = Date.now()
): boolean {
  if (!event) return false;

  if (event.archived_at) return true;

  // NEVER auto-remove multi-day tournaments or leagues at 3:00 AM
  const kind = (event.kind || "scrim").toLowerCase();
  if (kind === "tournament" || kind === "league") {
    return false;
  }

  const startsAtMs = event.starts_at ? new Date(event.starts_at).getTime() : NaN;
  const fallbackCreatedMs = event.created_at ? new Date(event.created_at).getTime() : NaN;
  const targetMs = !Number.isNaN(startsAtMs) ? startsAtMs : fallbackCreatedMs;
  if (Number.isNaN(targetMs)) return false;

  const cutoffMs = getLatest3AmIstCutoffMs(nowMs);
  // Safety guard: NEVER auto-archive a lobby created during the CURRENT 3AM-3AM IST ops day.
  // Prevents newly created lobbies (even with an accidental AM/early time) from disappearing immediately.
  if (!Number.isNaN(fallbackCreatedMs) && fallbackCreatedMs >= cutoffMs) {
    return false;
  }
  return targetMs < cutoffMs;
}

/**
 * Archives expired previous-day daily scrim lobbies (`kind = "scrim"`) in Supabase after 3:00 AM IST.
 * Guarded with `canWriteDb` + 60s throttle so 1,000 concurrent public visitors NEVER spam database writes.
 */
export async function syncAndRemoveCompletedLobbiesAfter3Am<T extends LifecycleEventLike>(
  events: T[],
  nowMs: number = Date.now(),
  options?: { canWriteDb?: boolean }
): Promise<string[]> {
  const expiredScrimIds = events
    .filter((ev) => {
      if (ev.archived_at) return false;
      return isCompletedLobbyRemovedAfter3Am(ev, nowMs);
    })
    .map((ev) => ev.id);

  // Public visitors only filter instantaneously in-memory; Admin / throttled writes persist archival cleanly
  const canWrite = options?.canWriteDb !== false;
  if (!canWrite || nowMs - lastAutoCleanupSyncMs < 60_000) {
    return expiredScrimIds;
  }
  lastAutoCleanupSyncMs = nowMs;

  try {
    await supabase.rpc("auto_update_lobby_statuses");
  } catch {
    // RPC may not exist yet if SQL migration hasn't been executed
  }

  // Ensure concluded 'live' events transition cleanly to 'completed'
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

  if (expiredScrimIds.length > 0) {
    const nowIso = new Date(nowMs).toISOString();
    try {
      const { error } = await supabase
        .from("events")
        .update({ is_published: false, archived_at: nowIso })
        .in("id", expiredScrimIds);

      if (error) {
        await supabase
          .from("events")
          .update({ is_published: false })
          .in("id", expiredScrimIds);
      }
    } catch {}
  }

  return expiredScrimIds;
}
