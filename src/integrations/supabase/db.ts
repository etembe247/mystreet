import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "./client";

/**
 * Typed client for the tables added in 0004_complete_my_street.sql.
 * `src/integrations/supabase/types.ts` is generated, so the new
 * tables are addressed through this untyped handle until it is regenerated.
 * Row-level security still decides what any query may return.
 */
export const db = supabase as unknown as SupabaseClient;
