import express from "express";
import { validateSignature } from "@line/bot-sdk";
import { mapInventoryRows } from "./inventory.js";
import { safeTokenMatch } from "./security.js";

function corsMiddleware(allowedOrigins) {
  const allowList = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.get("origin");
    if (origin && !allowList.has(origin)) {
      return res.status(403).json({ error: "ORIGIN_NOT_ALLOWED" });
    }
    if (origin) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Vary", "Origin");
      res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.set(
        "Access-Control-Allow-Headers",
        "Authorization,Content-Type,apikey",
      );
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    return next();
  };
}

function bearerToken(req) {
  const value = req.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(value);
  return match?.[1] || "";
}

export function createApp({
  config,
  groupStore,
  lineClient,
  supabaseClient = null,
  supabaseFetch = fetch,
  logger = console,
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(corsMiddleware(config.frontendOrigins));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.post(
    "/api/functions/:functionName",
    express.json({ limit: "16kb" }),
    async (req, res) => {
      const { functionName } = req.params;
      if (!["line-auth", "draw-prize"].includes(functionName)) {
        return res.status(404).json({ error: "FUNCTION_NOT_FOUND" });
      }
      if (!config.supabaseUrl) {
        return res.status(503).json({ error: "SUPABASE_NOT_CONFIGURED" });
      }

      const apiKey = req.get("apikey") || "";
      const authorization = req.get("authorization") || "";
      const requiresBearer = functionName === "draw-prize";
      const validBearer = /^Bearer\s+\S{1,4096}$/i.test(authorization);
      if (
        apiKey.length === 0 ||
        apiKey.length > 2048 ||
        (requiresBearer && !validBearer) ||
        (authorization.length > 0 && !validBearer)
      ) {
        logger.warn?.({
          event: "supabase_function_proxy_rejected",
          functionName,
          reason:
            apiKey.length === 0
              ? "missing_apikey"
              : apiKey.length > 2048
                ? "invalid_apikey"
                : requiresBearer && !authorization
                  ? "missing_bearer"
                  : "invalid_bearer",
        });
        return res.status(401).json({ error: "SUPABASE_AUTH_REQUIRED" });
      }

      let upstream;
      try {
        upstream = await supabaseFetch(
          `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/${functionName}`,
          {
            method: "POST",
            headers: {
              apikey: apiKey,
              "content-type": "application/json",
              ...(authorization ? { authorization } : {}),
            },
            body: JSON.stringify(req.body ?? {}),
          },
        );
        const body = await upstream.text();
        const contentType =
          upstream.headers.get("content-type") || "application/json";
        res.set("Content-Type", contentType);
        res.set("Cache-Control", "no-store");
        logger.info?.({
          event: "supabase_function_response",
          functionName,
          status: upstream.status,
        });
        return res.status(upstream.status).send(body);
      } catch {
        logger.error?.({
          event: "supabase_function_proxy_failed",
          functionName,
        });
        return res.status(502).json({ error: "SUPABASE_FUNCTION_UNAVAILABLE" });
      }
    },
  );

  app.post(
    "/webhook",
    express.raw({ type: "application/json", limit: "1mb" }),
    async (req, res) => {
      const signature = req.get("x-line-signature") || "";
      if (
        !Buffer.isBuffer(req.body) ||
        !validateSignature(req.body, config.lineChannelSecret, signature)
      ) {
        logger.warn?.({ event: "line_webhook_signature_rejected" });
        return res.status(401).json({ error: "INVALID_SIGNATURE" });
      }
      logger.info?.({ event: "line_webhook_signature_verified" });

      let payload;
      try {
        payload = JSON.parse(req.body.toString("utf8"));
      } catch {
        return res.status(400).json({ error: "INVALID_JSON" });
      }
      if (!Array.isArray(payload.events)) {
        return res.status(400).json({ error: "INVALID_WEBHOOK_PAYLOAD" });
      }

      try {
        for (const event of payload.events) {
          logger.info?.({
            event: "line_webhook_received",
            type: typeof event?.type === "string" ? event.type : "unknown",
          });
          if (
            (event?.type === "join" || event?.type === "message") &&
            event.source?.type === "group" &&
            typeof event.source.groupId === "string" &&
            event.source.groupId.length > 0
          ) {
            await groupStore.setGroupId(event.source.groupId);
            logger.info?.({ event: "line_group_saved" });
          }
        }
      } catch {
        logger.error?.({ event: "line_group_persist_failed" });
        return res.status(500).json({ error: "WEBHOOK_PROCESSING_FAILED" });
      }

      return res.status(200).json({ accepted: true });
    },
  );

  app.post(
    "/api/announcements",
    express.json({ limit: "16kb" }),
    async (req, res) => {
      if (!safeTokenMatch(config.announcementApiToken, bearerToken(req))) {
        return res.status(401).json({ error: "UNAUTHORIZED" });
      }

      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text || text.length > 5000) {
        return res.status(400).json({ error: "INVALID_ANNOUNCEMENT_TEXT" });
      }

      let groupId;
      try {
        groupId = await groupStore.getGroupId();
      } catch {
        logger.error?.({ event: "line_group_read_failed" });
        return res.status(500).json({ error: "GROUP_CONFIGURATION_UNAVAILABLE" });
      }
      if (!groupId) {
        return res.status(409).json({ error: "LINE_GROUP_NOT_CONFIGURED" });
      }

      try {
        await lineClient.pushMessage({
          to: groupId,
          messages: [{ type: "text", text }],
        });
        logger.info?.({ event: "line_announcement_sent" });
        return res.status(202).json({ accepted: true });
      } catch {
        logger.error?.({ event: "line_announcement_send_failed" });
        return res.status(502).json({ error: "LINE_SEND_FAILED" });
      }
    },
  );

  app.get("/api/inventory", async (_req, res) => {
    if (!supabaseClient) {
      return res.status(503).json({ error: "SUPABASE_NOT_CONFIGURED" });
    }

    try {
      const { data, error } = await supabaseClient
        .from("prizes")
        .select("prize_name,remaining_quantity");
      if (error) {
        logger.error?.({
          event: "supabase_inventory_read_failed",
          code: error.code || "unknown",
        });
        return res.status(503).json({ error: "INVENTORY_UNAVAILABLE" });
      }
      return res.json({ items: mapInventoryRows(data) });
    } catch {
      logger.error?.({ event: "supabase_inventory_response_invalid" });
      return res.status(503).json({ error: "INVENTORY_UNAVAILABLE" });
    }
  });

  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    if (error?.type === "entity.too.large") {
      return res.status(413).json({ error: "REQUEST_TOO_LARGE" });
    }
    if (error instanceof SyntaxError) {
      return res.status(400).json({ error: "INVALID_JSON" });
    }
    logger.error?.({ event: "unhandled_request_error" });
    return res.status(500).json({ error: "INTERNAL_SERVER_ERROR" });
  });

  return app;
}
