import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { messagingApi } from "@line/bot-sdk";
import { createApp } from "./app.js";
import { loadConfig, getMissingRequiredConfig } from "./config.js";
import { createGroupStore } from "./group-store.js";

const config = loadConfig();
const missing = getMissingRequiredConfig(config);
if (missing.length > 0) {
  console.error(`Missing required backend settings: ${missing.join(", ")}`);
  process.exit(1);
}

const groupStore = createGroupStore(config.groupIdFile);
const lineClient = new messagingApi.MessagingApiClient({
  channelAccessToken: config.lineChannelAccessToken,
});
const supabaseClient =
  config.supabaseUrl && config.supabaseServerKey
    ? createClient(config.supabaseUrl, config.supabaseServerKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

const app = createApp({
  config,
  groupStore,
  lineClient,
  supabaseClient,
});

app.listen(config.port, config.host, () => {
  console.info(
    `Lucky Draw backend listening on ${config.host}:${config.port}`,
  );
});
