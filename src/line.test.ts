import { beforeEach, describe, expect, it, vi } from "vitest";

const { liff } = vi.hoisted(() => ({
  liff: {
    init: vi.fn(),
    isInClient: vi.fn(),
    isLoggedIn: vi.fn(),
    getIDToken: vi.fn(),
    login: vi.fn(),
  },
}));

vi.mock("@line/liff", () => ({ default: liff }));

describe("LINE LIFF authentication", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_LIFF_ID", "2013201250-test");
    vi.stubGlobal("window", { location: { href: "https://example.test/" } });
    vi.clearAllMocks();
    liff.init.mockResolvedValue(undefined);
    liff.isInClient.mockReturnValue(false);
    liff.isLoggedIn.mockReturnValue(true);
    liff.getIDToken.mockReturnValue("private-line-id-token");
  });

  it("initializes LIFF and returns the ID token without logging its value", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { getLineIdToken } = await import("./line");

    await expect(getLineIdToken()).resolves.toBe("private-line-id-token");

    expect(liff.init).toHaveBeenCalledWith({ liffId: "2013201250-test" });
    expect(liff.getIDToken).toHaveBeenCalledOnce();
    expect(info.mock.calls.flat().join(" ")).not.toContain("private-line-id-token");
    info.mockRestore();
  });

  it("starts LINE Login when the browser is not logged in", async () => {
    liff.isLoggedIn.mockReturnValue(false);
    const { getLineIdToken } = await import("./line");

    await expect(getLineIdToken()).rejects.toThrow("Redirecting to LINE Login.");
    expect(liff.login).toHaveBeenCalledWith({
      redirectUri: "https://example.test/",
    });
    expect(liff.getIDToken).not.toHaveBeenCalled();
  });

  it("fails safely when LIFF does not provide an ID token", async () => {
    liff.getIDToken.mockReturnValue(null);
    const { getLineIdToken } = await import("./line");

    await expect(getLineIdToken()).rejects.toThrow(
      "LINE did not provide an ID token. Please sign in again.",
    );
  });
});
