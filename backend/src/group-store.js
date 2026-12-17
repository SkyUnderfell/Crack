const TABLE_NAME = "line_group_config";
const DEFAULT_TIMEOUT_MS = 5000;

async function executeQuery(query, operation, timeoutMs) {
  const controller = new AbortController();
  let timeoutHandle;
  const timeout = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      controller.abort();
      reject(new Error("timeout"));
    }, timeoutMs);
  });

  let result;
  try {
    result = await Promise.race([
      query.abortSignal(controller.signal),
      timeout,
    ]);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Supabase ${operation} timed out`, { cause: error });
    }
    throw new Error(`Supabase ${operation} request failed`, { cause: error });
  } finally {
    clearTimeout(timeoutHandle);
  }

  if (result.error) {
    throw new Error(`Supabase ${operation} request failed`, {
      cause: result.error,
    });
  }
  return result.data;
}

export function createGroupStore(
  supabaseClient,
  { timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  if (!supabaseClient || typeof supabaseClient.from !== "function") {
    throw new Error("A Supabase client is required for group ID storage");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("Group ID storage timeout must be a positive integer");
  }

  return {
    async getGroupId() {
      const row = await executeQuery(
        supabaseClient
          .from(TABLE_NAME)
          .select("group_id")
          .eq("id", true)
          .maybeSingle(),
        "group ID read",
        timeoutMs,
      );
      return typeof row?.group_id === "string" ? row.group_id : null;
    },

    async setGroupId(groupId) {
      if (
        typeof groupId !== "string" ||
        groupId.length === 0 ||
        groupId.length > 256
      ) {
        throw new Error("Invalid LINE group ID");
      }

      await executeQuery(
        supabaseClient.from(TABLE_NAME).upsert(
          {
            id: true,
            group_id: groupId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" },
        ),
        "group ID write",
        timeoutMs,
      );
    },
  };
}
