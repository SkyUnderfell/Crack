import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Rewrite = {
  source: string;
  destination: string;
};

const config = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
) as { rewrites: Rewrite[] };

describe("Vercel routing", () => {
  it("proxies API routes to Render before applying the SPA fallback", () => {
    expect(config.rewrites[0]).toEqual({
      source: "/api/:path*",
      destination:
        "https://lucky-draw-backend-d5fl.onrender.com/api/:path*",
    });
    expect(config.rewrites[1]).toEqual({
      source: "/(.*)",
      destination: "/",
    });
  });
});
