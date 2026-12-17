import { describe, expect, it } from "vitest";
import { normalizeInventoryRows } from "./inventory";

describe("normalizeInventoryRows", () => {
  it("จัดหมวดหมู่และรวมจำนวนรางวัลทั้งสามประเภท", () => {
    const stock = normalizeInventoryRows([
      { name: "Plate", category: "plate", stock: 18 },
      { name: "จาน", category: "จาน", stock: "2" },
      { name: "Bowl", category: "bowl", stock: 7 },
      { name: "Bottle opener", category: "opener", stock: 11 },
    ]);

    expect(stock.map(({ category, remaining }) => [category, remaining])).toEqual([
      ["plate", 20],
      ["bowl", 7],
      ["opener", 11],
    ]);
  });

  it("ไม่สร้างจำนวนคงเหลือขึ้นเองเมื่อข้อมูลไม่ครบหรือไม่รู้จักประเภท", () => {
    const stock = normalizeInventoryRows([
      { name: "Mystery item", category: "other", stock: 50 },
      { name: "Plate", category: "plate", stock: "not-a-number" },
    ]);

    expect(stock.map(({ remaining }) => remaining)).toEqual([null, null, null]);
  });

  it("แจ้งข้อผิดพลาดเมื่อข้อมูลที่ได้รับไม่ใช่รายการ", () => {
    expect(() => normalizeInventoryRows({ stock: 100 })).toThrow(
      "ข้อมูลรางวัลที่ได้รับไม่ถูกต้อง",
    );
  });
});
