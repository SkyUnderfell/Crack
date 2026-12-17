# Crack

## Golden Hour Lucky Draw

A responsive React + Vite + TypeScript frontend for the existing Lucky Draw Supabase project. It uses LINE LIFF for identity, the existing `line-auth` and `draw-prize` Edge Functions, and reads only the configured public prize-inventory columns. It does not create or alter backend resources.

## Requirements

- Node.js 20.19+ (or 22.12+) and npm.
- The existing Supabase project and its Edge Functions.
- A LINE LIFF app configured for the deployed website URL.
- The Supabase public anon/publishable key (never the service-role key).

## Local setup

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_ANON_KEY` to the project's public anon/publishable key and `VITE_LIFF_ID` to the LIFF app ID.
3. Inspect the existing `public.prizes` schema and set the exact public column names in `VITE_PRIZE_NAME_COLUMN`, `VITE_PRIZE_CATEGORY_COLUMN`, and `VITE_PRIZE_STOCK_COLUMN`. The selected columns are aliased to `name`, `category`, and `stock`; rows must identify Plates (`plate`/`จาน`), Bowls (`bowl`/`ชาม`), or Bottle Openers (`opener`/`bottle`/`ที่เปิดขวด`).
4. Ensure the existing Supabase RLS/grants allow anonymous `SELECT` of only those public inventory columns. Do not expose `draw_results` or member data to anonymous users.
5. In Windows PowerShell, run `npm.cmd ci`, then `npm.cmd run dev`. (`npm.cmd` avoids PowerShell's script-policy block on `npm.ps1`.)

The Supabase URL defaults to the existing project URL. No private LINE or Supabase credentials belong in the frontend. `VITE_SUPABASE_ANON_KEY` and LIFF ID are public client configuration; the Supabase service-role key must never be added here.

## Existing Edge Function contract

The frontend sends LINE identity to the existing `line-auth` Edge Function as `POST { "id_token": "..." }`. When `VITE_BACKEND_API_URL=/api` is set, the browser sends this request to the same-origin backend proxy (`/api/functions/line-auth`); the proxy forwards only the public `apikey` and caller's bearer token to the existing Supabase function. This avoids browser CORS preflight without putting a server key in the frontend or changing the Edge Function. The Edge Function must validate the LINE ID token server-side and return a session token plus member display name, for example:

```json
{
  "code": "AUTH_SUCCESS",
  "session_token": "<opaque app session token>",
  "member": { "display_name": "Community member" },
  "existing_result": null
}
```

For a previously drawn user, `existing_result` or `draw_result` may contain the recorded prize. The browser never supplies a LINE user ID as draw authority.

The draw call is sent to `/api/functions/draw-prize` when the backend proxy is configured; the proxy forwards the request to the existing `POST /functions/v1/draw-prize` with `Authorization: Bearer <session token>`. A confirmed response must use `code: "DRAW_SUCCESS"` and include the actual prize in `result`, `draw_result`, or `data`, with a prize name and preferably the backend draw timestamp. The client handles `MISSING_SESSION_TOKEN`, expired/invalid sessions, duplicate draws (`ALREADY_DRAWN`, `DUPLICATE_DRAW`, or `DRAW_ALREADY_COMPLETED`), no stock, network failures, and server errors. Session tokens remain in memory only and are never logged or rendered.

The updated `supabase/functions/draw-prize/index.ts` returns `code: "DRAW_SUCCESS"` only after the existing RPC returns a prize. It normalizes known duplicate/no-stock failures to `ALREADY_DRAWN` and `NO_REMAINING_PRIZES` without returning SQL error details. Its session validation requires the same `APP_SESSION_SECRET` used by `line-auth`.

When deploying these custom-authenticated Edge Functions, disable Supabase's gateway JWT verification for `line-auth` and `draw-prize` (for example, `[functions.line-auth]` and `[functions.draw-prize]` with `verify_jwt = false` in `supabase/config.toml`, or the equivalent CLI deployment option). This does **not** disable authentication: `line-auth` verifies the LINE ID token with LINE, and `draw-prize` verifies the app-session HMAC, issuer, member claims, and expiry itself. Keep those checks enabled. The original function payload/schema was not present in the frontend folder, so confirm the deployed function source and settings match this contract; do not alter the database function or draw algorithm. Function names can be overridden with `VITE_LINE_AUTH_FUNCTION` and `VITE_DRAW_FUNCTION`.

### Manual `draw-prize` deployment and safe checks

The `draw-prize` source in this repository has not been deployed by this project. A read-only check of the configured Supabase project returned `404 NOT_FOUND` for this function. Do not run the deployment commands below until you have reviewed the source and confirmed the target project.

Before deploying, set these Supabase Edge Function secrets in the Dashboard. Never commit or paste their values into source control or chat:

- `SUPABASE_URL`: the project's URL.
- `SUPABASE_SECRET_KEYS`: JSON containing the server-only secret API key, for example `{"default":"<your server secret key>"}`.
- `APP_SESSION_SECRET`: a randomly generated secret of at least 32 bytes; set the exact same value for `line-auth` and `draw-prize`.

The function uses the Supabase Secret Key as an API key only. It must not be sent as a Bearer token. The code includes a fetch wrapper for `sb_secret_` keys; legacy JWT-formatted service-role keys retain their normal SDK behavior.

From the repository root, an authorized project maintainer can run:

```powershell
supabase login
supabase link --project-ref hhiraxatrkjmvzylfqgc
supabase functions deploy draw-prize --project-ref hhiraxatrkjmvzylfqgc --no-verify-jwt
```

`--no-verify-jwt` disables only Supabase Gateway's built-in JWT check for this custom-auth Function. Keep the Function's HMAC-SHA256 session validation enabled; it is the authentication check for draw requests. Do not deploy the SQL function or change the database schema as part of this step.

To confirm the existing database function signature without executing it or changing data, run this read-only query in Supabase SQL Editor:

```sql
select
  p.oid::regprocedure as signature,
  pg_get_function_result(p.oid) as result_type,
  p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'draw_prize'
  and pg_get_function_identity_arguments(p.oid) = 'p_line_user_id text';
```

After deployment, these checks do not require a LINE token and stop before the draw RPC:

```powershell
$url = "https://hhiraxatrkjmvzylfqgc.supabase.co/functions/v1/draw-prize"
curl.exe -i -X OPTIONS $url
curl.exe -i -X POST $url -H "Content-Type: application/json" --data "{}"
curl.exe -i -X POST $url -H "Content-Type: application/json" -H "Authorization: Bearer invalid-test-token" --data "{}"
```

Expected results are an OPTIONS response with CORS headers, `401 MISSING_SESSION_TOKEN` for the empty request, and `401 INVALID_SESSION_TOKEN` for the fake token. These requests must not call `draw_prize`. Do not send a valid session token to the production function as a test: a valid request can create a real draw. Test a valid token, duplicate prevention, stock decrement, and the returned prize shape only against a separate staging project with disposable test data. The SQL query above confirms only the signature and return type; the deployed database implementation and its duplicate/stock guarantees still need review by the project owner.

### Non-mutating connectivity check

The direct browser CORS preflight to `line-auth` was checked with `OPTIONS` only and returned `405` without CORS headers; no ID token or draw request was sent. The frontend now uses the same-origin backend proxy for both existing functions, avoiding that browser preflight. This does not verify the functions' live POST contracts; LINE authentication was not completed in this check. The proxy does not alter the Edge Functions or the draw algorithm.

## LINE LIFF setup

1. In LINE Developers, create or select the LIFF app for the community's LINE Login channel.
2. Set the LIFF endpoint URL to the final HTTPS website URL and enable the required profile/identity scope.
3. Put the LIFF app ID in `VITE_LIFF_ID` (local `.env.local` or the hosting provider's environment settings).
4. Ensure `line-auth` validates the LIFF ID token with LINE on the server and issues the app session token consumed by `draw-prize`.
5. Add the final URL to the LINE channel's allowed callback/endpoint settings and test from both the LINE in-app browser and a regular mobile browser.

No LINE credentials are included because none were provided.

## Supabase safety and inventory

- Project URL: `https://hhiraxatrkjmvzylfqgc.supabase.co`
- Frontend calls only the existing `line-auth` and `draw-prize` functions (through the backend proxy when configured) and reads `prizes`.
- The existing PostgreSQL `public.draw_prize(p_line_user_id TEXT)` remains authoritative for stock locking, weighted selection, and duplicate prevention; the browser does not pass a user ID to it.
- The public key is limited by the project's existing RLS and grants. Configure public access only to the inventory fields needed by this page. Never expose a service-role key or grant anonymous access to member/draw-result records.
- The backend inventory endpoint only reads `prizes`. A user-initiated draw still reaches the existing authenticated production draw endpoint and can write production state; do not test it against production.

## Tests and build

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run preview
```

Unit tests cover inventory normalization and API response/error handling. Do not test a successful draw, duplicate draw, stock decrement, or concurrent draw against production: those operations write production state. Verify those cases against a separate Supabase test project with the same Edge Function contract. Mobile and desktop layouts are responsive; use browser/device emulation for visual QA after configuration.

Current validation: frontend tests and the TypeScript production build pass. Offline backend tests cover LINE signature verification, group capture and persistence, announcement authorization, the allowlisted Supabase function proxy, and read-only inventory mapping. A non-mutating live preflight confirmed the direct `line-auth` route has no CORS support; the proxy path was tested for routing and payload handling, but a real LINE login and announcement have not been completed. The frontend's direct anonymous inventory read remains subject to existing Supabase RLS; set `VITE_BACKEND_API_URL=/api` to use the backend inventory endpoint.

## Deployment

1. In Windows PowerShell, run `npm.cmd ci`, `npm.cmd test`, and `npm.cmd run build`.
2. Deploy the generated `dist/` folder to Vercel, Netlify, or another static host. `vercel.json` and `netlify.toml` provide SPA fallback routing.
3. Configure the environment variables from `.env.example` in the hosting dashboard before building. Vite embeds `VITE_*` values into public client assets, so only public configuration belongs there.
4. Set the hosted HTTPS URL as the LIFF endpoint URL.
5. Verify the landing page, live inventory read, LINE authentication, expired-session handling, and draw response in a non-production environment before the event.

This project is prepared for deployment but is not published.

## Separate Node.js backend

The isolated Express backend for LINE webhooks, group announcements, and a read-only Supabase inventory endpoint is documented in [`backend/README.md`](./backend/README.md). It uses separate backend-only environment variables and does not modify the existing draw function or database schema. Do not deploy it until its LINE credentials, rotated Supabase secret key, persistent group-ID storage, and HTTPS webhook URL are configured.
