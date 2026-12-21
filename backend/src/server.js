
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { messagingApi } from "@line/bot-sdk";
import { createApp } from "./app.js";
import { loadConfig, getMissingRequiredConfig } from "./config.js";
import { createGroupStore } from "./group-store.js";
import { startAnnouncementWorker } from "./announcement-worker.js";

const config = loadConfig();
const missing = getMissingRequiredConfig(config);

if (missing.length > 0) {
  console.error(`Missing required backend settings: ${missing.join(", ")}`);
  process.exit(1);
}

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

const groupStore = createGroupStore(supabaseClient);

const lineClient = new messagingApi.MessagingApiClient({
  channelAccessToken: config.lineChannelAccessToken,
});

const app = createApp({
  config,
  groupStore,
  lineClient,
  supabaseClient,
});

// เปิด HTTP Server
const server = app.listen(config.port, config.host, () => {
  console.info(
    `Lucky Draw backend listening on ${config.host}:${config.port}`,
  );
});

// เริ่มระบบประกาศผลอัตโนมัติ
const announcementWorker = startAnnouncementWorker({
  supabaseClient,
  lineClient,
  logger: console,
});

// ป้องกันการปิดระบบซ้ำ
let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.info(`Received ${signal}. Shutting down...`);

  // หยุด Worker ก่อน ไม่ให้เริ่มรอบใหม่
  announcementWorker.stop();

  // ปิด HTTP Server
  server.close((error) => {
    if (error) {
      console.error("HTTP server shutdown error:", error);
      process.exitCode = 1;
    }
  });

  // รอ Worker จบรอบปัจจุบัน
  try {
    await announcementWorker.done;
  } catch (error) {
    console.error("Worker shutdown error:", error);
    process.exitCode = 1;
  }

  console.info("Shutdown complete");
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
