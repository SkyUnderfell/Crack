import { createHmac, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

const sourcePath = new URL(
  "../supabase/functions/draw-prize/index.ts",
  import.meta.url,
);
const sessionSecret = "test-session-secret";
const lineUserId = "U-test-user";
const sessionToken = createSessionToken({
  sub: "member-test-id",
  line_user_id: lineUserId,
  display_name: "Test Member",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iss: "lucky-draw-bot",
});
const env: Record<string, string> = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_test_only" }),
  APP_SESSION_SECRET: sessionSecret,
};

type SupabaseClientOptions = {
  global?: {
    fetch?: typeof fetch;
  };
};

function createSessionToken(
  payload: Record<string, unknown>,
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const content = `${header}.${body}`;
  const signature = createHmac("sha256", sessionSecret)
    .update(content)
    .digest("base64url");
  return `${content}.${signature}`;
}

function createHandler(
  createClientMock: (
    url: string,
    key: string,
    options: SupabaseClientOptions,
  ) => unknown,
  logs: unknown[][],
  fetchMock: typeof fetch = fetch,
) {
  let source = readFileSync(sourcePath, "utf8");
  source = source.replace(/^import \{ createClient \} from "npm:[^\n]+";\s*/m, "");
  source = `const createClient = globalThis.__createClient;\n${source}`;
  source = source.replace(
    "Deno.serve(async (req) => {",
    "globalThis.__handler = async (req) => {",
  );
  source = source.replace(/\}\);\s*$/, "};");

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });
  const errors = (compiled.diagnostics ?? []).filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  expect(errors).toEqual([]);

  const context = {
    exports: {},
    module: { exports: {} },
    __createClient: createClientMock,
    Deno: { env: { get: (name: string) => env[name] } },
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    URL,
    Request,
    Response,
    Headers,
    fetch: fetchMock,
    atob,
    btoa,
    console: {
      warn: (...args: unknown[]) => logs.push(args),
      error: (...args: unknown[]) => logs.push(args),
    },
  };
  vm.runInNewContext(compiled.outputText, context, {
    filename: sourcePath.pathname,
  });
  return (context as typeof context & {
    __handler: (request: Request) => Promise<Response>;
  }).__handler;
}

function drawRequest(token?: string): Request {
  return new Request("https://example.supabase.co/functions/v1/draw-prize", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: "{}",
  });
}

describe("draw-prize Edge Function", () => {
  it("responds to preflight and rejects unsupported methods", async () => {
    const createClient = vi.fn(() => ({ rpc: vi.fn() }));
    const handler = createHandler(createClient, []);
    const optionsResponse = await handler(
      new Request("https://example.supabase.co/functions/v1/draw-prize", {
        method: "OPTIONS",
      }),
    );
    const getResponse = await handler(
      new Request("https://example.supabase.co/functions/v1/draw-prize"),
    );

    expect(optionsResponse.status).toBe(200);
    expect(optionsResponse.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(optionsResponse.headers.get("Access-Control-Allow-Methods")).toBe(
      "POST, OPTIONS",
    );
    expect(getResponse.status).toBe(405);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("sends a new Supabase Secret Key only in the apikey header", async () => {
    let capturedHeaders: Headers | null = null;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      capturedHeaders = new Headers(init?.headers);
      return new Response("[]", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const createClient = vi.fn(
      (
        _url: string,
        key: string,
        options: SupabaseClientOptions,
      ) => ({
        rpc: async () => {
          const rpcFetch = options.global?.fetch;
          if (!rpcFetch) throw new Error("Supabase fetch was not configured");
          await rpcFetch("https://example.supabase.co/rest/v1/rpc/draw_prize", {
            method: "POST",
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
            },
          });
          return {
            data: { prize_name: "Ceramic plate", prize_type: "plate" },
            error: null,
          };
        },
      }),
    );
    const handler = createHandler(createClient, [], fetchMock);

    const response = await handler(drawRequest(sessionToken));

    expect(response.status).toBe(200);
    expect(capturedHeaders?.get("apikey")).toBe("sb_secret_test_only");
    expect(capturedHeaders?.get("authorization")).toBeNull();
  });

  it("accepts the line-auth session and returns only public prize fields", async () => {
    const prize = {
      prize_name: "Ceramic plate",
      prize_type: "plate",
      drawn_at: "2026-12-15T10:00:00.000Z",
      member_id: "private-member-id",
      line_user_id: "private-line-user-id",
      display_name: "Private member name",
    };
    const rpc = vi.fn(async () => ({ data: prize, error: null }));
    const createClient = vi.fn(() => ({ rpc }));
    const logs: unknown[][] = [];
    const handler = createHandler(createClient, logs);

    const response = await handler(drawRequest(sessionToken));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      success: true,
      code: "DRAW_SUCCESS",
      result: {
        prize_name: "Ceramic plate",
        prize_type: "plate",
        drawn_at: "2026-12-15T10:00:00.000Z",
      },
    });
    expect(payload).not.toHaveProperty("member");
    expect(JSON.stringify(payload)).not.toContain("private-member-id");
    expect(JSON.stringify(payload)).not.toContain("private-line-user-id");
    expect(JSON.stringify(payload)).not.toContain("Private member name");
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("draw_prize", {
      p_line_user_id: lineUserId,
    });
    expect(JSON.stringify(logs)).not.toContain(sessionToken);
  });

  it("filters member fields from a previously drawn result", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        success: false,
        code: "ALREADY_DRAWN",
        result: {
          prize_name: "Ceramic plate",
          prize_type: "plate",
          line_user_id: "private-line-user-id",
          member_id: "private-member-id",
        },
      },
      error: null,
    }));
    const createClient = vi.fn(() => ({ rpc }));
    const handler = createHandler(createClient, []);

    const response = await handler(drawRequest(sessionToken));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.result).toEqual({
      prize_name: "Ceramic plate",
      prize_type: "plate",
    });
    expect(JSON.stringify(payload)).not.toContain("private-line-user-id");
    expect(JSON.stringify(payload)).not.toContain("private-member-id");
  });

  it("rejects a missing session before connecting to Supabase", async () => {
    const rpc = vi.fn();
    const createClient = vi.fn(() => ({ rpc }));
    const handler = createHandler(createClient, []);

    const response = await handler(drawRequest());
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toMatchObject({
      code: "MISSING_SESSION_TOKEN",
      error: "MISSING_SESSION_TOKEN",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("distinguishes malformed and expired sessions without calling the draw RPC", async () => {
    const rpc = vi.fn();
    const createClient = vi.fn(() => ({ rpc }));
    const handler = createHandler(createClient, []);

    const invalidResponse = await handler(drawRequest("not-a-session-token"));
    const invalidPayload = await invalidResponse.json();
    const expiredToken = createSessionToken({
      sub: "member-test-id",
      line_user_id: lineUserId,
      exp: Math.floor(Date.now() / 1000) - 1,
      iss: "lucky-draw-bot",
    });
    const expiredResponse = await handler(drawRequest(expiredToken));
    const expiredPayload = await expiredResponse.json();

    expect(invalidResponse.status).toBe(401);
    expect(invalidPayload.code).toBe("INVALID_SESSION_TOKEN");
    expect(expiredResponse.status).toBe(401);
    expect(expiredPayload.code).toBe("SESSION_EXPIRED");
    expect(createClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid HMACs, issuer, and missing member claims before the RPC", async () => {
    const rpc = vi.fn();
    const createClient = vi.fn(() => ({ rpc }));
    const handler = createHandler(createClient, []);
    const [header, payload, signature] = sessionToken.split(".");
    const changedSignature =
      `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
    const invalidTokens = [
      `${header}.${payload}.${changedSignature}`,
      createSessionToken({
        sub: "member-test-id",
        line_user_id: lineUserId,
        exp: Math.floor(Date.now() / 1000) + 3600,
        iss: "unexpected-issuer",
      }),
      createSessionToken({
        line_user_id: lineUserId,
        exp: Math.floor(Date.now() / 1000) + 3600,
        iss: "lucky-draw-bot",
      }),
    ];

    for (const token of invalidTokens) {
      const response = await handler(drawRequest(token));
      expect(response.status).toBe(401);
      expect((await response.json()).code).toBe("INVALID_SESSION_TOKEN");
    }

    expect(createClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["ALREADY_DRAWN", "ALREADY_DRAWN", 409],
    ["NO_REMAINING_PRIZES", "NO_REMAINING_PRIZES", 409],
  ])("returns a safe %s error from the existing RPC", async (rpcError, code, status) => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: {
        code: "P0001",
        message: `${rpcError}: sensitive database detail`,
      },
    }));
    const createClient = vi.fn(() => ({ rpc }));
    const logs: unknown[][] = [];
    const handler = createHandler(createClient, logs);

    const response = await handler(drawRequest(sessionToken));
    const responseText = await response.text();

    expect(response.status).toBe(status);
    expect(responseText).toContain(`"code":"${code}"`);
    expect(responseText).not.toContain("sensitive database detail");
    expect(JSON.stringify(logs)).not.toContain(sessionToken);
    expect(JSON.stringify(logs)).not.toContain("sensitive database detail");
  });
});
