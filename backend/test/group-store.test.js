import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createGroupStore } from "../src/group-store.js";

let directory;
let store;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "lucky-draw-backend-"));
  store = createGroupStore(path.join(directory, "private", "line-group.json"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("group ID store", () => {
  it("persists and retrieves the group ID without exposing unrelated data", async () => {
    await store.setGroupId("C-private-group-id");
    assert.equal(await store.getGroupId(), "C-private-group-id");

    const saved = JSON.parse(
      await readFile(path.join(directory, "private", "line-group.json"), "utf8"),
    );
    assert.deepEqual(Object.keys(saved).sort(), ["groupId", "updatedAt"]);
  });

  it("rejects an empty or oversized group ID", async () => {
    await assert.rejects(store.setGroupId(""), /Invalid LINE group ID/);
    await assert.rejects(
      store.setGroupId("x".repeat(257)),
      /Invalid LINE group ID/,
    );
  });
});
