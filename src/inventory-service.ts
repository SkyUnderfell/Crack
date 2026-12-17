import { supabase } from "./supabase";
import { config, hasInventoryColumns } from "./config";
import { normalizeInventoryRows } from "./inventory";
import type { PrizeStock } from "./types";

function validColumnName(value: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value);
}

async function fetchBackendInventory(): Promise<PrizeStock[]> {
  let response: Response;
  try {
      response = await fetch(
      `${config.backendApiUrl.replace(/\/$/, "")}${config.backendApiUrl.replace(/\/$/, "").endsWith("/api") ? "/inventory" : "/api/inventory"}`,
    );
  } catch {
    throw new Error("เชื่อมต่อบริการคลังรางวัลไม่ได้ กรุณาลองใหม่ภายหลัง");
  }
  if (!response.ok) {
    throw new Error("บริการคลังรางวัลยังไม่พร้อมใช้งาน");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("บริการคลังรางวัลส่งข้อมูลกลับมาไม่ถูกต้อง");
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("items" in payload)
  ) {
    throw new Error("บริการคลังรางวัลส่งข้อมูลกลับมาไม่ถูกต้อง");
  }
  return normalizeInventoryRows(payload.items);
}

export async function fetchPrizeStock(): Promise<PrizeStock[]> {
  if (config.backendApiUrl) {
    return fetchBackendInventory();
  }
  if (!supabase) {
    throw new Error(
      "ระบบยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล",
    );
  }
  if (!hasInventoryColumns) {
    throw new Error(
      "กรุณาตั้งชื่อคอลัมน์ชื่อรางวัล ประเภท และจำนวนคงเหลือจากตาราง prizes ในไฟล์ .env.local",
    );
  }
  const columns = [
    config.prizeNameColumn,
    config.prizeCategoryColumn,
    config.prizeStockColumn,
  ];
  if (!columns.every(validColumnName)) {
    throw new Error("ชื่อคอลัมน์คลังรางวัลไม่ถูกต้อง");
  }

  const selection = [
    `name:${config.prizeNameColumn}`,
    `category:${config.prizeCategoryColumn}`,
    `stock:${config.prizeStockColumn}`,
  ].join(",");
  const { data, error } = await supabase.from("prizes").select(selection);
  if (error) {
    throw new Error(
      "โหลดคลังรางวัลไม่สำเร็จ กรุณาตรวจสอบชื่อคอลัมน์และสิทธิ์การอ่านข้อมูล",
    );
  }
  if (data.length === 0) {
    throw new Error(
      "ไม่พบรายการรางวัลที่เปิดให้อ่านได้ โปรดตรวจสอบข้อมูลและสิทธิ์อ่านตาราง prizes (RLS)",
    );
  }

  return normalizeInventoryRows(data);
}
