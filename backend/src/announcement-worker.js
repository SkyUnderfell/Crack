
import { randomUUID } from "node:crypto";

const DEFAULT_BATCH_SIZE = 1;
const DEFAULT_LEASE_SECONDS = 600;
const DEFAULT_POLL_INTERVAL_MS = 10000;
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

function getRetryDelay(error) {
  const retryAfter =
    error?.headers?.["retry-after"] ??
    error?.response?.headers?.["retry-after"] ??
    error?.originalError?.response?.headers?.["retry-after"];

  if (retryAfter !== undefined && retryAfter !== null) {
    const value = String(retryAfter).trim();
    const seconds = Number(value);

    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(3600, Math.max(1, Math.ceil(seconds)));
    }

    const date = Date.parse(value);

    if (Number.isFinite(date)) {
      return Math.min(
        3600,
        Math.max(1, Math.ceil((date - Date.now()) / 1000)),
      );
    }
  }

  return DEFAULT_RETRY_DELAY_SECONDS;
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

async function callRpc(supabaseClient, functionName, args) {
  const { data, error } = await supabaseClient.rpc(functionName, args);

  if (error) {
    throw new Error(
      `Supabase RPC ${functionName} failed: ${error.message}`,
      { cause: error },
    );
  }

  return data;
}

async function processAnnouncement({
  job,
  leaseToken,
  supabaseClient,
  lineClient,
  logger,
}) {
  const drawResultId = job.draw_result_id;

  // ตรวจสอบ Lease และบันทึกว่ากำลังจะส่งข้อความ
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

  try {
    // ใช้ draw_result_id เป็น Retry Key
    await lineClient.pushMessage(request, drawResultId);
  } catch (error) {
    // LINE ตอบ 409 หมายถึง Retry Key นี้เคยถูกรับไปแล้ว
    if (!isDuplicateAccepted(error)) {
      throw error;
    }

    logger.info("LINE already accepted this announcement", {
      drawResultId,
    });
  }

  // ยืนยันว่าประกาศผลสำเร็จ
  const completed = await callRpc(
    supabaseClient,
    "complete_line_announcement_outbox",
    {
      p_draw_result_id: drawResultId,
      p_lease_token: leaseToken,
    },
  );

  if (completed !== true) {
    throw new Error("Could not confirm announcement delivery");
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
}) {
  try {
    await processAnnouncement({
      job,
      leaseToken,
      supabaseClient,
      lineClient,
      logger,
    });
  } catch (error) {
    logger.error("Announcement delivery failed", {
      drawResultId: job.draw_result_id,
      status: getHttpStatus(error),
      code: getErrorCode(error),
      message: error?.message ?? String(error),
    });

    try {
      await callRpc(
        supabaseClient,
        "fail_line_announcement_outbox",
        {
          p_draw_result_id: job.draw_result_id,
          p_lease_token: leaseToken,
          p_error_code: classifyError(error),
          p_retry_after_seconds: getRetryDelay(error),
        },
      );
    } catch (failError) {
      logger.error("Could not update failed announcement", {
        drawResultId: job.draw_result_id,
        message: failError?.message ?? String(failError),
      });
    }
  }
}

async function processBatch({
  supabaseClient,
  lineClient,
  logger,
  batchSize,
  leaseSeconds,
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
    throw new Error("Announcement worker requires Supabase client");
  }

  if (!lineClient) {
    throw new Error("Announcement worker requires LINE client");
  }

  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 25) {
    throw new Error("Invalid announcement worker batch size");
  }

  if (
    !Number.isInteger(leaseSeconds) ||
    leaseSeconds < 10 ||
    leaseSeconds > 600
  ) {
    throw new Error("Invalid announcement worker lease duration");
  }

  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1000) {
    throw new Error("Invalid announcement worker polling interval");
  }

  let running = true;
  let wakeTimer = null;
  let wakeResolve = null;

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
    logger.info("Announcement worker started");

    while (running) {
      let processed = 0;

      try {
        processed = await processBatch({
          supabaseClient,
          lineClient,
          logger,
          batchSize,
          leaseSeconds,
        });
      } catch (error) {
        logger.error("Announcement worker cycle failed", {
          message: error?.message ?? String(error),
        });
      }

      if (!running) {
        break;
      }

      // ถ้าไม่มีงาน ให้รอก่อนตรวจสอบอีกครั้ง
      if (processed === 0) {
        await waitForNextCycle();
      }
    }

    logger.info("Announcement worker stopped");
  }

  const workerPromise = run();

  return {
    stop() {
      if (!running) {
        return;
      }

      running = false;
      wakeWorker();
    },

    done: workerPromise,
  };
}
