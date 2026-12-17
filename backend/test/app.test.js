import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createApp } from "../src/app.js";

const channelSecret = "test-line-channel-secret";
const announcementApiToken = "test-announcement-token-0123456789abcdef";

let server;
let baseUrl;
let groupId;
let groupStoreWrites;
let sentMessages;

async function startServer(overrides = {}) {
  const groupStore = {
    async getGroupId() {
      return groupId;
    },
    async setGroupId(value) {
      groupId = value;
      groupStoreWrites += 1;
    },
  };
  const app = createApp({
    config: {
      lineChannelSecret: channelSecret,
      announcementApiToken,
      supabaseUrl: "https://example.supabase.co",
      frontendOrigins: ["http://localhost:5173"],
    },
    groupStore,
    lineClient: {
      async pushMessage(message) {
        sentMessages.push(message);
      },
    },
    ...overrides,
  });

  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  if (!server) return;
  server.close();
  await once(server, "close");
  server = undefined;
}

function signatureFor(body) {
  return createHmac("sha256", channelSecret).update(body).digest("base64");
}

beforeEach(() => {
  groupId = null;
  groupStoreWrites = 0;
  sentMessages = [];
});

afterEach(stopServer);

describe("LINE webhook", () => {
  it("verifies signatures and stores a group join ID without returning it", async () => {
    await startServer();
    const body = JSON.stringify({
      events: [{ type: "join", source: { type: "group", groupId: "C-group-id" } }],
    });
    const response = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": signatureFor(body),
      },
      body,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: true });
    assert.equal(groupId, "C-group-id");
    assert.equal(groupStoreWrites, 1);
  });

  it("silently stores a group message source without storing its text or replying", async () => {
    const info = [];
    await startServer({
      logger: { info: (entry) => info.push(entry) },
    });
    const messageText = "message content must not be stored";
    const body = JSON.stringify({
      events: [
        {
          type: "message",
          message: { type: "text", text: messageText },
          source: { type: "group", groupId: "C-group-id" },
        },
      ],
    });
    const response = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": signatureFor(body),
      },
      body,
    });

    assert.equal(response.status, 200);
    assert.equal(groupId, "C-group-id");
    assert.equal(groupStoreWrites, 1);
    assert.equal(sentMessages.length, 0);
    assert.equal(JSON.stringify(info).includes(messageText), false);
  });

  it("logs successful signature verification without logging the signature or body", async () => {
    const info = [];
    await startServer({
      logger: { info: (entry) => info.push(entry) },
    });
    const body = JSON.stringify({ events: [] });
    const signature = signatureFor(body);
    const response = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": signature,
      },
      body,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(info[0], {
      event: "line_webhook_signature_verified",
    });
    assert.equal(JSON.stringify(info).includes(signature), false);
    assert.equal(JSON.stringify(info).includes(body), false);
  });

  it("rejects a request with an invalid signature", async () => {
    await startServer();
    const body = JSON.stringify({
      events: [
        {
          type: "message",
          message: { type: "text", text: "not trusted" },
          source: { type: "group", groupId: "C-forged" },
        },
      ],
    });
    const response = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": "invalid",
      },
      body,
    });

    assert.equal(response.status, 401);
    assert.equal(groupId, null);
    assert.equal(groupStoreWrites, 0);
  });

  it("rejects a body changed after its signature was created", async () => {
    await startServer();
    const signedBody = JSON.stringify({ events: [] });
    const changedBody = JSON.stringify({
      events: [{ type: "join", source: { type: "group", groupId: "C-forged" } }],
    });
    const response = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": signatureFor(signedBody),
      },
      body: changedBody,
    });

    assert.equal(response.status, 401);
    assert.equal(groupId, null);
    assert.equal(groupStoreWrites, 0);
  });
});

describe("announcement endpoint", () => {
  it("requires the backend announcement token", async () => {
    await startServer();
    groupId = "C-group-id";
    const response = await fetch(`${baseUrl}/api/announcements`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "กิจกรรมจับรางวัลเริ่มแล้ว" }),
    });

    assert.equal(response.status, 401);
    assert.equal(sentMessages.length, 0);
  });

  it("sends a validated message to the stored group", async () => {
    await startServer();
    groupId = "C-group-id";
    const response = await fetch(`${baseUrl}/api/announcements`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${announcementApiToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: "ประกาศผลรางวัลแล้ว" }),
    });

    assert.equal(response.status, 202);
    assert.deepEqual(sentMessages, [
      {
        to: "C-group-id",
        messages: [{ type: "text", text: "ประกาศผลรางวัลแล้ว" }],
      },
    ]);
  });

  it("does not send an announcement before a group has been saved", async () => {
    await startServer();
    const response = await fetch(`${baseUrl}/api/announcements`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${announcementApiToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: "ประกาศทดสอบ" }),
    });

    assert.equal(response.status, 409);
    assert.equal(sentMessages.length, 0);
  });
});

describe("inventory endpoint", () => {
  it("reads only existing prize columns and returns categorized stock", async () => {
    const selected = [];
    const supabaseClient = {
      from(table) {
        assert.equal(table, "prizes");
        return {
          async select(columns) {
            selected.push(columns);
            return {
              data: [
                { prize_name: "Plate", remaining_quantity: 12 },
                { prize_name: "Bowl", remaining_quantity: 8 },
                { prize_name: "Bottle opener", remaining_quantity: 4 },
              ],
              error: null,
            };
          },
        };
      },
    };
    await startServer({ supabaseClient });
    const response = await fetch(`${baseUrl}/api/inventory`);

    assert.equal(response.status, 200);
    assert.deepEqual(selected, ["prize_name,remaining_quantity"]);
    assert.deepEqual(await response.json(), {
      items: [
        { name: "จาน", category: "plate", stock: 12 },
        { name: "ชาม", category: "bowl", stock: 8 },
        { name: "ที่เปิดขวด", category: "opener", stock: 4 },
      ],
    });
  });

  describe("Supabase function proxy", () => {
    it("allows the required local cross-origin preflight headers", async () => {
      await startServer();
      const response = await fetch(`${baseUrl}/api/functions/line-auth`, {
        method: "OPTIONS",
        headers: {
          origin: "http://localhost:5173",
          "access-control-request-method": "POST",
          "access-control-request-headers": "apikey,authorization,content-type",
        },
      });

      assert.equal(response.status, 204);
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        "http://localhost:5173",
      );
      assert.match(
        response.headers.get("access-control-allow-headers"),
        /apikey/i,
      );
    });

    it("forwards LINE auth using only the public API key", async () => {
      let forwarded;
      await startServer({
        supabaseFetch: async (url, options) => {
          forwarded = { url, options };
          return new Response(
            JSON.stringify({
              code: "AUTH_SUCCESS",
              session_token: "opaque-session",
              member: { display_name: "Mali" },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      });

      const response = await fetch(`${baseUrl}/api/functions/line-auth`, {
        method: "POST",
        headers: {
          apikey: "public-client-key",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id_token: "line-id-token" }),
      });

      assert.equal(response.status, 200);
      assert.equal(
        forwarded.url,
        "https://example.supabase.co/functions/v1/line-auth",
      );
      assert.equal(forwarded.options.headers.apikey, "public-client-key");
      assert.equal("authorization" in forwarded.options.headers, false);
      assert.deepEqual(JSON.parse(forwarded.options.body), {
        id_token: "line-id-token",
      });
      assert.deepEqual(await response.json(), {
        code: "AUTH_SUCCESS",
        session_token: "opaque-session",
        member: { display_name: "Mali" },
      });
      assert.equal(response.headers.get("cache-control"), "no-store");
    });

    it("requires and forwards the draw session bearer token", async () => {
      let forwarded;
      const warnings = [];
      await startServer({
        logger: { warn: (entry) => warnings.push(entry) },
        supabaseFetch: async (_url, options) => {
          forwarded = options;
          return new Response("{}", { status: 200 });
        },
      });

      const missingSession = await fetch(
        `${baseUrl}/api/functions/draw-prize`,
        {
          method: "POST",
          headers: {
            apikey: "public-client-key",
            "content-type": "application/json",
          },
          body: "{}",
        },
      );
      assert.equal(missingSession.status, 401);
      assert.deepEqual(warnings[0], {
        event: "supabase_function_proxy_rejected",
        functionName: "draw-prize",
        reason: "missing_bearer",
      });

      const withSession = await fetch(
        `${baseUrl}/api/functions/draw-prize`,
        {
          method: "POST",
          headers: {
            apikey: "public-client-key",
            authorization: "Bearer opaque-session",
            "content-type": "application/json",
          },
          body: "{}",
        },
      );
      assert.equal(withSession.status, 200);
      assert.equal(forwarded.headers.authorization, "Bearer opaque-session");
    });

    it("distinguishes proxy auth rejection from an upstream response without logging tokens", async () => {
      const warnings = [];
      const infos = [];
      let forwarded = false;
      await startServer({
        logger: {
          warn: (entry) => warnings.push(entry),
          info: (entry) => infos.push(entry),
        },
        supabaseFetch: async () => {
          forwarded = true;
          return new Response(
            JSON.stringify({ session_token: "must-not-be-logged" }),
            { status: 401 },
          );
        },
      });

      const rejected = await fetch(`${baseUrl}/api/functions/line-auth`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id_token: "must-not-be-logged" }),
      });
      assert.equal(rejected.status, 401);
      assert.deepEqual(warnings[0], {
        event: "supabase_function_proxy_rejected",
        functionName: "line-auth",
        reason: "missing_apikey",
      });
      assert.equal(forwarded, false);

      const upstreamResponse = await fetch(
        `${baseUrl}/api/functions/line-auth`,
        {
          method: "POST",
          headers: {
            apikey: "public-client-key",
            "content-type": "application/json",
          },
          body: JSON.stringify({ id_token: "must-not-be-logged" }),
        },
      );
      assert.equal(upstreamResponse.status, 401);
      assert.deepEqual(infos[0], {
        event: "supabase_function_response",
        functionName: "line-auth",
        status: 401,
      });
      assert.equal(JSON.stringify([...warnings, ...infos]).includes("must-not-be-logged"), false);
    });

    it("rejects unapproved function names without forwarding the request", async () => {
      let forwarded = false;
      await startServer({
        supabaseFetch: async () => {
          forwarded = true;
          return new Response("{}");
        },
      });

      const response = await fetch(`${baseUrl}/api/functions/arbitrary`, {
        method: "POST",
        headers: {
          apikey: "public-client-key",
          authorization: "Bearer public-client-key",
          "content-type": "application/json",
        },
        body: "{}",
      });

      assert.equal(response.status, 404);
      assert.equal(forwarded, false);
    });

    it("returns an explicit gateway error when Supabase cannot be reached", async () => {
      await startServer({
        supabaseFetch: async () => {
          throw new Error("private network error");
        },
      });

      const response = await fetch(`${baseUrl}/api/functions/draw-prize`, {
        method: "POST",
        headers: {
          apikey: "public-client-key",
          authorization: "Bearer opaque-session",
          "content-type": "application/json",
        },
        body: "{}",
      });

      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), {
        error: "SUPABASE_FUNCTION_UNAVAILABLE",
      });
    });
  });
});
