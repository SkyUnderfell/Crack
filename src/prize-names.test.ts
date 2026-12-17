import { describe, expect, it } from "vitest";
import { localizePrizeName } from "./prize-names";

describe("localizePrizeName", () => {
  it.each([
    ["Plates", "จาน"],
    ["Bowls", "ชาม"],
    ["Bottle opener", "ที่เปิดขวด"],
  ])("แปลชื่อรางวัล %s เป็นภาษาไทย", (name, expected) => {
    expect(localizePrizeName(name)).toBe(expected);
  });

  it("คงชื่อรางวัลเฉพาะและชื่อที่เป็นภาษาไทยไว้", () => {
    expect(localizePrizeName("Hand-painted ceramic plate")).toBe(
      "Hand-painted ceramic plate",
    );
    expect(localizePrizeName("ชามลายดอกไม้")).toBe("ชามลายดอกไม้");
  });
});
