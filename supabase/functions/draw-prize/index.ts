
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

const drawErrorMessages: Record<string, string> = {
  METHOD_NOT_ALLOWED: "คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่",
  SERVER_CONFIGURATION_ERROR: "ระบบยังตั้งค่าไม่ครบ กรุณาติดต่อผู้จัดกิจกรรม",
  MISSING_SESSION_TOKEN: "กรุณาเข้าสู่ระบบ LINE ก่อนจับรางวัล",
  INVALID_SESSION_TOKEN: "เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่",
  SESSION_EXPIRED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
  ALREADY_DRAWN: "บัญชี LINE นี้จับรางวัลไปแล้ว",
  NO_REMAINING_PRIZES: "ขออภัย รางวัลถูกจับครบแล้ว",
  DRAW_FAILED: "จับรางวัลไม่สำเร็จ กรุณาลองใหม่หรือติดต่อผู้จัดกิจกรรม",
  INTERNAL_SERVER_ERROR: "ระบบจับรางวัลขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง",
};

function errorResponse(code: string, status: number): Response {
  return jsonResponse(
    {
      success: false,
      code,
      error: code,
      message: drawErrorMessages[code] ?? drawErrorMessages.DRAW_FAILED,
    },
    status,
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function publicPrizeResult(value: unknown): Record<string, string> | null {
  const outer = asRecord(value);
  if (!outer) return null;
  const record = asRecord(outer.result) ?? asRecord(outer.prize) ?? outer;

  const allowedFields = [
    "prize_name",
    "name",
    "title",
    "label",
    "prize_type",
    "prize_category",
    "type",
    "category",
    "drawn_at",
    "draw_time",
    "created_at",
    "createdAt",
    "draw_timestamp",
    "timestamp",
  ];
  const result: Record<string, string> = {};

  for (const field of allowedFields) {
    const fieldValue = record[field];
    if (typeof fieldValue === "string" && fieldValue.trim()) {
      result[field] = fieldValue.trim();
    }
  }

  if (
    !result.prize_name &&
    !result.name &&
    !result.title &&
    !result.label
  ) {
    return null;
  }
  return result;
}

function knownDrawError(values: unknown[]): string | null {
  const text = values
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const codes = [
    "ALREADY_DRAWN",
    "DUPLICATE_DRAW",
    "DRAW_ALREADY_COMPLETED",
    "NO_REMAINING_PRIZES",
    "NO_REMAINING_PRIZE",
    "NO_PRIZES_LEFT",
    "NO_PRIZES_AVAILABLE",
    "NO_PRIZE_AVAILABLE",
    "NO_PRIZES",
  ];
  return codes.find((code) => text.includes(code)) ?? null;
}

function normalizedDrawErrorCode(code: string): string {
  if (
    ["ALREADY_DRAWN", "DUPLICATE_DRAW", "DRAW_ALREADY_COMPLETED"].includes(
      code,
    )
  ) {
    return "ALREADY_DRAWN";
  }
  if (
    [
      "NO_REMAINING_PRIZES",
      "NO_REMAINING_PRIZE",
      "NO_PRIZES_LEFT",
      "NO_PRIZES_AVAILABLE",
      "NO_PRIZE_AVAILABLE",
      "NO_PRIZES",
    ].includes(code)
  ) {
    return "NO_REMAINING_PRIZES";
  }
  return "DRAW_FAILED";
}

function rpcFailure(data: unknown): {
  code: string;
  result?: unknown;
} | null {
  const row = Array.isArray(data) ? data[0] : data;
  const record = asRecord(row);
  if (!record) return null;

  const code = knownDrawError([
    record.code,
    record.error,
    record.message,
  ]);
  if (code) {
    return {
      code: normalizedDrawErrorCode(code),
      result: record.result ?? record.existing_result ?? record.draw_result,
    };
  }
  if (record.success === false) return { code: "DRAW_FAILED" };
  return null;
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);

  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  if (!supabaseKey.startsWith("sb_secret_")) {
    return fetch;
  }

  return (input, init) => {
    const requestHeaders =
      init?.headers ?? (input instanceof Request ? input.headers : undefined);
    const headers = new Headers(requestHeaders);
    if (headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }

    return fetch(input, { ...init, headers });
  };
}

async function verifySessionToken(
  token: string,
  secret: string,
): Promise<
  | { session: Record<string, unknown>; errorCode: null }
  | { session: null; errorCode: "INVALID_SESSION_TOKEN" | "SESSION_EXPIRED" }
> {
  try {
    const parts = token.split(".");

    if (parts.length !== 3) {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }

    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(headerPart)),
    );

    if (header.alg !== "HS256" || header.typ !== "JWT") {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }

    const payload = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(payloadPart)),
    );

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );

    if (!valid) {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }

    if (payload.iss !== "lucky-draw-bot") {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }
    if (
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.line_user_id !== "string" ||
      !payload.line_user_id
    ) {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }
    if (typeof payload.exp !== "number") {
      return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
    }
    if (payload.exp <= Math.floor(Date.now() / 1000)) {
      return { session: null, errorCode: "SESSION_EXPIRED" };
    }

    return { session: payload, errorCode: null };
  } catch (error) {
    console.warn("[draw-prize] session_token_invalid", {
      errorType: error instanceof Error ? error.name : "unknown",
    });
    return { session: null, errorCode: "INVALID_SESSION_TOKEN" };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return errorResponse("METHOD_NOT_ALLOWED", 405);
  }

  try {
    // 1. อ่านค่าจาก Environment
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const appSessionSecret = Deno.env.get("APP_SESSION_SECRET");

    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const legacyServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    let supabaseKey = legacyServiceKey;

    if (secretKeysRaw) {
      try {
        const secretKeys = JSON.parse(secretKeysRaw);
        supabaseKey = secretKeys.default || supabaseKey;
      } catch {
        console.error("Cannot parse SUPABASE_SECRET_KEYS");
      }
    }

    if (!supabaseUrl || !supabaseKey || !appSessionSecret) {
      console.error("Missing required environment variables");

      return errorResponse("SERVER_CONFIGURATION_ERROR", 500);
    }

    // 2. ตรวจสอบ Authorization Header
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return errorResponse("MISSING_SESSION_TOKEN", 401);
    }

    const bearer = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!bearer) {
      return errorResponse("INVALID_SESSION_TOKEN", 401);
    }

    const token = bearer[1].trim();

    if (!token) {
      return errorResponse("INVALID_SESSION_TOKEN", 401);
    }

    // 3. ตรวจสอบ Session Token
    const validation = await verifySessionToken(
      token,
      appSessionSecret,
    );

    if (!validation.session) {
      return errorResponse(validation.errorCode, 401);
    }
    const session = validation.session;

    // 4. เชื่อมต่อ Supabase
    const supabase = createClient(
      supabaseUrl,
      supabaseKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: {
          fetch: createSupabaseFetch(supabaseKey),
        },
      },
    );

    // 5. เรียก SQL Function เพื่อสุ่มรางวัล
    const { data, error } = await supabase.rpc(
      "draw_prize",
      {
        p_line_user_id: session.line_user_id,
      },
    );

    if (error) {
      const code =
        knownDrawError([error.code, error.message]) ?? "DRAW_FAILED";
      const normalizedCode = normalizedDrawErrorCode(code);
      console.error("[draw-prize] rpc_failed", {
        errorCode:
          typeof error.code === "string" ? error.code : "unknown",
        code: normalizedCode,
      });
      return errorResponse(
        normalizedCode,
        normalizedCode === "DRAW_FAILED" ? 500 : 409,
      );
    }

    const businessFailure = rpcFailure(data);
    if (businessFailure) {
      const publicResult = publicPrizeResult(businessFailure.result);
      return jsonResponse(
        {
          success: false,
          code: businessFailure.code,
          error: businessFailure.code,
          message:
            drawErrorMessages[businessFailure.code] ??
            drawErrorMessages.DRAW_FAILED,
          ...(publicResult ? { result: publicResult } : {}),
        },
        businessFailure.code === "DRAW_FAILED" ? 500 : 409,
      );
    }

    const result = Array.isArray(data) ? data[0] : data;
    const publicResult = publicPrizeResult(result);
    if (!publicResult) return errorResponse("DRAW_FAILED", 502);

    // 6. ส่งผลลัพธ์กลับไปยังเว็บไซต์
    return jsonResponse({
      success: true,
      code: "DRAW_SUCCESS",
      message: "DRAW_SUCCESS",
      result: publicResult,
    });

  } catch (error) {
    console.error("[draw-prize] unexpected_error", {
      errorType: error instanceof Error ? error.name : "unknown",
    });
    return errorResponse("INTERNAL_SERVER_ERROR", 500);
  }
});
