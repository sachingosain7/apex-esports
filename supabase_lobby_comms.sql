-- ============================================================================
-- APEX ESPORTS — MATCH LOBBY CHAT, PRIVATE DM, PHOTO PROOF & VOICE ROOM SCHEMA
-- Run once in Supabase Dashboard -> SQL Editor -> Run
-- Note: Live Realtime Broadcast & Presence work immediately even before
-- running this file; running this file enables permanent Postgres history
-- & Supabase Storage bucket persistence across refreshes.
-- ============================================================================

-- 1. Lobby Messages Table (Strictly scoped per event_id)
CREATE TABLE IF NOT EXISTS public.lobby_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  channel_type text NOT NULL DEFAULT 'general' CHECK (channel_type IN ('general', 'private')),
  target_reg_id text, -- Registration ID of the squad for 1-on-1 private DM threads
  sender_role text NOT NULL DEFAULT 'captain' CHECK (sender_role IN ('captain', 'admin')),
  sender_reg_id text, -- Verified registration_id (null for admin)
  sender_name text NOT NULL,
  sender_slot int,
  message text NOT NULL DEFAULT '',
  image_url text,
  issue_tag text, -- e.g. 'intruder', 'query', 'slot_shift', 'hacker', 'announcement'
  is_pinned boolean NOT NULL DEFAULT false,
  is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lobby_messages_event_created
  ON public.lobby_messages (event_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_lobby_messages_private_thread
  ON public.lobby_messages (event_id, channel_type, target_reg_id);

-- 2. Permission-Gated Private Voice Call Requests Table
CREATE TABLE IF NOT EXISTS public.lobby_voice_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  registration_id text NOT NULL,
  team_name text NOT NULL,
  slot_number int,
  reason text NOT NULL DEFAULT 'Need urgent host support',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'ended')),
  host_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lobby_voice_requests_event
  ON public.lobby_voice_requests (event_id, status, created_at DESC);

-- 3. Optional Lobby Moderation Columns on Events
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS is_chat_muted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS voice_room_mode text NOT NULL DEFAULT 'stage'; -- 'open' | 'stage' | 'locked'

-- 4. Permissions & RLS Policies
GRANT ALL ON TABLE public.lobby_messages TO anon, authenticated;
GRANT ALL ON TABLE public.lobby_voice_requests TO anon, authenticated;

ALTER TABLE public.lobby_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_lobby_messages_all" ON public.lobby_messages;
CREATE POLICY "allow_lobby_messages_all"
  ON public.lobby_messages
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

ALTER TABLE public.lobby_voice_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_lobby_voice_requests_all" ON public.lobby_voice_requests;
CREATE POLICY "allow_lobby_voice_requests_all"
  ON public.lobby_voice_requests
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- 5. Enable Supabase Realtime for instant DB sync
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.lobby_messages;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.lobby_voice_requests;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 6. Storage Bucket for Gallery Photo Proofs (optional — compressed fallback also works automatically)
INSERT INTO storage.buckets (id, name, public)
VALUES ('lobby-chat-media', 'lobby-chat-media', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "lobby_chat_media_read" ON storage.objects;
CREATE POLICY "lobby_chat_media_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'lobby-chat-media');

DROP POLICY IF EXISTS "lobby_chat_media_insert" ON storage.objects;
CREATE POLICY "lobby_chat_media_insert"
  ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (bucket_id = 'lobby-chat-media');
