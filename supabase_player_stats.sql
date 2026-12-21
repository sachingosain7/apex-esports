-- ============================================================================
-- Uprising Esports — Player Career Profile Stats (Phase 2.1)
-- Run this in the Supabase SQL editor.
--
-- Creates (all idempotent — safe to run repeatedly, nothing destructive):
--   * public.uprising_player_key(text)            — canonical, URL-safe player key
--   * public.uprising_place_points(int)           — BGIS 10-point placement scale
--   * public.player_stats                         — one aggregate row per player
--   * public.player_stats_recompute(uuid)         — idempotent recompute
--   * public.player_recent_results(text, int)     — recent results for one player
--
-- Identity model: on this platform the joinable entity is the squad/team name
-- (registrations.team_name ↔ points_tables[].teamName), so a "player" here is
-- identified by their squad handle, normalised by uprising_player_key().
--
-- RLS: public SELECT only (anon + authenticated). Writes are service-role only
-- (the service role bypasses RLS and no write policy is granted).
-- ============================================================================

-- ── Canonical player key ────────────────────────────────────────────────────
-- lower-case, strip a leading "@", collapse every run of non-alphanumerics to a
-- single underscore, trim underscores. Mirrors normalizePlayerKey() in
-- app/api/player/[id]/route.ts so lookups always match inserts.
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

-- ── BGIS placement points ───────────────────────────────────────────────────
-- Mirrors getBgmiPlacePoints() in components/PointsTableTab.tsx so leaderboard
-- numbers always match the published points tables.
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

-- ── Aggregate stats table ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.player_stats (
  player_key      text PRIMARY KEY,
  matches         int NOT NULL DEFAULT 0,
  wins            int NOT NULL DEFAULT 0,
  wwcd            int NOT NULL DEFAULT 0,
  total_kills     int NOT NULL DEFAULT 0,
  avg_placement   numeric NOT NULL DEFAULT 0,
  kd              numeric NOT NULL DEFAULT 0,
  earnings_paise  bigint NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.player_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_stats_public_read" ON public.player_stats;
CREATE POLICY "player_stats_public_read" ON public.player_stats
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON public.player_stats TO anon, authenticated;

-- ── Idempotent recompute ────────────────────────────────────────────────────
-- Rebuilds the ALL-TIME aggregate for every player touched by the given event
-- (or every player when p_event_id IS NULL). Because it recomputes from scratch
-- and upserts on the PK, calling it repeatedly is always safe.
--
-- Numbers come from published points_tables (matches, WWCD, kills, avg placement);
-- `wins` (events won) and `earnings_paise` come from events.top_teams +
-- events.prize_distribution (rupee amounts → paise). K/D uses the BGMI tournament
-- convention: kills / (matches − WWCD), i.e. kills per "death".
-- Column access for top_teams/prize_distribution goes through to_jsonb(ev) so this
-- function still compiles even if those optional columns are absent.
CREATE OR REPLACE FUNCTION public.player_stats_recompute(p_event_id uuid DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_affected text[];
  v_rows int := 0;
BEGIN
  IF p_event_id IS NOT NULL THEN
    SELECT array_agg(DISTINCT uprising_player_key(elem->>'teamName'))
      INTO v_affected
    FROM public.points_tables pt
    CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
    WHERE pt.is_published
      AND pt.event_id = p_event_id
      AND jsonb_typeof(pt.data) = 'array'
      AND coalesce(elem->>'teamName', '') <> '';

    IF v_affected IS NULL THEN
      RETURN 0;
    END IF;
  END IF;

  WITH match_rows AS (
    SELECT
      uprising_player_key(elem->>'teamName') AS player_key,
      coalesce((elem->>'rank')::int, 99) AS rank_no,
      coalesce((elem->>'kills')::int, 0) AS kills,
      coalesce((elem->>'disqualified')::boolean, false) AS dq
    FROM public.points_tables pt
    CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
    WHERE pt.is_published
      AND jsonb_typeof(pt.data) = 'array'
      AND coalesce(elem->>'teamName', '') <> ''
  ),
  team_agg AS (
    SELECT
      player_key,
      count(*) AS matches,
      count(*) FILTER (WHERE rank_no = 1 AND NOT dq) AS wwcd,
      coalesce(sum(CASE WHEN dq THEN 0 ELSE kills END), 0) AS total_kills,
      avg(rank_no)::numeric AS avg_placement
    FROM match_rows
    WHERE player_key IS NOT NULL
    GROUP BY player_key
  ),
  prize_places(place, dist_key) AS (
    VALUES ('first', 'first'), ('second', 'second'), ('third', 'third'), ('fourth', 'fourth')
  ),
  earnings AS (
    SELECT
      uprising_player_key(to_jsonb(ev)->'top_teams'->>pp.place) AS player_key,
      coalesce(sum(coalesce((to_jsonb(ev)->'prize_distribution'->>pp.dist_key)::numeric, 0) * 100), 0)::bigint AS earnings_paise,
      count(*) FILTER (WHERE pp.place = 'first') AS wins
    FROM public.events ev
    CROSS JOIN prize_places pp
    WHERE coalesce(to_jsonb(ev)->'top_teams'->>pp.place, '') <> ''
      AND coalesce(to_jsonb(ev)->>'status', '') <> 'cancelled'
    GROUP BY 1
  )
  INSERT INTO public.player_stats (
    player_key, matches, wins, wwcd, total_kills, avg_placement, kd, earnings_paise, updated_at
  )
  SELECT
    ta.player_key,
    ta.matches,
    coalesce(e.wins, 0),
    ta.wwcd,
    ta.total_kills,
    round(coalesce(ta.avg_placement, 0), 2),
    round(ta.total_kills::numeric / greatest(1, ta.matches - ta.wwcd), 2),
    coalesce(e.earnings_paise, 0),
    now()
  FROM team_agg ta
  LEFT JOIN earnings e ON e.player_key = ta.player_key
  WHERE (p_event_id IS NULL OR ta.player_key = ANY(v_affected))
  ON CONFLICT (player_key) DO UPDATE SET
    matches        = EXCLUDED.matches,
    wins           = EXCLUDED.wins,
    wwcd           = EXCLUDED.wwcd,
    total_kills    = EXCLUDED.total_kills,
    avg_placement  = EXCLUDED.avg_placement,
    kd             = EXCLUDED.kd,
    earnings_paise = EXCLUDED.earnings_paise,
    updated_at     = now();

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

-- ── Recent results for one player ───────────────────────────────────────────
-- Used by GET /api/player/[id] (and the profile page / OG card). Returns the
-- player's per-event results, most recent first. team_name keeps the original
-- (non-normalised) squad handle for display.
CREATE OR REPLACE FUNCTION public.player_recent_results(p_player_key text, p_limit int DEFAULT 20)
RETURNS TABLE (
  event_id       uuid,
  title          text,
  mode           text,
  starts_at      timestamptz,
  status         text,
  team_name      text,
  matches_played int,
  kills          int,
  wwcd           int,
  final_rank     int,
  total_points   int,
  prize_paise    bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH my_events AS (
  SELECT DISTINCT r.event_id AS event_id
  FROM public.registrations r
  WHERE uprising_player_key(r.team_name) = p_player_key
    AND r.event_id IS NOT NULL
    AND coalesce(r.status::text, '') NOT IN ('cancelled', 'rejected')
),
ev_matches AS (
  SELECT
    pt.event_id,
    uprising_player_key(elem->>'teamName') AS player_key,
    max(elem->>'teamName') AS team_name,
    coalesce((elem->>'rank')::int, 99) AS rank_no,
    coalesce((elem->>'kills')::int, 0) AS kills,
    coalesce((elem->>'disqualified')::boolean, false) AS dq
  FROM public.points_tables pt
  CROSS JOIN LATERAL jsonb_array_elements(pt.data) AS elem
  WHERE pt.is_published
    AND jsonb_typeof(pt.data) = 'array'
    AND coalesce(elem->>'teamName', '') <> ''
),
team_event AS (
  SELECT
    em.event_id,
    em.player_key,
    max(em.team_name) AS team_name,
    count(*) AS matches_played,
    sum(CASE WHEN em.dq THEN 0 ELSE em.kills END)::int AS kills,
    count(*) FILTER (WHERE em.rank_no = 1 AND NOT em.dq) AS wwcd,
    sum(CASE WHEN em.dq THEN 0 ELSE uprising_place_points(em.rank_no) + em.kills END)::int AS total_points
  FROM ev_matches em
  WHERE em.player_key IS NOT NULL
  GROUP BY em.event_id, em.player_key
),
event_rank AS (
  SELECT
    te.event_id,
    te.player_key,
    rank() OVER (PARTITION BY te.event_id ORDER BY te.total_points DESC, te.kills DESC) AS final_rank
  FROM team_event te
)
SELECT
  ev.id AS event_id,
  ev.title,
  ev.mode,
  ev.starts_at,
  ev.status,
  te.team_name,
  te.matches_played,
  te.kills,
  te.wwcd,
  coalesce(er.final_rank, 0)::int AS final_rank,
  te.total_points,
  (
    CASE
      WHEN uprising_player_key(to_jsonb(ev)->'top_teams'->>'first')  = te.player_key THEN coalesce((to_jsonb(ev)->'prize_distribution'->>'first')::numeric, 0)
      WHEN uprising_player_key(to_jsonb(ev)->'top_teams'->>'second') = te.player_key THEN coalesce((to_jsonb(ev)->'prize_distribution'->>'second')::numeric, 0)
      WHEN uprising_player_key(to_jsonb(ev)->'top_teams'->>'third')  = te.player_key THEN coalesce((to_jsonb(ev)->'prize_distribution'->>'third')::numeric, 0)
      WHEN uprising_player_key(to_jsonb(ev)->'top_teams'->>'fourth') = te.player_key THEN coalesce((to_jsonb(ev)->'prize_distribution'->>'fourth')::numeric, 0)
      ELSE 0
    END * 100
  )::bigint AS prize_paise
FROM team_event te
JOIN public.events ev ON ev.id = te.event_id
LEFT JOIN event_rank er ON er.event_id = te.event_id AND er.player_key = te.player_key
WHERE te.player_key = p_player_key
  AND te.event_id IN (SELECT event_id FROM my_events)
ORDER BY ev.starts_at DESC NULLS LAST
LIMIT greatest(1, coalesce(p_limit, 20));
$$;

-- ── Backfill ────────────────────────────────────────────────────────────────
-- Uncomment to build stats for every player already in the points tables.
-- SELECT public.player_stats_recompute(NULL);
