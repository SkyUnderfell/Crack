# Lucky Draw Node.js backend

This backend is isolated in `backend/` and does not replace the React + Vite application. It verifies LINE webhooks, records the latest group that the bot joins in a private local state file, sends protected prize announcements, and can read the existing prize inventory from Supabase. Its optional function proxy only forwards allowlisted calls to the existing `line-auth` and `draw-prize` Edge Functions; it does not change the database schema or drawing algorithm.

## Requirements and local setup

- Node.js 22 or newer and npm.
- A LINE Messaging API channel with a channel access token and channel secret.
- A newly issued Supabase server-side secret key for the optional inventory endpoint.

From PowerShell:

```powershell
Set-Location .\backend
npm.cmd install
Copy-Item .env.example .env
```

Edit `backend/.env` with your own values:

- `LINE_CHANNEL_ACCESS_TOKEN` and `LINE_CHANNEL_SECRET`: LINE Developers **Messaging API** channel credentials.
- `ANNOUNCEMENT_API_TOKEN`: a random private token of at least 32 characters. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
- `SUPABASE_URL` and `SUPABASE_SERVER_KEY`: the existing project URL and a current server-only Supabase secret key. This key is used only for a `SELECT` of `prize_name` and `remaining_quantity` from `public.prizes`; it is never returned to the browser. Do not reuse a secret key that has been shared in chat; rotate it first.
- `GROUP_ID_FILE`: defaults to `backend/data/line-group.json`. This file is ignored by Git and written atomically. Keep the backend data directory private and on persistent storage when hosting; ephemeral filesystems lose the saved group after restart.
- `HOST`: defaults to `0.0.0.0` so container platforms such as Render can detect the service. The included `.env.example` explicitly sets `127.0.0.1` for local-only development; set Render's `HOST` to `0.0.0.0`.
- `FRONTEND_ORIGINS`: comma-separated allowed browser origins. Local Vite defaults are shown in `.env.example`.
- `PORT`: defaults to `3001` locally. Render provides `PORT` at runtime, and the backend uses that value automatically.

Run the backend:

```powershell
npm.cmd run dev
```

The backend validates required LINE credentials and the announcement token at startup. Supabase settings are optional for webhook and announcement features; without them, `GET /api/inventory` returns `503`.

## Endpoints

- `GET /health` — basic liveness status; it does not expose configuration.
- `POST /webhook` — LINE webhook. The exact raw request body is signature-verified with the LINE SDK before processing. A `join` event whose source is a group stores its `groupId`; neither the ID nor webhook payload is logged or returned.
- `POST /api/functions/line-auth` and `POST /api/functions/draw-prize` — same-origin proxy routes for only these existing Supabase Edge Functions. Both forward the browser's public `apikey`; only `draw-prize` requires and forwards the user's session bearer token. A publishable key is not a JWT and is not sent as a bearer token. The proxy never logs credentials or uses the Supabase server key. The allowlist prevents this route from becoming a general-purpose proxy. The draw route still calls the existing production function when invoked; don't test a draw against production.
- `POST /api/announcements` — sends a text message to the saved group. Require `Authorization: Bearer <ANNOUNCEMENT_API_TOKEN>` and JSON `{ "text": "..." }`. Text must be 1–5000 characters. The endpoint returns `409` until the bot has joined a group.
- `GET /api/inventory` — reads only `prize_name,remaining_quantity` from the existing `prizes` table using the backend-only Supabase key and returns categorized stock. It performs no database writes.

The announcement endpoint is intentionally not called from the browser: the announcement token must remain server-side. Do not add any LINE or Supabase secret to a `VITE_*` variable. The function proxy uses only the public client key and the user's existing bearer token; it does not expose or forward `SUPABASE_SERVER_KEY`.

## Configure the LINE webhook

1. Start the backend and Vite frontend; keep both terminals open. The Vite dev server proxies `/api` and `/webhook` to the backend.
2. Install ngrok for Windows if needed, then open a new PowerShell window so the updated `PATH` is loaded. Sign in to ngrok and configure its auth token locally with `ngrok config add-authtoken "YOUR_NGROK_AUTH_TOKEN"` (replace the placeholder locally); never paste that token into chat or a screenshot.
3. In the new terminal, run `ngrok http 5173` so the same HTTPS domain serves the LIFF frontend and proxies backend routes. Keep this tunnel terminal open too.
4. Copy the `https://` forwarding URL ngrok prints. In LINE Developers, open the correct Messaging API channel and set its Webhook URL to `https://<your-tunnel-host>/webhook`.
5. Enable **Use webhook** and use LINE Developers' **Verify** action.
6. Add the LINE Official Account to the target group. LINE should send a signed `join` event; the backend saves the group ID locally.

The free ngrok URL may change when the tunnel restarts, so update the LINE Webhook URL if it changes. A local-only URL such as `localhost` cannot receive LINE webhooks.

Do not paste channel credentials into the webhook URL. Keep the webhook path exactly `/webhook`; signature verification is performed by the backend.

## Test the bot

Run offline tests without LINE credentials or production requests:

```powershell
npm.cmd test
```

Check liveness:

```powershell
Invoke-RestMethod http://localhost:3001/health
```

Send a test announcement from a trusted terminal only after the group has been saved:

```powershell
$token = "the ANNOUNCEMENT_API_TOKEN from backend/.env"
$body = @{ text = "ทดสอบประกาศจาก Lucky Draw" } | ConvertTo-Json
Invoke-RestMethod -Method Post `
  -Uri http://localhost:3001/api/announcements `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body $body
```

The announcement sends a real LINE message. Use a test group first. Never put the announcement token in React code, a public URL, source control, or screenshots.

For local development through Vite's proxy, set `VITE_BACKEND_API_URL=/api` in the root `.env.local` and restart Vite. The same-origin `/api/inventory` and `/api/functions/*` routes work over the HTTPS ngrok URL without browser preflight or mixed-content issues. LINE auth and draw are still handled by the existing Supabase Edge Functions; a user-initiated draw can change production data.

## Security and production notes

- Webhook signatures are verified against the raw body with LINE's `validateSignature`.
- The group ID is persisted outside source control; logs contain event types and outcomes only.
- Announcement requests require a constant-time bearer-token comparison.
- CORS allows only configured frontend origins; it is not a replacement for announcement-token authentication.
- No production settings, secrets, database schema, or draw logic were changed. Do not deploy until the credentials, storage durability, HTTPS webhook URL, and allowed origins are configured and reviewed.

## LINE authentication and diagnostics

The `line-auth` Edge Function source is in `supabase/functions/line-auth/index.ts`. It retains the existing GET OAuth callback flow and also accepts the frontend's LIFF POST `{ "id_token": "..." }`. The POST verifies the ID token with LINE's `POST https://api.line.me/oauth2/v2.1/verify` endpoint using the LINE Login **Channel ID** as `client_id`; that verification API call does not take a channel secret. If validating signatures locally, use the verification key for the token's algorithm (LIFF tokens can use ES256/JWK; HS256 requires the matching LINE Login channel secret). The webhook uses a separate Messaging API channel secret. On successful auth, the function returns `AUTH_SUCCESS`, a `session_token`, and member `display_name`. The member upsert uses the server-only Supabase secret in the `apikey` header; it does not put the non-JWT secret key in `Authorization`. Configure `LINE_LOGIN_CHANNEL_ID`, `APP_SESSION_SECRET`, `SUPABASE_URL`, and `SUPABASE_SECRET_KEYS` in Edge Function secrets; the retained GET callback additionally requires `LINE_LOGIN_CHANNEL_SECRET`. The source change is local only and must be reviewed and deployed to Supabase separately.

For diagnosis, the browser console emits `[line-auth]` stage names (LIFF init, login redirect, ID token presence, request, and response status/code) without token values. Backend logs distinguish `supabase_function_proxy_rejected` (request was rejected before reaching Supabase) from `supabase_function_response` (status returned by Supabase); webhook logs record signature verification, event type, and processing outcome only. These logs never include request bodies, ID tokens, session tokens, channel secrets, or signatures. A `401` from the proxy is not the same as a `401` returned by the Edge Function.
