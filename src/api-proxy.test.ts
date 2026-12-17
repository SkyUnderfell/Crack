import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("same-origin Supabase function proxy", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public-client-key");
    vi.stubEnv("VITE_BACKEND_API_URL", "/api");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses the backend proxy for LINE authentication", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "AUTH_SUCCESS",
          session_token: "opaque-session",
          member: { display_name: "Mali" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { authenticateWithLine } = await import("./api");

    await expect(authenticateWithLine("line-id-token")).resolves.toMatchObject({
      sessionToken: "opaque-session",
      member: { displayName: "Mali" },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/functions/line-auth",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id_token: "line-id-token" }),
        headers: expect.objectContaining({
          apikey: "public-client-key",
        }),
      }),
    );
    expect(fetchMock.mock.calls[0][1]?.headers).not.toHaveProperty(
      "Authorization",
    );
  });

  it("uses an absolute backend URL when frontend and backend are deployed separately", async () => {
    vi.stubEnv(
      "VITE_BACKEND_API_URL",
      "https://api.example.test/api",
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "AUTH_SUCCESS",
          session_token: "opaque-session",
          member: { display_name: "Mali" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { authenticateWithLine } = await import("./api");

    await authenticateWithLine("line-id-token");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/api/functions/line-auth",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id_token: "line-id-token" }),
      }),
    );
  });

  it("forwards the draw session through the backend proxy", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "DRAW_SUCCESS",
          result: { prize_name: "Plate", prize_type: "plate" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { drawPrize } = await import("./api");

    await expect(drawPrize("opaque-session")).resolves.toMatchObject({
      prizeName: "Plate",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/functions/draw-prize",
      expect.objectContaining({
        headers: expect.objectContaining({
          apikey: "public-client-key",
          Authorization: "Bearer opaque-session",
        }),
      }),
    );
  });
});
