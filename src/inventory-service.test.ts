import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: {
    backendApiUrl: "",
    prizeNameColumn: "prize_name",
    prizeCategoryColumn: "prize_name",
    prizeStockColumn: "remaining_quantity",
  },
  from: vi.fn(),
  select: vi.fn(),
}));

vi.mock("./config", () => ({
  config: mocks.config,
  hasInventoryColumns: true,
}));

vi.mock("./supabase", () => ({
  supabase: { from: mocks.from },
}));

import { fetchPrizeStock } from "./inventory-service";

describe("fetchPrizeStock", () => {
  beforeEach(() => {
    mocks.config.backendApiUrl = "";
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockResolvedValue({ data: [], error: null });
    vi.unstubAllGlobals();
  });

  it("explains when RLS exposes no prize rows to the public client", async () => {
    await expect(fetchPrizeStock()).rejects.toThrow(
      "ไม่พบรายการรางวัลที่เปิดให้อ่านได้",
    );
  });

  it("uses the backend inventory endpoint when configured", async () => {
    mocks.config.backendApiUrl = "http://localhost:3001/";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            items: [
              { name: "จาน", category: "plate", stock: 5 },
              { name: "ชาม", category: "bowl", stock: 4 },
              { name: "ที่เปิดขวด", category: "opener", stock: 3 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    await expect(fetchPrizeStock()).resolves.toMatchObject([
      { category: "plate", remaining: 5 },
      { category: "bowl", remaining: 4 },
      { category: "opener", remaining: 3 },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:3001/api/inventory",
    );
  });
});
