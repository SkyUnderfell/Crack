
import test from "node:test";
import assert from "node:assert/strict";
import { startAnnouncementWorker } from "../src/announcement-worker.js";

const TEST_JOB = {
  draw_result_id: "e90fa4df-f4cb-4acc-bb9f-2a6bb7211432",
  target_group_id: "C123456789",
  message_text: "🎉 ผลจับรางวัล Lucky Draw: Test ได้รับรางวัล Plate",
};

function createLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}

function createSignal() {
  let resolve;

  const promise = new Promise((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

test("sends an announcement and marks it as delivered", async () => {
  const delivered = createSignal();
  const calls = [];
  let claimCount = 0;
  let retryKey;

  const supabaseClient = {
    async rpc(name, args) {
      calls.push({ name, args });

      if (name === "claim_line_announcement_outbox") {
        claimCount++;
        return {
          data: claimCount === 1 ? [TEST_JOB] : [],
          error: null,
        };
      }

      if (name === "mark_line_announcement_sending") {
        return { data: true, error: null };
      }

      if (name === "complete_line_announcement_outbox") {
        delivered.resolve();
        return { data: true, error: null };
      }

      throw new Error(`Unexpected RPC: ${name}`);
    },
  };

  const lineClient = {
    async pushMessage(request, key) {
      assert.equal(request.to, TEST_JOB.target_group_id);
      assert.equal(request.messages[0].text, TEST_JOB.message_text);
      retryKey = key;
    },
  };

  const worker = startAnnouncementWorker({
    supabaseClient,
    lineClient,
    logger: createLogger(),
    pollIntervalMs: 10000,
  });

  try {
    await delivered.promise;

    assert.equal(retryKey, TEST_JOB.draw_result_id);

    assert.ok(
      calls.some(
        (call) =>
          call.name === "mark_line_announcement_sending",
      ),
    );

    assert.ok(
      calls.some(
        (call) =>
          call.name === "complete_line_announcement_outbox",
      ),
    );
  } finally {
    worker.stop();
    await worker.done;
  }
});

test("treats LINE 409 as an already accepted announcement", async () => {
  const delivered = createSignal();
  let claimCount = 0;
  let pushCount = 0;

  const supabaseClient = {
    async rpc(name) {
      if (name === "claim_line_announcement_outbox") {
        claimCount++;

        return {
          data: claimCount === 1 ? [TEST_JOB] : [],
          error: null,
        };
      }

      if (name === "mark_line_announcement_sending") {
        return { data: true, error: null };
      }

      if (name === "complete_line_announcement_outbox") {
        delivered.resolve();
        return { data: true, error: null };
      }

      throw new Error(`Unexpected RPC: ${name}`);
    },
  };

  const lineClient = {
    async pushMessage() {
      pushCount++;

      const error = new Error("Already accepted");
      error.statusCode = 409;
      throw error;
    },
  };

  const worker = startAnnouncementWorker({
    supabaseClient,
    lineClient,
    logger: createLogger(),
    pollIntervalMs: 10000,
  });

  try {
    await delivered.promise;

    assert.equal(pushCount, 1);
  } finally {
    worker.stop();
    await worker.done;
  }
});

test("records a retry when LINE returns HTTP 429", async () => {
  const failed = createSignal();
  let claimCount = 0;
  let failureArgs;

  const supabaseClient = {
    async rpc(name, args) {
      if (name === "claim_line_announcement_outbox") {
        claimCount++;

        return {
          data: claimCount === 1 ? [TEST_JOB] : [],
          error: null,
        };
      }

      if (name === "mark_line_announcement_sending") {
        return { data: true, error: null };
      }

      if (name === "fail_line_announcement_outbox") {
        failureArgs = args;
        failed.resolve();
        return { data: true, error: null };
      }

      throw new Error(`Unexpected RPC: ${name}`);
    },
  };

  const lineClient = {
    async pushMessage() {
      const error = new Error("Rate limit exceeded");
      error.statusCode = 429;
      throw error;
    },
  };

  const worker = startAnnouncementWorker({
    supabaseClient,
    lineClient,
    logger: createLogger(),
    pollIntervalMs: 10000,
  });

  try {
    await failed.promise;

    assert.equal(
      failureArgs.p_draw_result_id,
      TEST_JOB.draw_result_id,
    );

    assert.equal(failureArgs.p_error_code, "LINE_RATE_LIMIT");

    assert.ok(
      failureArgs.p_retry_after_seconds >= 1 &&
      failureArgs.p_retry_after_seconds <= 3600,
    );
  } finally {
    worker.stop();
    await worker.done;
  }
});

test("rejects an invalid batch size", () => {
  assert.throws(
    () =>
      startAnnouncementWorker({
        supabaseClient: {},
        lineClient: {},
        batchSize: 0,
      }),
    /Invalid announcement worker batch size/,
  );
});

test("rejects an invalid lease duration", () => {
  assert.throws(
    () =>
      startAnnouncementWorker({
        supabaseClient: {},
        lineClient: {},
        leaseSeconds: 5,
      }),
    /Invalid announcement worker lease duration/,
  );
});
