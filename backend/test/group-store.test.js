import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGroupStore } from "../src/group-store.js";

function createSupabaseMock({
  readData = null,
  readError = null,
  writeError = null,
  neverResolve = false,
} = {}) {
  const calls = {
    table: null,
    selectedColumns: null,
    filter: null,
    upsert: null,
    signal: null,
  };

  function makeRequest(result) {
    return {
      abortSignal(signal) {
        calls.signal = signal;
        if (neverResolve) {
          return new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            });
          });
        }
        return Promise.resolve(result);
      },
    };
  }

  const client = {
    from(table) {
      calls.table = table;
      const query = {
        select(columns) {
          calls.selectedColumns = columns;
          return query;
        },
        eq(column, value) {
          calls.filter = [column, value];
          return query;
        },
        maybeSingle() {
          return makeRequest({ data: readData, error: readError });
        },
        upsert(row, options) {
          calls.upsert = { row, options };
          return makeRequest({ data: null, error: writeError });
        },
      };
      return query;
    },
  };

  return { client, calls };
}

describe("Supabase group ID store", () => {
  it("reads the singleton group ID from Supabase", async () => {
    const mock = createSupabaseMock({
      readData: { group_id: "C-private-group-id" },
    });
    const store = createGroupStore(mock.client);

    assert.equal(await store.getGroupId(), "C-private-group-id");
    assert.equal(mock.calls.table, "line_group_config");
    assert.equal(mock.calls.selectedColumns, "group_id");
    assert.deepEqual(mock.calls.filter, ["id", true]);
  });

  it("returns null when Supabase has no group ID row", async () => {
    const store = createGroupStore(createSupabaseMock().client);

    assert.equal(await store.getGroupId(), null);
  });

  it("upserts only the group ID and its update timestamp", async () => {
    const mock = createSupabaseMock();
    const store = createGroupStore(mock.client);

    await store.setGroupId("C-private-group-id");

    assert.equal(mock.calls.table, "line_group_config");
    assert.equal(mock.calls.upsert.row.id, true);
    assert.equal(mock.calls.upsert.row.group_id, "C-private-group-id");
    assert.ok(Number.isFinite(Date.parse(mock.calls.upsert.row.updated_at)));
    assert.deepEqual(Object.keys(mock.calls.upsert.row).sort(), [
      "group_id",
      "id",
      "updated_at",
    ]);
    assert.deepEqual(mock.calls.upsert.options, { onConflict: "id" });
  });

  it("surfaces Supabase errors without including database details in the message", async () => {
    const store = createGroupStore(
      createSupabaseMock({
        readError: new Error("private database detail"),
      }).client,
    );

    await assert.rejects(store.getGroupId(), {
      message: "Supabase group ID read request failed",
    });
  });

  it("aborts Supabase reads that exceed the timeout", async () => {
    const mock = createSupabaseMock({ neverResolve: true });
    const store = createGroupStore(mock.client, { timeoutMs: 10 });

    await assert.rejects(store.getGroupId(), {
      message: "Supabase group ID read timed out",
    });
    assert.equal(mock.calls.signal.aborted, true);
  });

  it("rejects empty or oversized group IDs", async () => {
    const mock = createSupabaseMock();
    const store = createGroupStore(mock.client);

    await assert.rejects(store.setGroupId(""), /Invalid LINE group ID/);
    await assert.rejects(
      store.setGroupId("x".repeat(257)),
      /Invalid LINE group ID/,
    );
    assert.equal(mock.calls.upsert, null);
  });
});
