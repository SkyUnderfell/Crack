/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_BACKEND_API_URL?: string;
  readonly VITE_LIFF_ID?: string;
  readonly VITE_LINE_AUTH_FUNCTION?: string;
  readonly VITE_DRAW_FUNCTION?: string;
  readonly VITE_PRIZE_NAME_COLUMN?: string;
  readonly VITE_PRIZE_CATEGORY_COLUMN?: string;
  readonly VITE_PRIZE_STOCK_COLUMN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
