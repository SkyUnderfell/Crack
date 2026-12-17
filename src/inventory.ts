import type { PrizeCategory, PrizeStock } from "./types";

const categoryDefinitions: Array<{
  category: PrizeCategory;
  label: string;
  matches: string[];
}> = [
  {
    category: "plate",
    label: "จาน",
    matches: ["plate", "จาน"],
  },
  {
    category: "bowl",
    label: "ชาม",
    matches: ["bowl", "ชาม"],
  },
  {
    category: "opener",
    label: "ที่เปิดขวด",
    matches: ["opener", "bottle", "ที่เปิดขวด"],
  },
];

const stockKeys = [
  "remaining_stock",
  "remaining_quantity",
  "available_stock",
  "available_quantity",
  "stock_remaining",
  "stock",
  "quantity",
  "remaining",
];

const nameKeys = [
  "name",
  "prize_name",
  "title",
  "type",
  "prize_type",
  "category",
];

function findNumber(row: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.max(0, Math.floor(value));
    }
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.floor(parsed));
      }
    }
  }
  return null;
}

function findCategory(row: Record<string, unknown>): PrizeCategory | null {
  const name = nameKeys
    .map((key) => row[key])
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();

  return (
    categoryDefinitions.find((definition) =>
      definition.matches.some((match) => name.includes(match)),
    )?.category ?? null
  );
}

export function normalizeInventoryRows(rows: unknown): PrizeStock[] {
  const quantities = new Map<PrizeCategory, number>();

  if (!Array.isArray(rows)) {
    throw new Error("ข้อมูลรางวัลที่ได้รับไม่ถูกต้อง");
  }

  for (const value of rows) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      continue;
    }

    const row = value as Record<string, unknown>;
    const category = findCategory(row);
    const stock = findNumber(row, stockKeys);

    if (category && stock !== null) {
      quantities.set(category, (quantities.get(category) ?? 0) + stock);
    }
  }

  return categoryDefinitions.map((definition) => ({
    category: definition.category,
    label: definition.label,
    remaining: quantities.get(definition.category) ?? null,
  }));
}
