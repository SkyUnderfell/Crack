import { config, hasLiffConfig } from "./config";

export async function getLineIdToken(): Promise<string> {
  if (!hasLiffConfig) {
    throw new Error("LINE sign-in is not configured. Add VITE_LIFF_ID to the environment.");
  }

  const { default: liff } = await import("@line/liff");
  console.info("[line-auth] liff_init_started");
  try {
    await liff.init({ liffId: config.liffId });
  } catch {
    console.error("[line-auth] liff_init_failed");
    throw new Error("LINE LIFF initialization failed.");
  }
  console.info("[line-auth] liff_init_succeeded");

  if (!liff.isInClient() && !liff.isLoggedIn()) {
    console.info("[line-auth] login_redirect_started");
    liff.login({ redirectUri: window.location.href });
    throw new Error("Redirecting to LINE Login.");
  }

  if (!liff.isLoggedIn()) {
    console.warn("[line-auth] login_required");
    throw new Error("Open this page from LINE or sign in with LINE to continue.");
  }

  let idToken: string | null;
  try {
    idToken = liff.getIDToken();
  } catch {
    console.error("[line-auth] id_token_read_failed");
    throw new Error("LINE ID token could not be read.");
  }
  if (!idToken) {
    console.warn("[line-auth] id_token_missing");
    throw new Error("LINE did not provide an ID token. Please sign in again.");
  }

  console.info("[line-auth] id_token_received");
  return idToken;
}
