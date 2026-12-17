const categories = [
  { category: "plate", label: "จาน", matches: ["plate", "จาน"] },
  { category: "bowl", label: "ชาม", matches: ["bowl", "ชาม"] },
  {
    category: "opener",
    label: "ที่เปิดขวด",
    matches: ["opener", "bottle", "ที่เปิดขวด"],
  },
];

export function mapInventoryRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("No inventory rows are available");
  }

  const totals = new Map(categories.map(({ category }) => [category, 0]));
  let recognizedRows = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const name = String(row.prize_name || "").toLowerCase();
    const match = categories.find(({ matches }) =>
      matches.some((value) => name.includes(value)),
    );
    if (!match) continue;

    const rawRemaining = row.remaining_quantity;
    if (
      typeof rawRemaining !== "number" &&
      !(typeof rawRemaining === "string" && rawRemaining.trim() !== "")
    ) {
      throw new Error("Inventory row has an invalid remaining quantity");
    }
    const remaining = Number(rawRemaining);
    if (!Number.isSafeInteger(remaining) || remaining < 0) {
      throw new Error("Inventory row has an invalid remaining quantity");
    }

    recognizedRows += 1;
    totals.set(match.category, totals.get(match.category) + remaining);
  }

  if (recognizedRows === 0) {
    throw new Error("Inventory rows have no recognized prize categories");
  }

  return categories.map(({ category, label }) => ({
    name: label,
    category,
    stock: totals.get(category),
  }));
}
