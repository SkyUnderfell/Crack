const thaiPrizeNames: Record<string, string> = {
  plate: "จาน",
  plates: "จาน",
  bowl: "ชาม",
  bowls: "ชาม",
  "bottle opener": "ที่เปิดขวด",
  "bottle openers": "ที่เปิดขวด",
};

export function localizePrizeName(name: string): string {
  return thaiPrizeNames[name.trim().toLowerCase()] ?? name;
}
