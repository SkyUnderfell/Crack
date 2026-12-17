
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// ==========================================
// 1. CONFIGURATION
// ==========================================

const LINE_AUTHORIZE_URL =
  "https://access.line.me/oauth2/v2.1/authorize";

const LINE_TOKEN_URL =
  "https://api.line.me/oauth2/v2.1/token";

const LINE_VERIFY_URL =
  "https://api.line.me/oauth2/v2.1/verify";

const COOKIE_NAME = "line_oauth_state";
const COOKIE_PATH = "/functions/v1/line-auth";
const STATE_MAX_AGE = 10 * 60 * 1000;

// ==========================================
// 2. ENVIRONMENT VARIABLES
// ==========================================

function getRequiredEnv(name: string): string {
  const value = Deno.env.get(name);

  if (!value || !value.trim()) {
    throw new Error(`Missing environment variable: ${name}`);
  }

  return value.trim();
}

// ==========================================
// 3. RESPONSE HELPERS
// ==========================================

function json(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function clearStateCookie(): string {
  return [
    `${COOKIE_NAME}=`,
    "Max-Age=0",
    `Path=${COOKIE_PATH}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}

function errorResponse(
  error: string,
  status: number,
): Response {
  return json(
    { success: false, code: error, error },
    status,
    { "Set-Cookie": clearStateCookie() },
  );
}

// ==========================================
// 4. BASE64URL
// ==========================================

function base64url(data: Uint8Array): string {
  let binary = "";

  for (const byte of data) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded =
    base64 + "=".repeat((4 - base64.length % 4) % 4);

  return Uint8Array.from(
    atob(padded),
    (character) => character.charCodeAt(0),
  );
}

// ==========================================
// 5. HMAC SIGNATURE
// ==========================================

async function sign(
  value: string,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );

  return base64url(new Uint8Array(signature));
}

async function verifySignature(
  value: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  const expected = await sign(value, secret);

  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(signature);

  if (a.length !== b.length) {
    return false;
  }

  let difference = 0;

  for (let i = 0; i < a.length; i++) {
    difference |= a[i] ^ b[i];
  }

  return difference === 0;
}

// ==========================================
// 6. APPLICATION SESSION TOKEN
// ==========================================

async function createSessionToken(
  payload: Record<string, unknown>,
  secret: string,
): Promise<string> {
  const header = base64url(
    new TextEncoder().encode(
      JSON.stringify({
        alg: "HS256",
        typ: "JWT",
      }),
    ),
  );

  const body = base64url(
    new TextEncoder().encode(
      JSON.stringify(payload),
    ),
  );

  const content = `${header}.${body}`;
  const signature = await sign(content, secret);

  return `${content}.${signature}`;
}

// ==========================================
// 7. COOKIE READER
// ==========================================

function getCookie(
  req: Request,
  name: string,
): string | null {
  const cookieHeader = req.headers.get("cookie") || "";

  for (const item of cookieHeader.split(";")) {
    const separator = item.indexOf("=");

    if (separator < 0) continue;

    const key = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();

    if (key === name) {
      return value;
    }
  }

  return null;
}

// ==========================================
// 8. START LINE LOGIN
// ==========================================

async function startLogin(
  supabaseUrl: string,
  channelId: string,
  sessionSecret: string,
): Promise<Response> {
  const callbackUrl =
    `${supabaseUrl}${COOKIE_PATH}`;

  const nonce = base64url(
    crypto.getRandomValues(new Uint8Array(32)),
  );

  const statePayload = {
    nonce,
    created_at: Date.now(),
  };

  const stateData = base64url(
    new TextEncoder().encode(
      JSON.stringify(statePayload),
    ),
  );

  const signature = await sign(
    stateData,
    sessionSecret,
  );

  const state = `${stateData}.${signature}`;

  const authorizeUrl = new URL(LINE_AUTHORIZE_URL);

  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", channelId);
  authorizeUrl.searchParams.set("redirect_uri", callbackUrl);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("scope", "profile openid");
  authorizeUrl.searchParams.set("nonce", nonce);

  const cookie = [
    `${COOKIE_NAME}=${state}`,
    "Max-Age=600",
    `Path=${COOKIE_PATH}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");

  return new Response(null, {
    status: 302,
    headers: {
      "Location": authorizeUrl.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": cookie,
    },
  });
}

// ==========================================
// 9. VERIFY OAUTH STATE
// ==========================================

async function verifyOAuthState(
  req: Request,
  state: string,
  sessionSecret: string,
): Promise<{ nonce: string } | null> {
  const cookieState = getCookie(req, COOKIE_NAME);

  if (!cookieState || state !== cookieState) {
    return null;
  }

  const parts = state.split(".");

  if (parts.length !== 2) {
    return null;
  }

  const [stateData, signature] = parts;

  const valid = await verifySignature(
    stateData,
    signature,
    sessionSecret,
  );

  if (!valid) {
    return null;
  }

  const payload = JSON.parse(
    new TextDecoder().decode(
      fromBase64url(stateData),
    ),
  );

  if (
    typeof payload.created_at !== "number" ||
    typeof payload.nonce !== "string"
  ) {
    return null;
  }

  const age = Date.now() - payload.created_at;

  if (age > STATE_MAX_AGE || age < -60_000) {
    return null;
  }

  return {
    nonce: payload.nonce,
  };
}

// ==========================================
// 10. EXCHANGE CODE WITH LINE
// ==========================================


async function exchangeLineCode(
  code: string,
  callbackUrl: string,
  channelId: string,
  channelSecret: string,
): Promise<Record<string, unknown> | null> {
  const response = await fetch(LINE_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl,
      client_id: channelId,
      client_secret: channelSecret,
    }),
  });

  const responseBody = await response.text();

  if (!response.ok) {
    console.error(
      "[line-auth] token_exchange_failed",
      { status: response.status },
    );

    return null;
  }

  try {
    return JSON.parse(responseBody);
  } catch {
    console.error("LINE returned invalid JSON");
    return null;
  }
}


// ==========================================
// 11. VERIFY LINE ID TOKEN
// ==========================================

async function verifyLineIdToken(
  idToken: string,
  channelId: string,
  nonce?: string,
): Promise<Record<string, unknown> | null> {
  const body = new URLSearchParams({
    id_token: idToken,
    client_id: channelId,
  });
  if (nonce) body.set("nonce", nonce);

  const response = await fetch(LINE_VERIFY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  if (!response.ok) {
    console.error(
      "[line-auth] id_token_verification_failed",
      { status: response.status },
    );

    return null;
  }

  return await response.json();
}

// ==========================================
// 12. SAVE MEMBER TO SUPABASE
// ==========================================

async function saveMember(
  supabaseUrl: string,
  supabaseKey: string,
  lineUserId: string,
  displayName: string,
): Promise<Record<string, unknown> | null> {
  const response = await fetch(
    `${supabaseUrl}/rest/v1/members?on_conflict=line_user_id`,
    {
      method: "POST",
      headers: {
        "apikey": supabaseKey,
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify({
        line_user_id: lineUserId,
        display_name: displayName,
      }),
    },
  );

  if (!response.ok) {
    console.error(
      "[line-auth] member_save_failed",
      { status: response.status },
    );

    return null;
  }

  const members = await response.json();

  if (!Array.isArray(members) || !members[0]?.id) {
    return null;
  }

  return members[0];
}

function getSupabaseServerKey(): string {
  const secretKeys = JSON.parse(
    getRequiredEnv("SUPABASE_SECRET_KEYS"),
  );
  const supabaseKey = secretKeys.default;

  if (typeof supabaseKey !== "string" || !supabaseKey) {
    throw new Error("Default Supabase secret key not found");
  }

  return supabaseKey;
}

function isValidLineProfile(
  profile: Record<string, unknown>,
  channelId: string,
  nonce?: string,
): boolean {
  return (
    typeof profile.sub === "string" &&
    profile.sub.length > 0 &&
    profile.iss === "https://access.line.me" &&
    profile.aud === channelId &&
    (nonce === undefined || profile.nonce === nonce)
  );
}

async function createMemberSession(
  profile: Record<string, unknown>,
  supabaseUrl: string,
  supabaseKey: string,
  sessionSecret: string,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const lineUserId =
    typeof profile.sub === "string" ? profile.sub : "";
  if (!lineUserId) {
    return errorResponse("IDENTITY_VERIFICATION_FAILED", 401);
  }

  const displayName =
    typeof profile.name === "string" && profile.name
      ? profile.name
      : "LINE Member";

  const member = await saveMember(
    supabaseUrl,
    supabaseKey,
    lineUserId,
    displayName,
  );

  if (!member) {
    return errorResponse("MEMBER_SAVE_FAILED", 500);
  }

  const now = Math.floor(Date.now() / 1000);
  const sessionToken = await createSessionToken(
    {
      sub: member.id,
      line_user_id: lineUserId,
      display_name: displayName,
      iat: now,
      exp: now + 60 * 60,
      iss: "lucky-draw-bot",
    },
    sessionSecret,
  );

  console.info("[line-auth] session_created");
  return json(
    {
      success: true,
      code: "AUTH_SUCCESS",
      message: "LINE_LOGIN_SUCCESS",
      member: {
        id: member.id,
        display_name: displayName,
      },
      session_token: sessionToken,
      expires_in: 3600,
    },
    200,
    extraHeaders,
  );
}

async function handleLiffIdToken(req: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return errorResponse("INVALID_JSON", 400);
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const idToken = (payload as Record<string, unknown>).id_token;
  if (
    typeof idToken !== "string" ||
    idToken.length === 0 ||
    idToken.length > 16_384
  ) {
    return errorResponse("ID_TOKEN_MISSING_OR_INVALID", 400);
  }

  const channelId = getRequiredEnv("LINE_LOGIN_CHANNEL_ID");
  const sessionSecret = getRequiredEnv("APP_SESSION_SECRET");
  const supabaseUrl = getRequiredEnv("SUPABASE_URL").replace(/\/+$/, "");
  const supabaseKey = getSupabaseServerKey();

  console.info("[line-auth] id_token_verification_started");
  const profile = await verifyLineIdToken(idToken, channelId);
  if (!profile || !isValidLineProfile(profile, channelId)) {
    return errorResponse("ID_TOKEN_INVALID", 401);
  }

  console.info("[line-auth] identity_verified");
  return createMemberSession(
    profile,
    supabaseUrl,
    supabaseKey,
    sessionSecret,
  );
}

// ==========================================
// 13. LINE LOGIN CALLBACK
// ==========================================

async function handleCallback(
  req: Request,
  url: URL,
): Promise<Response> {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const lineError = url.searchParams.get("error");

  if (lineError) {
    return errorResponse("LINE_LOGIN_CANCELLED", 400);
  }

  if (!code || !state) {
    return errorResponse("MISSING_CODE_OR_STATE", 400);
  }

  // Load callback-only secrets here.
  const channelSecret = getRequiredEnv(
    "LINE_LOGIN_CHANNEL_SECRET",
  );
  const supabaseKey = getSupabaseServerKey();
  const channelId = getRequiredEnv(
    "LINE_LOGIN_CHANNEL_ID",
  );

  const sessionSecret = getRequiredEnv(
    "APP_SESSION_SECRET",
  );

  const supabaseUrl = getRequiredEnv(
    "SUPABASE_URL",
  ).replace(/\/+$/, "");

  const callbackUrl =
    `${supabaseUrl}${COOKIE_PATH}`;

  // Verify state and nonce.
  const statePayload = await verifyOAuthState(
    req,
    state,
    sessionSecret,
  );

  if (!statePayload) {
    return errorResponse("INVALID_OR_EXPIRED_STATE", 400);
  }

  // Exchange authorization code.
  const tokens = await exchangeLineCode(
    code,
    callbackUrl,
    channelId,
    channelSecret,
  );

  if (!tokens) {
    return errorResponse("TOKEN_EXCHANGE_FAILED", 401);
  }

  if (
    typeof tokens.id_token !== "string" ||
    !tokens.id_token
  ) {
    return errorResponse("ID_TOKEN_MISSING", 401);
  }

  // Verify LINE identity.
  const profile = await verifyLineIdToken(
    tokens.id_token,
    channelId,
    statePayload.nonce,
  );

  if (!profile) {
    return errorResponse("ID_TOKEN_INVALID", 401);
  }

  if (!isValidLineProfile(profile, channelId, statePayload.nonce)) {
    return errorResponse(
      "IDENTITY_VERIFICATION_FAILED",
      401,
    );
  }

  return createMemberSession(
    profile,
    supabaseUrl,
    supabaseKey,
    sessionSecret,
    { "Set-Cookie": clearStateCookie() },
  );
}

// ==========================================
// 14. MAIN EDGE FUNCTION
// ==========================================

Deno.serve(async (req: Request) => {
  if (req.method === "POST") {
    try {
      return await handleLiffIdToken(req);
    } catch (error) {
      console.error("[line-auth] liff_auth_failed", {
        errorType: error instanceof Error ? error.name : "unknown",
      });
      return errorResponse("INTERNAL_SERVER_ERROR", 500);
    }
  }

  if (req.method !== "GET") {
    return json(
      {
        success: false,
        error: "METHOD_NOT_ALLOWED",
      },
      405,
    );
  }

  try {
    const url = new URL(req.url);

    const supabaseUrl = getRequiredEnv(
      "SUPABASE_URL",
    ).replace(/\/+$/, "");

    const channelId = getRequiredEnv(
      "LINE_LOGIN_CHANNEL_ID",
    );

    const sessionSecret = getRequiredEnv(
      "APP_SESSION_SECRET",
    );

    // Start LINE Login.
    if (url.searchParams.get("action") === "start") {
      return await startLogin(
        supabaseUrl,
        channelId,
        sessionSecret,
      );
    }

    // LINE redirects here after login.
    return await handleCallback(req, url);

  } catch (error) {
    console.error("[line-auth] oauth_flow_failed", {
      errorType: error instanceof Error ? error.name : "unknown",
    });

    return json(
      {
        success: false,
        error: "INTERNAL_SERVER_ERROR",
      },
      500,
    );
  }
});
