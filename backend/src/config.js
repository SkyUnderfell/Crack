import path from "node:path";
import { fileURLToPath } from "node:url";

export function loadConfig(env = process.env) {
  const backendRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const configuredGroupFile = env.GROUP_ID_FILE || "data/line-group.json";
  return {
    port: Number(env.PORT || 3001),
    host: env.HOST || "127.0.0.1",
    lineChannelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN || "",
    lineChannelSecret: env.LINE_CHANNEL_SECRET || "",
    announcementApiToken: env.ANNOUNCEMENT_API_TOKEN || "",
    groupIdFile: path.isAbsolute(configuredGroupFile)
      ? configuredGroupFile
      : path.resolve(backendRoot, configuredGroupFile),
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
