/**
 * The single Supabase client for MY STREET.
 *
 * The client is created once in `src/integrations/supabase/client.ts` (the
 * Lovable Cloud generated file) so every screen shares one auth session,
 * one token refresh timer and one RLS-scoped connection. Creating a second
 * client here with createClient() would fork the session, so this module is
 * the stable import path for app code: `import { supabase } from "@/lib/supabase"`.
 *
 * Environment (see .env.example):
 *   VITE_SUPABASE_URL              project URL
 *   VITE_SUPABASE_PUBLISHABLE_KEY  public anon/publishable key
 *   VITE_SUPABASE_ANON_KEY         accepted alias for the same key
 *
 * Never put the service_role key in a VITE_* variable: everything prefixed
 * with VITE_ is inlined into the browser bundle.
 */
export { supabase } from "@/integrations/supabase/client";

/**
 * Untyped handle for tables added after `types.ts` was generated (posts media
 * columns, activities, community desk, business, admin). RLS still governs
 * every read and write; only the TypeScript row shapes are loose.
 */
export { db } from "@/integrations/supabase/db";
