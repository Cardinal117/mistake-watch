import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const tempDir = await mkdtemp(path.join(tmpdir(), "mw-slice3b1-"));

async function loadTs(relativePath) {
  const sourcePath = path.join(rootDir, relativePath);
  const source = await readFile(sourcePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  }).outputText;
  const outPath = path.join(
    tempDir,
    relativePath.replaceAll(/[\\/]/g, "-").replace(/\.ts$/, ".mjs"),
  );
  await writeFile(outPath, output);
  return import(pathToFileURL(outPath));
}

const gatewayContract = await loadTs("lib/media/range-gateway.ts");
const worker = await loadTs("workers/uploaded-media-gateway/src/index.ts");

test.after(async () => {
  await rm(tempDir, { force: true, recursive: true });
});

test("direct Worker bootstrap emits direct custom-domain URL and shared subdomain cookie", () => {
  const bootstrap = gatewayContract.createMediaGatewayBootstrap({
    cookieDomain: ".mistakestudios.com",
    directOrigin: "https://media.mistakestudios.com",
    expiresAt: new Date("2026-12-14T22:00:00.000Z"),
    memberId: "member-1",
    roomId: "room-1",
    sessionId: "session-direct",
    signingSecret: "s".repeat(48),
    tokenId: "tok-1",
  });

  assert.equal(
    bootstrap.playbackUrl,
    "https://media.mistakestudios.com/room-sessions/session-direct/content",
  );
  assert.equal(bootstrap.cookie.domain, ".mistakestudios.com");
  assert.equal(bootstrap.cookie.path, "/room-sessions/session-direct/content");
  assert.equal(bootstrap.cookie.httpOnly, true);
  assert.equal(bootstrap.cookie.secure, true);
  assert.equal(bootstrap.cookie.sameSite, "strict");
  assert.equal(
    gatewayContract.isHostEligibleForDirectMediaGateway(
      "watch.mistakestudios.com",
      ".mistakestudios.com",
    ),
    true,
  );
  assert.equal(
    gatewayContract.isHostEligibleForDirectMediaGateway(
      "mistake-watch.vercel.app",
      ".mistakestudios.com",
    ),
    false,
  );
});

test("Worker supports HEAD metadata probes without reading R2 payload bytes", async () => {
  worker.clearAuthorizationCacheForTests();
  let getCalls = 0;
  let headCalls = 0;
  const metrics = [];
  const response = await worker.handleRangeGatewayRequest(
    new Request("https://media.mistakestudios.com/room-sessions/s1/content", {
      headers: { Cookie: "__Secure-mw_media_access=head-cred" },
      method: "HEAD",
    }),
    {
      AUTHORIZATION_CACHE_TTL_SECONDS: "0",
      AUTHORIZATION_ORIGIN: "https://watch.example",
      MEDIA_BUCKET: {
        async get() {
          getCalls += 1;
          throw new Error("HEAD must not call R2 get");
        },
        async head() {
          headCalls += 1;
          return {
            httpEtag: '"etag-head"',
            size: 123456,
            writeHttpMetadata(headers) {
              headers.set("Content-Type", "video/mp4");
            },
          };
        },
      },
      MEDIA_GATEWAY_ORIGIN_SECRET: "o".repeat(48),
    },
    {
      fetch: async () =>
        Response.json({
          contentType: "video/mp4",
          objectKey: "private/video.mp4",
        }),
      reportRequest: (metric) => metrics.push(metric),
    },
  );

  assert.equal(response.status, 200);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-length"), "123456");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("etag"), '"etag-head"');
  assert.equal(getCalls, 0);
  assert.equal(headCalls, 1);
  assert.equal(metrics[0]?.requestKind, "head");
});

test("Worker honors If-Range ETag match (206) and falls back to full 200 on mismatch", async () => {
  worker.clearAuthorizationCacheForTests();
  const makeBucket = () => ({
    getCalls: 0,
    async get(_key, options) {
      this.getCalls += 1;
      if (options?.range) {
        return {
          body: new TextEncoder().encode("part"),
          httpEtag: '"etag-live"',
          range: { length: 4, offset: 0 },
          size: 10,
          writeHttpMetadata(headers) {
            headers.set("Content-Type", "video/mp4");
          },
        };
      }
      return {
        body: new TextEncoder().encode("0123456789"),
        httpEtag: '"etag-live"',
        size: 10,
        writeHttpMetadata(headers) {
          headers.set("Content-Type", "video/mp4");
        },
      };
    },
    async head() {
      return null;
    },
  });

  const envFor = (bucket) => ({
    AUTHORIZATION_CACHE_TTL_SECONDS: "0",
    AUTHORIZATION_ORIGIN: "https://watch.example",
    MEDIA_BUCKET: bucket,
    MEDIA_GATEWAY_ORIGIN_SECRET: "o".repeat(48),
  });
  const deps = {
    fetch: async () =>
      Response.json({
        contentType: "video/mp4",
        objectKey: "private/video.mp4",
      }),
    reportRequest() {},
  };

  const matchBucket = makeBucket();
  const matched = await worker.handleRangeGatewayRequest(
    new Request("https://media.mistakestudios.com/room-sessions/s2/content", {
      headers: {
        Cookie: "__Secure-mw_media_access=ifrange-cred",
        "If-Range": '"etag-live"',
        Range: "bytes=0-3",
      },
    }),
    envFor(matchBucket),
    deps,
  );
  assert.equal(matched.status, 206);
  assert.equal(await matched.text(), "part");
  assert.equal(matchBucket.getCalls, 1);

  const mismatchBucket = makeBucket();
  const mismatched = await worker.handleRangeGatewayRequest(
    new Request("https://media.mistakestudios.com/room-sessions/s2/content", {
      headers: {
        Cookie: "__Secure-mw_media_access=ifrange-cred",
        "If-Range": '"etag-stale"',
        Range: "bytes=0-3",
      },
    }),
    envFor(mismatchBucket),
    deps,
  );
  assert.equal(mismatched.status, 200);
  assert.equal(await mismatched.text(), "0123456789");
  assert.equal(mismatchBucket.getCalls, 2);
});

test("wrangler.jsonc enables persisted observability logs and 45s auth cache TTL", async () => {
  const raw = await readFile(
    path.join(rootDir, "workers/uploaded-media-gateway/wrangler.jsonc"),
    "utf8",
  );
  const config = JSON.parse(raw.replace(/,\s*([}\]])/g, "$1"));

  assert.equal(config.observability.logs.persist, true);
  assert.equal(config.vars.AUTHORIZATION_CACHE_TTL_SECONDS, "45");
  assert.deepEqual(config.routes, [
    { pattern: "media.mistakestudios.com", custom_domain: true },
  ]);
});

test("DirectMediaPlayer schedules silent session renewal and protects viewers from broadcasting room errors", async () => {
  const playerSource = await readFile(
    path.join(rootDir, "components/room/direct-media-player.tsx"),
    "utf8",
  );
  const routeSource = await readFile(
    path.join(
      rootDir,
      "app/api/media/room-sessions/[sessionId]/playback/route.ts",
    ),
    "utf8",
  );

  assert.match(playerSource, /scheduleSilentRenewal/);
  assert.match(playerSource, /silentRenewalAttemptedRef/);
  assert.match(playerSource, /if \(canControlPlaybackRef\.current\)/);
  assert.match(routeSource, /extendActiveRoomMediaSessionIfExpiring/);
  const shared = await readFile(
    path.join(rootDir, "app/api/media/room-sessions/bootstrap.ts"),
    "utf8",
  );
  const create = await readFile(
    path.join(rootDir, "app/api/media/room-sessions/route.ts"),
    "utf8",
  );
  for (const route of [routeSource, create])
    assert.match(route, /return createMediaGatewayBootstrapResponse/);
  assert.match(shared, /isHostEligibleForDirectMediaGateway/);
  assert.match(
    shared,
    /directOrigin:\s*useDirectOrigin\s*\?\s*config\.directOrigin\s*:\s*undefined/,
  );
});

test("concurrent denials share authorization only for the same credential and retry later", async () => {
  worker.clearAuthorizationCacheForTests();
  let calls = 0;
  const request = (credential) =>
    worker.handleRangeGatewayRequest(
      new Request("https://media.mistakestudios.com/room-sessions/s1/content", {
        headers: { Cookie: "__Secure-mw_media_access=" + credential },
      }),
      {
        AUTHORIZATION_ORIGIN: "https://watch.example",
        MEDIA_BUCKET: {},
        MEDIA_GATEWAY_ORIGIN_SECRET: "o".repeat(48),
      },
      {
        fetch: async () => {
          calls++;
          await new Promise((resolve) => setTimeout(resolve, 40));
          return new Response(null, { status: 403 });
        },
        reportRequest() {},
      },
    );
  const responses = await Promise.all(["one", "one", "two"].map(request));
  assert.deepEqual(
    responses.map((r) => r.status),
    [403, 403, 403],
  );
  assert.equal(calls, 2);
  await request("one");
  assert.equal(calls, 3);
});

test("creator bootstrap is scoped by room and session and expires before renewal", async () => {
  const { default: vm } = await import("node:vm");
  const source = await readFile(
    path.join(rootDir, "lib/media/uploaded-room-session-client.ts"),
    "utf8",
  );
  const moduleExports = {};
  let now = 1000;
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports: moduleExports,
      require: () => ({ createUploadedSessionReference: (id) => id }),
      Date: { now: () => now },
      fetch: async () =>
        Response.json({
          session: { id: "s", roomId: "r", assetId: "a" },
          playbackUrl: "/media",
          expiresInSeconds: 3600,
        }),
    },
  );
  await moduleExports.createUploadedPlaybackSessionReference({
    assetId: "a",
    roomId: "r",
  });
  const { recentUploadedStart } = moduleExports;
  assert.equal(recentUploadedStart("r", "s").playbackUrl, "/media");
  assert.equal(recentUploadedStart("other", "s"), null);
  assert.equal(recentUploadedStart("r", "other"), null);
  now += 31000;
  assert.equal(recentUploadedStart("r", "s"), null);
});
