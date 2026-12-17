import { timingSafeEqual } from "node:crypto";

export function safeTokenMatch(expected, supplied) {
  if (
    typeof expected !== "string" ||
    expected.length === 0 ||
    typeof supplied !== "string" ||
    supplied.length === 0
  ) {
    return false;
  }
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}
