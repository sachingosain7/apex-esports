-- ============================================================================
-- APEX ESPORTS — APP SETTINGS (Payment QR / UPI ID) MIGRATION
-- Run once in Supabase Dashboard -> SQL Editor -> Run
--
-- Enables the Admin "Payment QR & Settings" tab to save a custom payment QR
-- image + UPI ID that every player sees, without any code change.
--
-- Until this is run, the Admin panel still saves to the local device cache but
-- changes will NOT sync to other players' devices.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz DEFAULT now()
);

-- Everyone (incl. logged-out players) can read the payment QR + UPI ID.
GRANT SELECT ON TABLE public.app_settings TO anon, authenticated;
GRANT ALL ON TABLE public.app_settings TO service_role;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Public read: the payment QR / UPI ID are shown to all players.
DROP POLICY IF EXISTS "app_settings_public_read" ON public.app_settings;
CREATE POLICY "app_settings_public_read" ON public.app_settings
  FOR SELECT TO anon, authenticated
  USING (true);

-- Admin/owner-only write: prevents an attacker swapping the UPI ID to steal payments.
DROP POLICY IF EXISTS "app_settings_admin_write" ON public.app_settings;
CREATE POLICY "app_settings_admin_write" ON public.app_settings
  FOR ALL TO authenticated
  USING (public.has_role(ARRAY['admin', 'owner']::text[]))
  WITH CHECK (public.has_role(ARRAY['admin', 'owner']::text[]));
