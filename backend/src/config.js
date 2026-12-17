export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3001),
    host: env.HOST || "0.0.0.0",
    lineChannelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN || "",
    lineChannelSecret: env.LINE_CHANNEL_SECRET || "",
    announcementApiToken: env.ANNOUNCEMENT_API_TOKEN || "",
    frontendOrigins: (env.FRONTEND_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    supabaseUrl: env.SUPABASE_URL || "",
    supabaseServerKey: env.SUPABASE_SERVER_KEY || "",
  };
}

export function getMissingRequiredConfig(config) {
  const missing = [
    ["PORT", Number.isInteger(config.port) && config.port > 0 && config.port <= 65535],
    ["HOST", config.host],
    ["LINE_CHANNEL_ACCESS_TOKEN", config.lineChannelAccessToken],
    ["LINE_CHANNEL_SECRET", config.lineChannelSecret],
    ["ANNOUNCEMENT_API_TOKEN", config.announcementApiToken],
    ["SUPABASE_URL", config.supabaseUrl],
    ["SUPABASE_SERVER_KEY", config.supabaseServerKey],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (
    config.announcementApiToken &&
    config.announcementApiToken.length < 32
  ) {
    missing.push("ANNOUNCEMENT_API_TOKEN (must be at least 32 characters)");
  }
  return missing;
}
