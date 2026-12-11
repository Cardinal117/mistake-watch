import assert from "node:assert/strict";
import test from "node:test";

import { createThrottledByteStream } from "../../scripts/lib/r2-cli-helpers.mjs";
import { parseListObjectsV2Xml } from "../../scripts/lib/r2-signing.mjs";

test("parseListObjectsV2Xml parses Contents regardless of tag order and unescapes XML keys", () => {
  const xml = `
    <ListBucketResult>
      <Contents>
        <Key>media/user/file&amp;1.mkv</Key>
        <LastModified>2026-07-01T00:00:00.000Z</LastModified>
        <ETag>"abc"</ETag>
        <Size>123456</Size>
      </Contents>
      <Contents>
        <Key>media/user/file2.mp4</Key>
        <Size>7890</Size>
        <LastModified>2026-07-02T00:00:00.000Z</LastModified>
      </Contents>
      <NextContinuationToken>token&amp;next</NextContinuationToken>
    </ListBucketResult>
  `;

  const parsed = parseListObjectsV2Xml(xml);

  assert.equal(parsed.nextContinuationToken, "token&next");
  assert.deepEqual(parsed.objects, [
    {
      key: "media/user/file&1.mkv",
      lastModified: "2026-07-01T00:00:00.000Z",
      size: 123456,
    },
    {
      key: "media/user/file2.mp4",
      lastModified: "2026-07-02T00:00:00.000Z",
      size: 7890,
    },
  ]);
});

test("createThrottledByteStream preserves payload bytes and paces throughput", async () => {
  const payload = Buffer.alloc(160 * 1024, 0x5a);
  const stream = createThrottledByteStream(payload, 800 * 1024, 32 * 1024);
  const started = performance.now();
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }

  const elapsedMs = performance.now() - started;
  const output = Buffer.concat(chunks);

  assert.equal(output.byteLength, payload.byteLength);
  assert.equal(output.equals(payload), true);
  assert.ok(elapsedMs >= 140, `Expected paced duration >=140ms, got ${elapsedMs.toFixed(1)}ms`);
});
