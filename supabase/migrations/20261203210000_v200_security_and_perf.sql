-- MacacoLive v2.0.0 — Security & Performance Hardening Migration
-- 1) S1: Authorize Supabase Realtime Private Channels (`desk-account:<uid>`) via RLS on realtime.messages
-- 2) Remove redundant permissive SELECT policy on public.profiles (already covered by profiles_select_co_members)
-- 3) Add missing FK indexes identified by Supabase Performance Advisor

-- 1) Private Realtime channels for MacacoDesk (broadcast + presence strictly scoped to owner UID)
DROP POLICY IF EXISTS "desk_account_private_read" ON realtime.messages;
CREATE POLICY "desk_account_private_read"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension IN ('broadcast', 'presence')
    AND (SELECT realtime.topic()) = ('desk-account:' || (SELECT auth.uid())::text)
  );

DROP POLICY IF EXISTS "desk_account_private_write" ON realtime.messages;
CREATE POLICY "desk_account_private_write"
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.messages.extension IN ('broadcast', 'presence')
    AND (SELECT realtime.topic()) = ('desk-account:' || (SELECT auth.uid())::text)
  );

-- 2) Remove redundant permissive SELECT policy on public.profiles
-- profiles_select_co_members already includes `id = (SELECT auth.uid())`
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;

-- 3) Add missing foreign-key indexes
CREATE INDEX IF NOT EXISTS idx_server_channels_created_by
  ON public.server_channels (created_by);

CREATE INDEX IF NOT EXISTS idx_server_join_requests_resolved_by
  ON public.server_join_requests (resolved_by);

CREATE INDEX IF NOT EXISTS idx_servers_owner_id
  ON public.servers (owner_id);
