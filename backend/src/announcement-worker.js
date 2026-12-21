
import { randomUUID } from "node:crypto";

const DEFAULT_BATCH_SIZE = 1;
const DEFAULT_LEASE_SECONDS = 600;
const DEFAULT_POLL_INTERVAL_MS = 10000;

// เว้นระยะระหว่างการส่งแต่ละข้อความ
const DEFAULT_SEND_INTERVAL_MS = 5000;

// ระยะเวลาพักเมื่อเจอ 429
const DEFAULT_RATE_LIMIT_BASE_MS = 60000;
const MAX_RATE_LIMIT_DELAY_MS = 3600000;

const DEFAULT_RETRY_DELAY_SECONDS = 60;

const RETRYABLE_NETWORK_CODES = new Set([
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHttpStatus(error) {
  return (
    error?.statusCode ??
    error?.status ??
    error?.response?.status ??
    error?.originalError?.response?.status ??
    error?.cause?.status ??
    null
  );
}

function getErrorCode(error) {
  return (
    error?.code ??
    error?.cause?.code ??
    error?.originalError?.code ??
    ""
  );
}

function getHeaders(error) {
  return (
    error?.headers ??
    error?.response?.headers ??
    error?.originalError?.response?.headers ??
    {}
  );
}

function getHeader(headers, name) {
  if (!headers) return null;

  if (typeof headers.get === "function") {
    return headers.get(name);
  }

  const key = Object.keys(headers).find(
    (item) => item.toLowerCase() === name.toLowerCase(),
  );

  return key ? headers[key] : null;
}

function getResponseBody(error) {
  const body =
    error?.body ??
    error?.response?.data ??
    error?.response?.body ??
    error?.originalError?.response?.data ??
    error?.originalError?.response?.body ??
    null;

  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return { message: body };
    }
  }

  return body && typeof body === "object" ? body : null;
}

function getLineErrorMessage(error) {
  const body = getResponseBody(error);

  return (
    body?.message ??
    error?.response?.statusText ??
    error?.message ??
    "Unknown LINE API error"
  );
}

function getLineRequestId(error) {
  const headers = getHeaders(error);

  return (
    getHeader(headers, "x-line-request-id") ??
    getHeader(headers, "x-line-accepted-request-id") ??
    null
  );
}

function classifyError(error) {
  const status = getHttpStatus(error);
  const code = getErrorCode(error);

  if (status === 429) {
    return "LINE_RATE_LIMIT";
  }

  if (status >= 500 && status <= 599) {
    return "LINE_API_ERROR";
  }

  if (RETRYABLE_NETWORK_CODES.has(code)) {
    if (
      code === "ETIMEDOUT" ||
      code === "ESOCKETTIMEDOUT" ||
      code === "UND_ERR_CONNECT_TIMEOUT"
    ) {
      return "LINE_TIMEOUT";
    }

    return "LINE_NETWORK_ERROR";
  }

  return "LINE_API_ERROR";
}

function isDuplicateAccepted(error) {
  return getHttpStatus(error) === 409;
}

function getRetryDelay(error, attemptCount = 1) {
  const status = getHttpStatus(error);

  if (status === 429) {
    // Exponential backoff + random jitter
    const exponent = Math.min(
      Math.max(0, attemptCount - 1),
      5,
    );

    const baseDelay =
      DEFAULT_RATE_LIMIT_BASE_MS * 2 ** exponent;

    const jitter = Math.floor(
      Math.random() * Math.min(baseDelay * 0.3, 30000),
    );

    return Math.min(
      MAX_RATE_LIMIT_DELAY_MS,
      baseDelay + jitter,
    );
  }

  return DEFAULT_RETRY_DELAY_SECONDS * 1000;
}

async function callRpc(supabaseClient, functionName, args) {
  const { data, error } = await supabaseClient.rpc(
    functionName,
    args,
  );

  if (error) {
    throw new Error(
      `Supabase RPC ${functionName} failed: ${error.message}`,
      { cause: error },
    );
  }

  return data;
}

// ควบคุมความถี่การส่งแบบ Global ภายใน Worker instance
function createSendGate({
  intervalMs = DEFAULT_SEND_INTERVAL_MS,
  logger = console,
}) {
  let nextSendAt = 0;

  return {
    async wait() {
      const remaining = nextSendAt - Date.now();

      if (remaining > 0) {
        logger.info("Announcement rate limiter waiting", {
          waitMs: remaining,
        });

        await sleep(remaining);
      }

      nextSendAt = Date.now() + intervalMs;
    },

    pause(ms) {
      nextSendAt = Math.max(
        nextSendAt,
        Date.now() + ms,
      );

      logger.warn("Announcement sending paused", {
        pauseMs: ms,
      });
    },
  };
}

async function processAnnouncement({
  job,
  leaseToken,
  supabaseClient,
  lineClient,
  logger,
  sendGate,
}) {
  const drawResultId = job.draw_result_id;

  const canSend = await callRpc(
    supabaseClient,
    "mark_line_announcement_sending",
    {
      p_draw_result_id: drawResultId,
      p_lease_token: leaseToken,
    },
  );

  if (canSend !== true) {
    logger.warn("Announcement cannot be sent", {
      drawResultId,
    });

    return;
  }

  const request = {
    to: job.target_group_id,
    messages: [
      {
        type: "text",
        text: job.message_text,
      },
    ],
  };

  // รอให้ถึงเวลาที่อนุญาตก่อนส่ง
  await sendGate.wait();

  try {
    await lineClient.pushMessage(
      request,
      drawResultId,
    );
  } catch (error) {
    if (!isDuplicateAccepted(error)) {
      throw error;
    }

    logger.info(
      "LINE already accepted this announcement",
      { drawResultId },
    );
  }

  const completed = await callRpc(
    supabaseClient,
    "complete_line_announcement_outbox",
    {
      p_draw_result_id: drawResultId,
      p_lease_token: leaseToken,
    },
  );

  if (completed !== true) {
    throw new Error(
      "Could not confirm announcement delivery",
    );
  }

  logger.info("Announcement delivered", {
    drawResultId,
  });
}

async function processWithRetry({
  job,
  leaseToken,
  supabaseClient,
  lineClient,
  logger,
  sendGate,
}) {
  try {
    await processAnnouncement({
      job,
      leaseToken,
      supabaseClient,
      lineClient,
      logger,
      sendGate,
    });
  } catch (error) {
    const status = getHttpStatus(error);
    const lineMessage = getLineErrorMessage(error);
    const requestId = getLineRequestId(error);
    const attemptCount = Number(job.attempt_count || 1);

    logger.error("Announcement delivery failed", {
      drawResultId: job.draw_result_id,
      status,
      code: getErrorCode(error),
      lineMessage,
      requestId,
      attemptCount,
    });

    const retryDelayMs = getRetryDelay(
      error,
      attemptCount,
    );

    // หากเจอ 429 ให้พัก Worker ก่อนส่งงานถัดไปด้วย
    if (status === 429) {
      sendGate.pause(retryDelayMs);
    }

    try {
      await callRpc(
        supabaseClient,
        "fail_line_announcement_outbox",
        {
          p_draw_result_id: job.draw_result_id,
          p_lease_token: leaseToken,
          p_error_code: classifyError(error),
          p_retry_after_seconds: Math.max(
            1,
            Math.min(
              3600,
              Math.ceil(retryDelayMs / 1000),
            ),
          ),
        },
      );
    } catch (failError) {
      logger.error(
        "Could not update failed announcement",
        {
          drawResultId: job.draw_result_id,
          message:
            failError?.message ?? String(failError),
        },
      );
    }
  }
}

async function processBatch({
  supabaseClient,
  lineClient,
  logger,
  batchSize,
  leaseSeconds,
  sendGate,
}) {
  const leaseToken = randomUUID();

  const jobs = await callRpc(
    supabaseClient,
    "claim_line_announcement_outbox",
    {
      p_batch_size: batchSize,
      p_lease_seconds: leaseSeconds,
      p_lease_token: leaseToken,
    },
  );

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return 0;
  }

  for (const job of jobs) {
    await processWithRetry({
      job,
      leaseToken,
      supabaseClient,
      lineClient,
      logger,
      sendGate,
    });
  }

  return jobs.length;
}

export function startAnnouncementWorker({
  supabaseClient,
  lineClient,
  logger = console,
  batchSize = DEFAULT_BATCH_SIZE,
  leaseSeconds = DEFAULT_LEASE_SECONDS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) {
  if (!supabaseClient) {
    throw new Error(
      "Announcement worker requires Supabase client",
    );
  }

  if (!lineClient) {
    throw new Error(
      "Announcement worker requires LINE client",
    );
  }

  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 25
  ) {
    throw new Error(
      "Invalid announcement worker batch size",
    );
  }

  if (
    !Number.isInteger(leaseSeconds) ||
    leaseSeconds < 10 ||
    leaseSeconds > 600
  ) {
    throw new Error(
      "Invalid announcement worker lease duration",
    );
  }

  if (
    !Number.isInteger(pollIntervalMs) ||
    pollIntervalMs < 1000
  ) {
    throw new Error(
      "Invalid announcement worker polling interval",
    );
  }

  let running = true;
  let wakeTimer = null;
  let wakeResolve = null;

  const sendGate = createSendGate({ logger });

  function waitForNextCycle() {
    return new Promise((resolve) => {
      wakeResolve = resolve;

      wakeTimer = setTimeout(() => {
        wakeTimer = null;
        wakeResolve = null;
        resolve();
      }, pollIntervalMs);
    });
  }

  function wakeWorker() {
    if (wakeTimer) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }

    if (wakeResolve) {
      const resolve = wakeResolve;
      wakeResolve = null;
      resolve();
    }
  }

  async function run() {
    logger.info("Announcement worker started", {
      batchSize,
      leaseSeconds,
      pollIntervalMs,
      sendIntervalMs: DEFAULT_SEND_INTERVAL_MS,
    });

    while (running) {
      let processed = 0;

      try {
        processed = await processBatch({
          supabaseClient,
          lineClient,
          logger,
          batchSize,
          leaseSeconds,
          sendGate,
        });
      } catch (error) {
        logger.error(
          "Announcement worker cycle failed",
          {
            message:
              error?.message ?? String(error),
          },
        );
      }

      if (!running) {
        break;
      }

      if (processed === 0) {
        await waitForNextCycle();
      }
    }

    logger.info("Announcement worker stopped");
  }

  const workerPromise = run();

  return {
    stop() {
      if (!running) return;

      running = false;
      wakeWorker();
    },

    done: workerPromise,
  };
}
