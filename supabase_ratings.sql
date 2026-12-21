-- ============================================================================
-- Uprising Esports — PR / TR Ratings + Season Leaderboards (Phase 2.2)
-- Run this in the Supabase SQL editor.
--
-- NOTE: run supabase_player_stats.sql first (or alongside) — the leaderboard
-- function below LEFT JOINs public.player_stats for matches/earnings display.
--
-- Creates (all idempotent — safe to run repeatedly, nothing destructive):
--   * public.player_ratings                  — per (player, ops_day) PR/TR
--   * public.player_ratings_recompute(date)  — idempotent recompute
--   * public.uprising_leaderboard(mode, timeframe, limit) — ranked players
--
-- Ratings (both derived from published points_tables, BGIS scoring):
--   PR (performance rating)  — mean per-match score (placement points + kills)
--   TR (tournament rating)   — mean per-event percentile finish (0–100)
--
-- RLS: public SELECT only (anon + authenticated). Writes are service-role only
-- (the service role bypasses RLS and no write policy is granted).
-- ============================================================================

-- ── Shared helpers (identical to supabase_player_stats.sql so this file is
--    self-contained regardless of ordering) ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.uprising_player_key(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(
    trim(both '_' from regexp_replace(lower(trim(both from coalesce(p_text, ''))), '[^a-z0-9]+', '_', 'g')),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.uprising_place_points(p_rank int)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_rank = 1 THEN 10
    WHEN p_rank = 2 THEN 6
    WHEN p_rank = 3 THEN 5
    WHEN p_rank = 4 THEN 4
    WHEN p_rank = 5 THEN 3
    WHEN p_rank = 6 THEN 2
    WHEN p_rank IN (7, 8) THEN 1
    ELSE 0
  END;
$$;

-- ── Per-ops-day ratings table ───────────────────────────────────────────────
-- "ops_day" is the IST calendar date of the event's start (matches the app's
-- daily scrim rhythm). One row per (player, day).
CREATE TABLE IF NOT EXISTS public.player_ratings (
  player_key text NOT NULL,
  ops_day    date NOT NULL,
  pr         numeric NOT NULL DEFAULT 0,
  tr         numeric NOT NULL DEFAULT 0,
  matches    int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_key, ops_day)
);

ALTER TABLE public.player_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_ratings_public_read" ON public.player_ratings;
CREATE POLICY "player_ratings_public_read" ON public.player_ratings
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON public.player_ratings TO anon, authenticated;

-- ── Idempotent recompute ────────────────────────────────────────────────────
-- Recomputes ratings for a single ops day, or for every day that has published
-- results when p_ops_day IS NULL. Upserts on (player_key, ops_day), so repeated
-- calls are always safe.
CREATE OR REPLACE FUNCTION public.player_ratings_recompute(p_ops_day date DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days  date[];
  d       date;
  v_rows  int;
  v_total int := 0;
BEGIN
  IF p_ops_day IS NULL THEN
    SELECT array_agg(DISTINCT (ev.starts_at AT TIME ZONE 'Asia/Kolkata')::date)
      INTO v_days
    FROM public.events ev
    JOIN public.points_tables pt ON pt.event_id = ev.id AND pt.is_published;

    IF v_days IS NULL THEN
      RETURN 0;
    END IF;
  ELSE
    v_days := ARRAY[p_ops_day];
  END IF;

  FOREACH d IN ARRAY v_days LOOP
    WITH day_matches AS (
      SELECT
        uprising_player_key(elem->>'teamName') AS player_key,
        pt.event_id AS event_id,
        coalesce((elem->>'rank')::int, 99) AS rank_no,
        coalesce((elem->>'kills')::int, 0) AS kills,
        coalesce((elem->>'disqualified')::boolean, false) AS dq
      FROM public.points_tables pt
      JOIN public.events ev ON ev.id = pt.event_id
      CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
      WHERE pt.is_published
        AND jsonb_typeof(pt.data) = 'array'
        AND coalesce(elem->>'teamName', '') <> ''
        AND (ev.starts_at AT TIME ZONE 'Asia/Kolkata')::date = d
    ),
    match_pr AS (
      SELECT
        player_key,
        avg(CASE WHEN dq THEN 0 ELSE uprising_place_points(rank_no) + kills END)::numeric AS pr,
        count(*) AS matches
      FROM day_matches
      WHERE player_key IS NOT NULL
      GROUP BY player_key
    ),
    event_points AS (
      SELECT
        player_key,
        event_id,
        sum(CASE WHEN dq THEN 0 ELSE uprising_place_points(rank_no) + kills END)::numeric AS event_points
      FROM day_matches
      WHERE player_key IS NOT NULL
      GROUP BY player_key, event_id
    ),
    event_tr AS (
      SELECT
        player_key,
        event_id,
        count(*) OVER (PARTITION BY event_id) AS teams,
        rank() OVER (PARTITION BY event_id ORDER BY event_points DESC) AS finish_rank
      FROM event_points
    ),
    tr_agg AS (
      SELECT
        player_key,
        avg((teams - finish_rank + 1)::numeric / greatest(teams, 1) * 100)::numeric AS tr
      FROM event_tr
      GROUP BY player_key
    )
    INSERT INTO public.player_ratings (player_key, ops_day, pr, tr, matches, updated_at)
    SELECT
      mp.player_key,
      d,
      round(mp.pr, 2),
      round(coalesce(ta.tr, mp.pr), 2),
      mp.matches,
      now()
    FROM match_pr mp
    LEFT JOIN tr_agg ta ON ta.player_key = mp.player_key
    ON CONFLICT (player_key, ops_day) DO UPDATE SET
      pr         = EXCLUDED.pr,
      tr         = EXCLUDED.tr,
      matches    = EXCLUDED.matches,
      updated_at = now();

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_total := v_total + v_rows;
  END LOOP;

  RETURN v_total;
END;
$$;

-- ── Leaderboard ─────────────────────────────────────────────────────────────
-- Ranked players for the public /leaderboard page.
--   p_mode      — 'solo' | 'duo' | 'squad' | NULL (matches events.mode loosely)
--   p_timeframe — 'week' (last 7 ops-days) | 'season' (last 90) | 'all'
--   p_limit     — max rows
-- Ranking blends TR (70%) and PR (30%). Returns [] (empty set) when no ratings
-- exist yet, so the API degrades gracefully instead of erroring.
CREATE OR REPLACE FUNCTION public.uprising_leaderboard(
  p_mode      text DEFAULT NULL,
  p_timeframe text DEFAULT 'all',
  p_limit     int  DEFAULT 100
)
RETURNS TABLE (
  player_key    text,
  handle        text,
  matches       int,
  wins          int,
  wwcd          int,
  total_kills   int,
  kd            numeric,
  avg_placement numeric,
  earnings_paise bigint,
  pr            numeric,
  tr            numeric,
  rating        numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH day_window AS (
  SELECT CASE
    WHEN lower(coalesce(p_timeframe, 'all')) = 'week'   THEN (CURRENT_DATE - INTERVAL '6 days')::date
    WHEN lower(coalesce(p_timeframe, 'all')) = 'season' THEN (CURRENT_DATE - INTERVAL '89 days')::date
    ELSE DATE '1970-01-01'
  END AS from_day
),
mode_keys AS (
  SELECT DISTINCT uprising_player_key(elem->>'teamName') AS player_key
  FROM public.points_tables pt
  JOIN public.events ev ON ev.id = pt.event_id
  CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
  WHERE pt.is_published
    AND jsonb_typeof(pt.data) = 'array'
    AND coalesce(elem->>'teamName', '') <> ''
    AND (p_mode IS NULL OR p_mode = '' OR lower(ev.mode) LIKE '%' || lower(p_mode) || '%')
),
ratings_agg AS (
  SELECT
    r.player_key,
    round(avg(r.pr), 2) AS pr,
    round(avg(r.tr), 2) AS tr,
    sum(r.matches)::int AS rating_matches
  FROM public.player_ratings r, day_window w
  WHERE r.ops_day >= w.from_day
  GROUP BY r.player_key
),
name_map AS (
  SELECT uprising_player_key(elem->>'teamName') AS player_key, max(elem->>'teamName') AS handle
  FROM public.points_tables pt
  CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
  WHERE pt.is_published
    AND jsonb_typeof(pt.data) = 'array'
    AND coalesce(elem->>'teamName', '') <> ''
  GROUP BY 1
)
SELECT
  ra.player_key,
  coalesce(nm.handle, ra.player_key) AS handle,
  coalesce(nullif(ps.matches, 0), ra.rating_matches, 0) AS matches,
  coalesce(ps.wins, 0) AS wins,
  coalesce(ps.wwcd, 0) AS wwcd,
  coalesce(ps.total_kills, 0) AS total_kills,
  coalesce(ps.kd, 0) AS kd,
  coalesce(ps.avg_placement, 0) AS avg_placement,
  coalesce(ps.earnings_paise, 0) AS earnings_paise,
  ra.pr,
  ra.tr,
  round(coalesce(ra.tr, 0) * 0.7 + coalesce(ra.pr, 0) * 0.3, 2) AS rating
FROM ratings_agg ra
LEFT JOIN public.player_stats ps ON ps.player_key = ra.player_key
LEFT JOIN name_map nm ON nm.player_key = ra.player_key
WHERE (p_mode IS NULL OR p_mode = '' OR ra.player_key IN (SELECT player_key FROM mode_keys))
ORDER BY rating DESC NULLS LAST, ra.rating_matches DESC
LIMIT greatest(1, coalesce(p_limit, 100));
$$;

-- ── Backfill ────────────────────────────────────────────────────────────────
-- Uncomment to (re)build ratings for every ops day that has published results.
-- SELECT public.player_ratings_recompute(NULL);
