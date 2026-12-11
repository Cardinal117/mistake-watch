import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import {
  escapeXml,
  parseListObjectsV2Xml,
  signR2HeaderRequest,
  signR2Url,
} from "./r2-signing.mjs";

export { signR2Url };

const DEFAULT_MULTIPART_THRESHOLD_BYTES = 100 * 1024 * 1024;
const DEFAULT_PART_SIZE_BYTES = 64 * 1024 * 1024;
const DEFAULT_UPLOAD_CONCURRENCY = 3;

export function loadDotEnv(filePath = path.join(process.cwd(), ".env.local")) {
  if (!fs.existsSync(filePath)) return;

  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, "");
    process.env[key] ??= value;
  }
}

export function readRequiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function getSupabaseConfig() {
  const url = readRequiredEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "");
  const secretKey = readRequiredEnv("SUPABASE_SECRET_KEY");
  return {
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
    secretKey,
    url,
  };
}

export function getR2Config() {
  return {
    accessKeyId: readRequiredEnv("CLOUDFLARE_R2_ACCESS_KEY_ID"),
    bucket: readRequiredEnv("CLOUDFLARE_R2_BUCKET"),
    endpoint: readRequiredEnv("CLOUDFLARE_R2_ENDPOINT").replace(/\/+$/, ""),
    secretAccessKey: readRequiredEnv("CLOUDFLARE_R2_SECRET_ACCESS_KEY"),
  };
}

export async function supabaseRequest(config, restPath, init = {}) {
  const response = await fetch(`${config.url}/rest/v1/${restPath}`, {
    ...init,
    headers: { ...config.headers, ...(init.headers ?? {}) },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Supabase request failed (${init.method ?? "GET"} ${restPath}): ${response.status} ${body}`,
    );
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

export function getPrivateR2Reference(bucket, objectKey) {
  return `r2-private://${encodeURIComponent(bucket)}/${objectKey
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/")}`;
}

export async function headR2Object(config, objectKey) {
  const url = signR2Url({ config, expiresSeconds: 60, method: "HEAD", objectKey });
  const response = await fetch(url, { method: "HEAD" });

  if (response.status === 404) {
    return { contentLength: null, contentType: null, exists: false };
  }
  if (!response.ok) {
    throw new Error(`R2 HEAD failed for ${objectKey}: ${response.status}`);
  }

  const rawLength = response.headers.get("content-length");
  const parsedLength = rawLength !== null ? Number(rawLength) : Number.NaN;
  return {
    contentLength: Number.isFinite(parsedLength) ? parsedLength : null,
    contentType: response.headers.get("content-type"),
    exists: true,
  };
}

export async function deleteR2Object(config, objectKey) {
  const url = signR2Url({
    config,
    expiresSeconds: 15 * 60,
    method: "DELETE",
    objectKey,
  });
  const response = await fetch(url, { method: "DELETE" });

  if (!response.ok && response.status !== 404) {
    const body = await response.text().catch(() => "");
    throw new Error(`R2 delete failed for ${objectKey}: ${response.status} ${body}`);
  }
}

export async function listAllR2Objects(config) {
  const objects = [];
  let continuationToken = null;

  while (true) {
    const queryParams = [["list-type", "2"], ["max-keys", "1000"]];
    if (continuationToken) {
      queryParams.push(["continuation-token", continuationToken]);
    }
    const request = signR2HeaderRequest({ config, method: "GET", queryParams });
    const response = await fetch(request.url, { headers: request.headers });
    const xml = await response.text();

    if (!response.ok) {
      throw new Error(`R2 ListObjectsV2 failed: ${response.status} ${xml.slice(0, 300)}`);
    }

    const page = parseListObjectsV2Xml(xml);
    objects.push(...page.objects);
    if (!page.nextContinuationToken) break;
    continuationToken = page.nextContinuationToken;
  }

  return objects;
}

export async function listMultipartUploads(config) {
  const request = signR2HeaderRequest({
    config,
    method: "GET",
    queryParams: [["uploads", ""]],
  });
  const response = await fetch(request.url, { headers: request.headers });
  const xml = await response.text();
  if (!response.ok) {
    throw new Error(`R2 ListMultipartUploads failed: ${response.status} ${xml.slice(0, 300)}`);
  }
  const uploads = [];
  for (const match of xml.matchAll(/<Upload>([\s\S]*?)<\/Upload>/g)) {
    const block = match[1];
    const key = block.match(/<Key>([^<]+)<\/Key>/)?.[1];
    const uploadId = block.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1];
    if (key && uploadId) uploads.push({ key, uploadId });
  }
  return uploads;
}

export function createThrottledByteStream(source, maxBytesPerSec, chunkSize = 64 * 1024) {
  if (!Number.isFinite(maxBytesPerSec) || maxBytesPerSec <= 0) {
    return Buffer.isBuffer(source) ? source : Readable.toWeb(source);
  }

  let startMs = 0;
  let bytesSent = 0;

  async function pace(chunkLen) {
    if (startMs === 0) startMs = performance.now();
    bytesSent += chunkLen;
    const targetMs = (bytesSent / maxBytesPerSec) * 1000;
    const waitMs = targetMs - (performance.now() - startMs);
    if (waitMs >= 5) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(waitMs)));
    }
  }

  if (Buffer.isBuffer(source)) {
    let offset = 0;
    return new ReadableStream({
      async pull(controller) {
        if (offset >= source.byteLength) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, source.byteLength);
        const slice = source.subarray(offset, end);
        offset = end;
        controller.enqueue(slice);
        await pace(slice.byteLength);
      },
    });
  }

  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) {
        controller.close();
        return;
      }
      const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
      for (let off = 0; off < chunk.byteLength; off += chunkSize) {
        const slice = chunk.subarray(off, Math.min(off + chunkSize, chunk.byteLength));
        controller.enqueue(slice);
        await pace(slice.byteLength);
      }
    },
    cancel() {
      return iterator.return?.();
    },
  });
}

export async function uploadFileToR2Smart({
  concurrency = DEFAULT_UPLOAD_CONCURRENCY,
  config,
  contentType,
  filePath,
  maxUploadBytesPerSec = null,
  multipartThresholdBytes = DEFAULT_MULTIPART_THRESHOLD_BYTES,
  objectKey,
  partSizeBytes = DEFAULT_PART_SIZE_BYTES,
}) {
  const stat = await fsp.stat(filePath);
  const throttled = Number.isFinite(maxUploadBytesPerSec) && maxUploadBytesPerSec > 0;
  const effectiveConcurrency = throttled ? 1 : concurrency;

  if (stat.size < multipartThresholdBytes) {
    await retryWithBackoff(
      () =>
        uploadSinglePut({
          config,
          contentType,
          filePath,
          maxUploadBytesPerSec: throttled ? maxUploadBytesPerSec : null,
          objectKey,
          size: stat.size,
        }),
      "R2 upload",
    );
    return;
  }

  const partCount = Math.ceil(stat.size / partSizeBytes);
  const uploadId = await createMultipartUpload({ config, contentType, objectKey });
  const parts = [];
  let nextPartNumber = 1;
  const handle = await fsp.open(filePath, "r");

  try {
    async function worker() {
      while (nextPartNumber <= partCount) {
        const partNumber = nextPartNumber++;
        const start = (partNumber - 1) * partSizeBytes;
        const length = Math.min(partSizeBytes, stat.size - start);
        const buffer = Buffer.allocUnsafe(length);
        const { bytesRead } = await handle.read(buffer, 0, length, start);
        const payload = bytesRead === length ? buffer : buffer.subarray(0, bytesRead);

        const etag = await retryWithBackoff(async () => {
          const uploadUrl = signR2Url({
            config,
            expiresSeconds: 30 * 60,
            method: "PUT",
            objectKey,
            queryParams: [["partNumber", String(partNumber)], ["uploadId", uploadId]],
          });
          const body = throttled
            ? createThrottledByteStream(payload, maxUploadBytesPerSec)
            : payload;
          const res = await fetch(uploadUrl, {
            body,
            ...(throttled ? { duplex: "half" } : {}),
            headers: { "Content-Length": String(payload.byteLength) },
            method: "PUT",
          });
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(`Part ${partNumber} upload failed: ${res.status} ${text}`);
          }
          const rawEtag = res.headers.get("etag");
          if (!rawEtag) throw new Error(`Part ${partNumber} response missing ETag.`);
          return rawEtag;
        }, `R2 multipart part ${partNumber}/${partCount}`);

        parts.push({ etag, partNumber });
        console.log(`  uploaded part ${partNumber}/${partCount} (${formatBytes(payload.byteLength)})`);
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(effectiveConcurrency, partCount) }, () => worker()),
    );
    await completeMultipartUpload({ config, objectKey, parts, uploadId });
  } catch (error) {
    await abortMultipartUpload({ config, objectKey, uploadId }).catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
  }
}

async function uploadSinglePut({
  config,
  contentType,
  filePath,
  maxUploadBytesPerSec,
  objectKey,
  size,
}) {
  const uploadUrl = signR2Url({
    config,
    contentType,
    expiresSeconds: 30 * 60,
    method: "PUT",
    objectKey,
  });
  const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  const body =
    Number.isFinite(maxUploadBytesPerSec) && maxUploadBytesPerSec > 0
      ? createThrottledByteStream(stream, maxUploadBytesPerSec)
      : Readable.toWeb(stream);
  const response = await fetch(uploadUrl, {
    body,
    duplex: "half",
    headers: { "Content-Length": String(size), "Content-Type": contentType },
    method: "PUT",
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`R2 upload failed: ${response.status} ${text}`);
  }
}

async function createMultipartUpload({ config, contentType, objectKey }) {
  const url = signR2Url({
    config,
    contentType,
    expiresSeconds: 60,
    method: "POST",
    objectKey,
    queryParams: [["uploads", ""]],
  });
  const response = await fetch(url, { headers: { "Content-Type": contentType }, method: "POST" });
  const xml = await response.text();
  if (!response.ok) throw new Error(`R2 multipart start failed: ${response.status} ${xml}`);
  const uploadId = xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1];
  if (!uploadId) throw new Error("R2 multipart start response missing UploadId.");
  return uploadId;
}

async function completeMultipartUpload({ config, objectKey, parts, uploadId }) {
  const url = signR2Url({
    config,
    expiresSeconds: 120,
    method: "POST",
    objectKey,
    queryParams: [["uploadId", uploadId]],
  });
  const xml = [
    "<CompleteMultipartUpload>",
    ...parts
      .slice()
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`),
    "</CompleteMultipartUpload>",
  ].join("");
  const response = await fetch(url, { body: xml, headers: { "Content-Type": "application/xml" }, method: "POST" });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`R2 multipart complete failed: ${response.status} ${body}`);
  }
}

export async function abortMultipartUpload({ config, objectKey, uploadId }) {
  const url = signR2Url({
    config,
    expiresSeconds: 60,
    method: "DELETE",
    objectKey,
    queryParams: [["uploadId", uploadId]],
  });
  const response = await fetch(url, { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`R2 multipart abort failed: ${response.status}`);
  }
}

export function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function retryWithBackoff(fn, label, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (attempt === maxAttempts) throw error;
      console.warn(`${label} attempt ${attempt} failed; retrying in ${attempt * 2}s...`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
}
