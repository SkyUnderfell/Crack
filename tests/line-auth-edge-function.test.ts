import { createHmac, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

const sourcePath = new URL(
  "../supabase/functions/line-auth/index.ts",
  import.meta.url,
);
const idToken = "test-line-id-token-do-not-log";
const sessionSecret = "test-session-secret";
const supabaseSecret = "sb_secret_test_only";
const lineUserId = "U-test-user";
const env: Record<string, string> = {
  LINE_LOGIN_CHANNEL_ID: "2013201250",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: supabaseSecret }),
  APP_SESSION_SECRET: sessionSecret,
};

function createHandler(fetchMock: typeof fetch, logs: unknown[][]) {
  let source = readFileSync(sourcePath, "utf8");
  source = source.replace(/^import "jsr:[^\n]+";\s*/m, "");
  source = source.replace(
    "Deno.serve(async (req: Request) => {",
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
    Deno: { env: { get: (name: string) => env[name] } },
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    fetch: fetchMock,
    btoa,
    atob,
    console: {
      info: (...args: unknown[]) => logs.push(args),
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

describe("line-auth Edge Function", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("verifies LIFF ID tokens and returns a signed app session", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const logs: unknown[][] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });

      if (url.endsWith("/oauth2/v2.1/verify")) {
        const form = new URLSearchParams(init?.body as string);
        expect(form.get("id_token")).toBe(idToken);
        expect(form.get("client_id")).toBe(env.LINE_LOGIN_CHANNEL_ID);
        expect(form.has("nonce")).toBe(false);
        return new Response(
          JSON.stringify({
            sub: lineUserId,
            iss: "https://access.line.me",
            aud: env.LINE_LOGIN_CHANNEL_ID,
            name: "Test Member",
          }),
          { status: 200 },
        );
      }

      expect(url).toContain("/rest/v1/members?on_conflict=line_user_id");
      expect(init?.headers).toMatchObject({ apikey: supabaseSecret });
      expect(init?.headers).not.toHaveProperty("Authorization");
      expect(JSON.parse(init?.body as string)).toEqual({
        line_user_id: lineUserId,
        display_name: "Test Member",
      });
      return new Response(JSON.stringify([{ id: "member-test-id" }]), {
        status: 201,
      });
    });
    const handler = createHandler(fetchMock, logs);

    const response = await handler(
      new Request("https://example.supabase.co/functions/v1/line-auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id_token: idToken }),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      code: "AUTH_SUCCESS",
      member: { display_name: "Test Member" },
      expires_in: 3600,
    });
    const tokenParts = payload.session_token.split(".");
    const signature = createHmac("sha256", sessionSecret)
      .update(`${tokenParts[0]}.${tokenParts[1]}`)
      .digest("base64url");
    expect(tokenParts).toHaveLength(3);
    expect(tokenParts[2]).toBe(signature);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain(idToken);
    expect(JSON.stringify(logs)).not.toContain(payload.session_token);
    expect(JSON.stringify(logs)).not.toContain(supabaseSecret);
  });

  it("rejects an invalid LINE ID token before saving a member", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ error: "invalid token" }), {
        status: 401,
      });
    });
    const handler = createHandler(fetchMock, []);

    const response = await handler(
      new Request("https://example.supabase.co/functions/v1/line-auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id_token: idToken }),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload.code).toBe("ID_TOKEN_INVALID");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/oauth2/v2.1/verify");
  });

  it("preserves the existing GET OAuth start flow", async () => {
    const handler = createHandler(vi.fn(), []);

    const response = await handler(
      new Request(
        "https://example.supabase.co/functions/v1/line-auth?action=start",
      ),
    );
    const location = response.headers.get("location") ?? "";

    expect(response.status).toBe(302);
    expect(location).toContain("access.line.me/oauth2/v2.1/authorize");
    expect(location).toContain("client_id=2013201250");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });
});
