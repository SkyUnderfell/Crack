import { describe, expect, it } from "vitest";
import {
  ApiError,
  getApiErrorMessage,
  parseAuthResponse,
  parseDrawResponse,
} from "./api";

describe("parseDrawResponse", () => {
  it("ต้องได้รับการยืนยันจากระบบและแสดงเวลาจับรางวัลจริง", () => {
    expect(
      parseDrawResponse({
        code: "DRAW_SUCCESS",
        result: {
          prize_name: "Ceramic plate",
          prize_type: "plate",
          drawn_at: "2026-12-15T10:00:00.000Z",
        },
      }),
    ).toEqual({
      prizeName: "Ceramic plate",
      prizeCategory: "plate",
      drawnAt: "2026-12-15T10:00:00.000Z",
    });
  });

  it("ไม่ถือว่าจับสำเร็จหากไม่มีรายละเอียดรางวัล", () => {
    expect(() => parseDrawResponse({ code: "DRAW_SUCCESS" })).toThrow(
      "ระบบยืนยันว่าจับรางวัลสำเร็จ แต่ไม่มีรายละเอียดรางวัลส่งกลับมา",
    );
  });

  it("แสดงรางวัลเดิมเมื่อบัญชีนี้จับไปแล้ว", () => {
    try {
      parseDrawResponse({
        code: "ALREADY_DRAWN",
        result: { prize_name: "Community bowl", drawn_at: "2026-12-15T10:00:00Z" },
      });
      throw new Error("Expected duplicate draw to be rejected.");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe("ALREADY_DRAWN");
      expect((error as ApiError).result?.prizeName).toBe("Community bowl");
    }
  });

  it("อ่าน error code จาก response ของ Edge Function", () => {
    try {
      parseDrawResponse({
        error: "SESSION_EXPIRED",
        message: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
      });
      throw new Error("Expected expired session to be rejected.");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe("SESSION_EXPIRED");
    }
  });
});

describe("parseAuthResponse", () => {
  it("ยอมรับเซสชันและตัวตนสมาชิกที่ระบบยืนยันแล้ว", () => {
    expect(
      parseAuthResponse({
        code: "AUTH_SUCCESS",
        session_token: "opaque-token",
        member: { display_name: "Mali" },
      }),
    ).toEqual({
      sessionToken: "opaque-token",
      member: { displayName: "Mali" },
      existingResult: null,
    });
  });

  it("ไม่ยอมรับ LINE user ID จากเบราว์เซอร์แทนเซสชัน", () => {
    expect(() =>
      parseAuthResponse({
        line_user_id: "U123",
        member: { display_name: "Mali" },
      }),
    ).toThrow("ระบบยืนยันตัวตน LINE ไม่ได้ส่งโทเคนกลับมา กรุณาตรวจสอบการตั้งค่า line-auth");
  });

  it("เรียกดูผลเดิมได้โดยไม่สร้างเซสชันใหม่", () => {
    expect(
      parseAuthResponse({
        code: "ALREADY_DRAWN",
        member: { display_name: "Mali" },
        existing_result: {
          prize_name: "Ceramic plate",
          drawn_at: "2026-12-15T10:00:00Z",
        },
      }),
    ).toEqual({
      sessionToken: null,
      member: { displayName: "Mali" },
      existingResult: {
        prizeName: "Ceramic plate",
        prizeCategory: null,
        drawnAt: "2026-12-15T10:00:00Z",
      },
    });
  });

  it("ไม่แสดงรายละเอียดข้อผิดพลาดดิบที่อาจมีโทเคน", () => {
    expect(getApiErrorMessage(new ApiError("Bearer sensitive-token"))).not.toContain(
      "sensitive-token",
    );
  });

  it("แนะนำให้เข้าสู่ระบบเมื่อคำขอจับรางวัลไม่มี session", () => {
    expect(
      getApiErrorMessage(
        new ApiError("MISSING_SESSION_TOKEN", {
          code: "MISSING_SESSION_TOKEN",
          status: 401,
        }),
      ),
    ).toBe("กรุณาเข้าสู่ระบบ LINE ก่อนจับรางวัล");
  });
});
