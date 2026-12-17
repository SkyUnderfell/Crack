import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMissingRequiredConfig, loadConfig } from "../src/config.js";

describe("backend configuration", () => {
  it("binds to all interfaces when HOST is unset", () => {
    assert.equal(loadConfig({}).host, "0.0.0.0");
  });

  it("uses HOST and PORT supplied by the runtime environment", () => {
    const previousHost = process.env.HOST;
    const previousPort = process.env.PORT;
    try {
      process.env.HOST = "0.0.0.0";
      process.env.PORT = "10000";

      const config = loadConfig();
      assert.equal(config.host, "0.0.0.0");
      assert.equal(config.port, 10000);
    } finally {
      if (previousHost === undefined) delete process.env.HOST;
      else process.env.HOST = previousHost;
      if (previousPort === undefined) delete process.env.PORT;
      else process.env.PORT = previousPort;
    }
  });

  it("keeps local development on loopback when configured", () => {
    assert.equal(
      loadConfig({ HOST: "127.0.0.1", PORT: "3001" }).host,
      "127.0.0.1",
    );
    assert.equal(loadConfig({ HOST: "127.0.0.1", PORT: "3001" }).port, 3001);
  });

  it("rejects a weak announcement token before startup", () => {
    const config = loadConfig({
      LINE_CHANNEL_ACCESS_TOKEN: "line-token",
      LINE_CHANNEL_SECRET: "line-secret",
      ANNOUNCEMENT_API_TOKEN: "too-short",
    });

    assert.deepEqual(getMissingRequiredConfig(config), [
      "SUPABASE_URL",
      "SUPABASE_SERVER_KEY",
      "ANNOUNCEMENT_API_TOKEN (must be at least 32 characters)",
    ]);
  });

  it("accepts Supabase credentials for persistent group storage", () => {
    const config = loadConfig({
      LINE_CHANNEL_ACCESS_TOKEN: "line-token",
      LINE_CHANNEL_SECRET: "line-secret",
      ANNOUNCEMENT_API_TOKEN: "a".repeat(32),
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVER_KEY: "server-key",
    });

    assert.deepEqual(getMissingRequiredConfig(config), []);
  });
});
