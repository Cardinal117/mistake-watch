# Mistake Watch Commands

## TASK-030 automatic enrichment (local shadow engine)

The one-account shadow pilot is now live. Include migration `20260911170825`
after the three prerequisites; it removes repeated eligibility scans while
preserving all context fences. See the rollout record for deployed evidence.
Additional local regression: `supabase/tests/database/shadow-admission-performance.test.sql`
in the isolated replay database. Do not run synthetic fixtures against hosted data.

```powershell
node --test tests/recommendations/automatic-enrichment.test.mjs tests/recommendations/enrichment-providers.test.mjs
node scripts/evaluate-recording-matches.mjs .tmp/musicbrainz-evaluation/automatic-replay.json
node --test tests/recommendations/shadow-worker.test.mjs tests/recommendations/shadow-drain.test.mjs
node scripts/verify-shadow-enrichment-concurrency.mjs --local-fixture
```

The replay input is private, ignored and temporary; it is not a committed fixture.
See [input contract and acceptance limits](tasks/TASK-030-personal-music-catalogue/automatic-enrichment.md).
The evaluator is offline and does not activate provider adapters or write database
matches. Never infer production readiness from provisional match counts.

Durable migration: `20260911163915_durable_shadow_enrichment.sql`, tested in
isolated local `task030_catalogue_replay` and now applied hosted after prerequisites
`20260911163824` and `20260911163857`. See [pilot rollout](tasks/TASK-030-personal-music-catalogue/shadow-pilot-rollout.md).
Pilot
requires server-only `SHADOW_ENRICHMENT_ENABLED=true` plus a valid explicit
`SHADOW_ENRICHMENT_ACCOUNT`; defaults are disabled/unconfigured. Turning the pilot
off stops admissions/provider jobs; catalogue maintenance still prunes expired
shadow payloads. No accepted recording links or recommendation ranking is enabled
by this flag. See [durable scope/QA](tasks/TASK-030-personal-music-catalogue/durable-enrichment.md).

## TASK-030 catalogue (Stage 1 deployed 2026-09-11)

Production uses migration `20260911055006` and application merge `d4b2b89`.
See [live rollout receipts](tasks/TASK-030-personal-music-catalogue/live-rollout-2026-09-11.md).

See [catalogue release plan](tasks/TASK-030-personal-music-catalogue/release-plan.md)
and [QA evidence](tasks/TASK-030-personal-music-catalogue/review-notes.md).
`MUSIC_CATALOGUE_METADATA_DAILY_LIMIT=0` disables the catalogue worker's provider
fetches without disabling expiry cleanup; maximum/default 100 videos.list batches
per UTC day, with at most 50 IDs per batch. Existing manual-search budgets remain
separate. The existing `/api/recommendations/drain` cron entry is reused; do not
add a duplicate scheduler or remove cleanup while rolling back cached data.

Targeted application checks:

```powershell
node --test tests/recommendations/*.test.mjs tests/youtube/*.test.mjs
$env:WATCH_DESIGN_QA='1'
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:5371'
npx playwright test tests/e2e/personal-discover.spec.ts --workers=1
```

Database checks must target the isolated synthetic `task030_catalogue` database,
never the active local `postgres` database or a hosted URL. See the task evidence
for exact clone/migration/concurrency commands and their verification limits.

## TASK-028 production operations

Production has all eight TASK-028 migrations and all four new-kind creation gates enabled. The room cleanup endpoint is /api/rooms/cleanup, requires CRON_SECRET bearer authorization, and runs daily at 03:00 UTC plus opportunistically. Never print that secret. Disable creation if needed while retaining kind-aware access and retirement guards; old unrestricted frontend rollback is unsafe after new kinds exist. See [rollout record](tasks/TASK-028-room-kinds-foundation/live-rollout-2026-09-09.md).

This file documents the operational commands another agent should use before relying on chat context.

## Local Development

Install dependencies:

```bash
npm install
```

Start the app and local SpacetimeDB together:

```bash
npm run dev
```

The app runs at:

```text
http://127.0.0.1:5371
```

The local SpacetimeDB service runs at:

```text
127.0.0.1:5372
```

If the combined development command is not appropriate, run each service separately:

```bash
npm run spacetime:start
npm run dev:next
```

Check local development readiness:

```bash
npm run dev:check
```

Use `npm run dev:check` in a second terminal after startup. It verifies:

- `.env.local` exists;
- required public and server-only environment variable names exist;
- known secret values are not exposed through forbidden `NEXT_PUBLIC_` names;
- the Next.js app port is reachable;
- the SpacetimeDB port is reachable;
- `NEXT_PUBLIC_SPACETIME_MODULE` matches the database in `spacetime.json`;
- the app URL and `/api/health` respond.

The command never prints secret values. A non-zero exit code means local browser QA is not ready.

If port `5371` is already in use, close the existing Next.js process or start with a deliberate alternate port:

```bash
$env:MISTAKE_WATCH_PORT="5373"; npm run dev
```

If port `5372` is already in use, confirm whether it is the intended local SpacetimeDB process before testing sync.

If listen/watch rooms show reducer argument errors such as `invalid arguments for reducer join_room`, check:

```bash
npm run dev:check
```

Then align local SpacetimeDB module settings and republish:

```bash
# .env.local and spacetime.local.json should both point to mistake-watch-rooms
npm run spacetime:publish -- --break-clients
```

## SpacetimeDB

Start local SpacetimeDB:

```bash
npm run spacetime:start
```

Publish the local module to the local server:

```bash
npm run spacetime:publish
```

Generate client bindings:

```bash
npm run spacetime:generate
```

If PowerShell reports `spacetime is not recognized`, the SpacetimeDB CLI is not on PATH for the current shell. Restore the CLI/PATH first, then rerun:

```bash
spacetime build
npm run spacetime:generate
```

Production SpacetimeDB uses:

```text
NEXT_PUBLIC_SPACETIME_URI=https://maincloud.spacetimedb.com
```

The database/module name is configured through:

```text
NEXT_PUBLIC_SPACETIME_MODULE
```

## Verification

Run these after meaningful implementation work:

```bash
npm run dev:check
npm run typecheck
npm run lint
npm run build
```

Targeted tests:

```bash
npm run test:dev
npm run test:identity
npm run test:queue
npm run test:sync
npm run test:youtube
```

For UI changes, also run a browser check against:

```text
http://127.0.0.1:5371
```

If local browser QA is blocked by a stale Next/Turbopack process or lock, document the blocker in the active task notes and verify with `npm run build` plus production/manual review.

## Production Deploy

Merging to `main` may not automatically publish to production unless Vercel GitHub auto-deploy is active. Deploy explicitly to Vercel production:

```bash
npx vercel --prod
```

If `npx vercel whoami` returns `login_required`, run `npx vercel login` (or supply `VERCEL_TOKEN`) before deploying, or trigger a production redeploy in the Vercel Dashboard.

Primary production URL:

```text
https://watch.mistakestudios.com
```

Vercel fallback alias:

```text
https://mistake-watch.vercel.app
```

Health & post-deploy verification:

```text
https://watch.mistakestudios.com/api/health
https://watch.mistakestudios.com/api/ready
https://mistake-watch.vercel.app/api/health
```

After deploying new API routes, verify a newly added route responds with its expected auth/validation status (e.g., `401`/`403`, not `404`) on `https://watch.mistakestudios.com`.

### Fresh Worktree Setup & Full Test Suite

In any new git worktree, copy `.env.local` and install **both** root and Worker dependencies (Miniflare for `tests/media/range-gateway-runtime.test.mjs` lives in the Worker lockfile):

```powershell
npm ci --prefer-offline --fetch-retries=5
npm ci --prefix workers/uploaded-media-gateway --prefer-offline --fetch-retries=5
npm test
npm run typecheck
npm run lint
npm run build
npm run check:file-lengths
```

### Cloudflare Worker (`workers/uploaded-media-gateway`)

Dry-run check:

```powershell
npm --prefix workers/uploaded-media-gateway run check
```

Before running `npm --prefix workers/uploaded-media-gateway run deploy`, verify whether `mistake-watch-uploaded-media-gateway` already exists on the target Cloudflare account (`wrangler whoami` / Workers list). First-time creation requires supplying `MEDIA_GATEWAY_ORIGIN_SECRET` via `--secrets-file`.

### Supabase Migrations & Live Project Check

Always verify the Supabase CLI points to the same project ref as `NEXT_PUBLIC_SUPABASE_URL` in `.env.local` before running `supabase db push` or remote CLI commands. Local CLI sessions may be authenticated to a different org; when in doubt, apply DDL migrations via the hosted Supabase SQL Editor for the project in `.env.local`.

### R2 Media Operations (Local CLI — Zero CloudConvert Credits)

Audit / clean up redundant raw `media/` sources (HEAD-verified playable) and orphaned R2 objects:

```powershell
node scripts/cleanup-r2-media.mjs                                  # read-only dry-run
node scripts/cleanup-r2-media.mjs --apply --clean-stale-uploads    # live cleanup
```

Delete assets safely (clears `room_media_sessions`, then `media_assets`, then all 5 R2 object keys):

```powershell
node scripts/delete-media-assets.mjs --dry-run --folder-id <folder-uuid> --exclude <keep-asset-uuid>
node scripts/delete-media-assets.mjs --folder-id <folder-uuid> --exclude <keep-asset-uuid>
```

Transcode locally (`H.264 High@4.1 yuv420p`, English stereo `AAC 48kHz 256k`, `+faststart`, smart poster) and upload directly to R2 + Supabase as `direct_ready` with bandwidth pacing (`--max-upload-mbps 34` keeps wire usage `<= 35 Mbps`):

```powershell
# Pass explicit episode files when season folders contain Featurettes/ or Soundtrack/
node scripts/ingest-local-media-assets.mjs `
  --owner-id <owner-uuid> `
  --folder-name "Series Name" `
  --audio-lang eng --crf 20 --preset medium --audio-bitrate 256k `
  --max-upload-mbps 34 --skip-existing <episode-files...>
```

## Environment Variables

Use `.env.example` as the non-secret template.

Required public variables:

```text
NEXT_PUBLIC_APP_URL
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SPACETIME_URI
NEXT_PUBLIC_SPACETIME_MODULE
```

Required server-only variables:

```text
SUPABASE_SECRET_KEY
SPACETIME_SERVER_AUTH_TOKEN
YOUTUBE_API_KEY
```

Do not commit `.env`, `.env.local`, `.env.*.local`, Vercel secrets, Supabase secret keys, or provider API keys.

Live-room seed grants use a SpacetimeDB server identity:

```bash
npm run spacetime:server-token
```

Store the printed token as `SPACETIME_SERVER_AUTH_TOKEN` in `.env.local` and Vercel. Add the printed identity hex to the private `trusted_seed_issuer` table for the same SpacetimeDB database. The identity hex is an allowlist value, not a secret; the auth token is secret.

## TASK-026 isolated Watch visual QA

The normal application remains on port 5371. The redesign fixture is explicitly
opt-in and uses port 5381 in its isolated worktree:

```powershell
$env:WATCH_DESIGN_QA = '1'
npx.cmd next dev --webpack --hostname 127.0.0.1 --port 5381
```

In another terminal:

```powershell
$env:WATCH_DESIGN_QA = '1'
$env:PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:5381'
$watchSpecs = Get-ChildItem tests/e2e/watch-*.spec.ts | ForEach-Object { 'tests/e2e/' + $_.Name }
npx.cmd playwright test $watchSpecs --workers=1
node --test tests/*/*.test.mjs
```

`/dev/watch-design` renders the real layout with fictional services; `/rooms/[id]`
uses actual backends. Do not count fixture playback as live provider or private
R2 proof. Do not enable WATCH_DESIGN_QA in production; its route must return 404.
See the TASK-026 integration/release notes for actual backend and phone evidence.

For this Windows machine, a local production check used
`$env:CIRCLE_NODE_TOTAL='3'; npm.cmd run build -- --webpack` to bound build workers.
Run lint excluding local archived deployment exports:
`npm.cmd run lint -- --ignore-pattern '.tmp/**'`. Those exports are QA artifacts,
not application source. Keep credentials and uploads out of release exports.
