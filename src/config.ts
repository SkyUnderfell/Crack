const env = import.meta.env;

export const config = {
  supabaseUrl:
    env.VITE_SUPABASE_URL || "https://hhiraxatrkjmvzylfqgc.supabase.co",
  supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY || "",
  backendApiUrl: env.VITE_BACKEND_API_URL || "",
  liffId: env.VITE_LIFF_ID || "",
  lineAuthFunction:
    env.VITE_LINE_AUTH_FUNCTION || "line-auth",
  drawFunction:
    env.VITE_DRAW_FUNCTION || "draw-prize",
  prizeNameColumn: env.VITE_PRIZE_NAME_COLUMN || "",
  prizeCategoryColumn: env.VITE_PRIZE_CATEGORY_COLUMN || "",
  prizeStockColumn: env.VITE_PRIZE_STOCK_COLUMN || "",
};

export const hasSupabasePublicConfig =
  Boolean(config.supabaseUrl) && Boolean(config.supabaseAnonKey);

export const hasLiffConfig = Boolean(config.liffId);
export const hasInventoryColumns = Boolean(
  config.prizeNameColumn &&
    config.prizeCategoryColumn &&
    config.prizeStockColumn,
);
