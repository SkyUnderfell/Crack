import { createClient } from "@supabase/supabase-js";
import { config, hasSupabasePublicConfig } from "./config";

export const supabase = hasSupabasePublicConfig
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
  : null;
