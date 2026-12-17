import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMissingRequiredConfig, loadConfig } from "../src/config.js";

describe("backend configuration", () => {
  it("binds to loopback by default", () => {
    assert.equal(loadConfig({}).host, "127.0.0.1");
  });

  it("rejects a weak announcement token before startup", () => {
    const config = loadConfig({
      LINE_CHANNEL_ACCESS_TOKEN: "line-token",
      LINE_CHANNEL_SECRET: "line-secret",
      ANNOUNCEMENT_API_TOKEN: "too-short",
    });

    assert.deepEqual(getMissingRequiredConfig(config), [
      "ANNOUNCEMENT_API_TOKEN (must be at least 32 characters)",
    ]);
  });
});
