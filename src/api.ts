import { config, hasSupabasePublicConfig } from "./config";
import type {
  AuthenticatedMember,
  DrawResult,
  Member,
  PrizeCategory,
} from "./types";

type JsonRecord = Record<string, unknown>;

export class ApiError extends Error {
  readonly code: string | null;
  readonly status: number | null;
  readonly result: DrawResult | null;

  constructor(
    message: string,
    options: {
      code?: string | null;
      status?: number | null;
      result?: DrawResult | null;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = options.code ?? null;
    this.status = options.status ?? null;
    this.result = options.result ?? null;
  }
}

function asRecord(value: unknown): JsonRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as JsonRecord;
}

function getString(
  records: Array<JsonRecord | null>,
  keys: string[],
): string | null {
  for (const record of records) {
    if (!record) continue;
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim();
      }
    }
  }
  return null;
}

function normalizedCategory(value: string | null): PrizeCategory | null {
  if (!value) return null;
  const normalized = value.toLowerCase();
  if (normalized.includes("plate") || normalized.includes("จาน")) return "plate";
  if (normalized.includes("bowl") || normalized.includes("ชาม")) return "bowl";
  if (
    normalized.includes("opener") ||
    normalized.includes("bottle") ||
    normalized.includes("ที่เปิดขวด")
  ) {
    return "opener";
  }
  return null;
}

export function parseDrawResult(value: unknown): DrawResult | null {
  const outer = asRecord(value);
  if (!outer) return null;

  const nested = asRecord(outer.result) ?? asRecord(outer.prize);
  const source = nested ?? outer;
  const name = getString([source, outer], [
    "prize_name",
    "name",
    "title",
    "label",
  ]);
  if (!name) return null;

  const categoryValue = getString([source, outer], [
    "prize_type",
    "prize_category",
    "type",
    "category",
  ]);
  const drawnAt = getString([source, outer], [
    "drawn_at",
    "draw_time",
    "created_at",
    "createdAt",
    "draw_timestamp",
    "timestamp",
  ]);

  return {
    prizeName: name,
    prizeCategory: normalizedCategory(categoryValue),
    drawnAt,
  };
}

function getPayloadCode(payload: JsonRecord | null): string | null {
  const code = getString(
    [payload, asRecord(payload?.error)],
    ["code", "status", "error_code"],
  ) ?? getString([payload], ["error"]);
  const normalized = code?.toUpperCase() ?? null;
  return normalized && /^[A-Z0-9_]{1,64}$/.test(normalized)
    ? normalized
    : null;
}

function getPayloadMessage(payload: JsonRecord | null): string | null {
  return getString([asRecord(payload?.error), payload], [
    "message",
    "error_description",
    "error",
  ]);
}

export function parseAuthResponse(value: unknown): AuthenticatedMember {
  const payload = asRecord(value);
  if (!payload) {
    throw new ApiError("ระบบยืนยันตัวตน LINE ส่งข้อมูลกลับมาไม่ถูกต้อง");
  }

  const data = asRecord(payload.data);
  const code = getPayloadCode(payload);
  const existingResult =
    parseDrawResult(payload.existing_result) ??
    parseDrawResult(payload.draw_result) ??
    parseDrawResult(data?.existing_result) ??
    parseDrawResult(data?.draw_result);
  const isAlreadyDrawn =
    code === "ALREADY_DRAWN" ||
    code === "DUPLICATE_DRAW" ||
    code === "DRAW_ALREADY_COMPLETED";
  if (
    code &&
    !["AUTH_SUCCESS", "LINE_AUTH_SUCCESS"].includes(code) &&
    !(isAlreadyDrawn && existingResult)
  ) {
    throw new ApiError("ไม่สามารถเข้าสู่ระบบ LINE ได้", { code, result: existingResult });
  }

  const token = getString([payload, data], ["session_token", "sessionToken"]);
  if (!token && !existingResult) {
    throw new ApiError(
      "ระบบยืนยันตัวตน LINE ไม่ได้ส่งโทเคนกลับมา กรุณาตรวจสอบการตั้งค่า line-auth",
      { code },
    );
  }

  const member =
    asRecord(payload.member) ??
    asRecord(data?.member) ??
    payload;

  return {
    sessionToken: token,
    member: parseMember(member),
    existingResult,
  };
}

export function parseDrawResponse(value: unknown): DrawResult {
  const payload = asRecord(value);
  const code = getPayloadCode(payload);
  const result =
    parseDrawResult(payload?.result) ??
    parseDrawResult(payload?.draw_result) ??
    parseDrawResult(payload?.data);

  if (code !== "DRAW_SUCCESS") {
    throw new ApiError(
      "ระบบยังไม่ยืนยันผลการจับรางวัล",
      { code, result },
    );
  }
  if (!result) {
    throw new ApiError(
      "ระบบยืนยันว่าจับรางวัลสำเร็จ แต่ไม่มีรายละเอียดรางวัลส่งกลับมา",
      { code },
    );
  }
  return result;
}

async function postFunction<T>(
  functionName: string,
  body: JsonRecord,
  sessionToken?: string,
): Promise<T> {
  if (!hasSupabasePublicConfig) {
    throw new ApiError(
      "ยังไม่ได้ตั้งค่า Supabase กรุณาเพิ่ม URL และ anon key ในไฟล์ .env.local",
    );
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: config.supabaseAnonKey,
  };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  const isLineAuth = functionName === config.lineAuthFunction;

  let response: Response;
  try {
    const backendBase = config.backendApiUrl.replace(/\/$/, "");
    const endpoint = config.backendApiUrl
      ? `${backendBase}${backendBase.endsWith("/api") ? "" : "/api"}/functions/${functionName}`
      : `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/${functionName}`;
    if (isLineAuth) console.info("[line-auth] request_started");
    response = await fetch(
      endpoint,
      { method: "POST", headers, body: JSON.stringify(body) },
    );
  } catch {
    if (isLineAuth) console.error("[line-auth] request_network_failed");
    throw new ApiError("เชื่อมต่อระบบจับรางวัลไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง");
  }
  if (isLineAuth) {
    console.info("[line-auth] response_received", {
      httpStatus: response.status,
    });
  }

  let payload: JsonRecord | null = null;
  try {
    payload = asRecord(await response.json());
  } catch {
    if (response.ok) {
      throw new ApiError("ระบบจับรางวัลส่งข้อมูลกลับมาในรูปแบบที่อ่านไม่ได้", {
        status: response.status,
      });
    }
  }

  const code = getPayloadCode(payload);
  if (isLineAuth && code && /^[A-Z0-9_]{1,64}$/.test(code)) {
    console.info("[line-auth] response_code", { code });
  }
  const result =
    parseDrawResult(payload?.result) ??
    parseDrawResult(payload?.draw_result) ??
    parseDrawResult(payload?.data);

  const duplicateWithResult =
    ["ALREADY_DRAWN", "DUPLICATE_DRAW", "DRAW_ALREADY_COMPLETED"].includes(
      code ?? "",
    ) && Boolean(result);
  if (!response.ok && !duplicateWithResult) {
    throw new ApiError(
      getPayloadMessage(payload) ?? "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง",
      { code, status: response.status, result },
    );
  }

  if (!payload) {
    throw new ApiError("ระบบจับรางวัลไม่ได้ส่งข้อมูลกลับมา", {
      status: response.status,
    });
  }

  return payload as T;
}

function parseMember(value: unknown): Member {
  const record = asRecord(value);
  const displayName = getString([record], [
    "display_name",
    "displayName",
    "name",
    "line_display_name",
  ]);
  if (!displayName) {
    throw new ApiError("ระบบ LINE ไม่ได้ส่งชื่อสมาชิกกลับมา");
  }
  return { displayName };
}

export async function authenticateWithLine(idToken: string): Promise<AuthenticatedMember> {
  const payload = await postFunction<unknown>(config.lineAuthFunction, {
    id_token: idToken,
  });
  return parseAuthResponse(payload);
}

export async function drawPrize(sessionToken: string): Promise<DrawResult> {
  const payload = await postFunction<unknown>(
    config.drawFunction,
    {},
    sessionToken,
  );
  return parseDrawResponse(payload);
}

export function getApiErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "เกิดข้อผิดพลาด กรุณาลองอีกครั้ง";
  }

  switch (error.code) {
    case "ID_TOKEN_MISSING_OR_INVALID":
    case "ID_TOKEN_INVALID":
    case "IDENTITY_VERIFICATION_FAILED":
    case "LINE_LOGIN_CANCELLED":
      return "ไม่สามารถยืนยันตัวตน LINE ได้ กรุณาเข้าสู่ระบบใหม่";
    case "MEMBER_SAVE_FAILED":
      return "บันทึกข้อมูลสมาชิกไม่สำเร็จ กรุณาติดต่อผู้จัดกิจกรรม";
    case "INTERNAL_SERVER_ERROR":
      return "ระบบขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง";
    case "MISSING_SESSION_TOKEN":
      return "กรุณาเข้าสู่ระบบ LINE ก่อนจับรางวัล";
    case "INVALID_SESSION_TOKEN":
    case "SESSION_EXPIRED":
    case "EXPIRED_SESSION":
    case "SESSION_INVALID":
    case "UNAUTHORIZED":
      return "เซสชัน LINE หมดอายุแล้ว กรุณาเข้าสู่ระบบอีกครั้ง";
    case "ALREADY_DRAWN":
    case "DUPLICATE_DRAW":
    case "DRAW_ALREADY_COMPLETED":
      return error.result
        ? "บัญชี LINE นี้จับรางวัลไปแล้ว แสดงรางวัลที่บันทึกไว้ด้านล่าง"
        : "บัญชี LINE นี้จับรางวัลไปแล้ว แต่ระบบไม่พบรายละเอียดรางวัล กรุณาติดต่อผู้จัดกิจกรรม";
    case "NO_REMAINING_PRIZES":
    case "NO_PRIZES_AVAILABLE":
    case "NO_PRIZE_AVAILABLE":
    case "NO_PRIZES":
      return "รางวัลถูกจับครบแล้ว กรุณาติดต่อผู้จัดกิจกรรม";
    case "SERVER_CONFIGURATION_ERROR":
      return "ระบบยังตั้งค่าไม่ครบ กรุณาติดต่อผู้จัดกิจกรรม";
    case "DRAW_FAILED":
      return "จับรางวัลไม่สำเร็จ กรุณาลองใหม่หรือติดต่อผู้จัดกิจกรรม";
    default:
      if (error.status === 401 || error.status === 403) {
        return "เซสชัน LINE หมดอายุแล้ว กรุณาเข้าสู่ระบบอีกครั้ง";
      }
      if (error.status !== null && error.status >= 500) {
        return "ระบบจับรางวัลขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้งในภายหลัง";
      }
      return "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้งหรือติดต่อผู้จัดกิจกรรม";
  }
}
