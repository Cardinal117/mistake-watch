import crypto from "node:crypto";

/**
 * Parses an S3/R2 ListObjectsV2 XML body independently of child tag ordering inside <Contents>.
 */
export function parseListObjectsV2Xml(xml) {
  const objects = [];

  for (const blockMatch of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = blockMatch[1];
    const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
    const modifiedMatch = block.match(/<LastModified>([\s\S]*?)<\/LastModified>/);

    if (!keyMatch || !sizeMatch) {
      continue;
    }

    objects.push({
      key: unescapeXml(keyMatch[1]),
      lastModified: modifiedMatch ? unescapeXml(modifiedMatch[1]) : null,
      size: Number(sizeMatch[1]),
    });
  }

  const nextMatch = xml.match(
    /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/,
  );

  return {
    nextContinuationToken: nextMatch ? unescapeXml(nextMatch[1]) : null,
    objects,
  };
}

export function signR2Url(input) {
  const now = new Date();
  const amzDate = toAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const endpoint = new URL(input.config.endpoint);
  const canonicalUri = encodeR2Uri(input.config.bucket, input.objectKey);
  const normalizedExtra = normalizeHeaders({
    host: endpoint.host,
    ...(input.contentType ? { "content-type": input.contentType } : {}),
    ...(input.extraHeaders ?? {}),
  });
  const signedHeaders = Object.keys(normalizedExtra).sort().join(";");
  const query = new URLSearchParams(input.queryParams ?? []);

  query.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256");
  query.set("X-Amz-Credential", `${input.config.accessKeyId}/${credentialScope}`);
  query.set("X-Amz-Date", amzDate);
  query.set("X-Amz-Expires", String(input.expiresSeconds ?? 900));
  query.set("X-Amz-SignedHeaders", signedHeaders);

  const canonicalQuery = Array.from(query.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
  const canonicalHeaders = Object.entries(normalizedExtra)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}:${v}\n`)
    .join("");
  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    hashHex(canonicalRequest),
  ].join("\n");
  const signature = crypto
    .createHmac("sha256", getSignatureKey(input.config.secretAccessKey, dateStamp))
    .update(stringToSign)
    .digest("hex");

  return `${endpoint.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export function signR2HeaderRequest({ config, method, queryParams }) {
  const now = new Date();
  const amzDate = toAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const endpoint = new URL(config.endpoint);
  const canonicalUri = `/${config.bucket}`;
  const payloadHash = hashHex("");
  const canonicalQuery = queryParams
    .slice()
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalHeaders = `host:${endpoint.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    hashHex(canonicalRequest),
  ].join("\n");
  const signature = crypto
    .createHmac("sha256", getSignatureKey(config.secretAccessKey, dateStamp))
    .update(stringToSign)
    .digest("hex");

  return {
    headers: {
      Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    },
    url: `${endpoint.origin}${canonicalUri}?${canonicalQuery}`,
  };
}

export function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function unescapeXml(value) {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function encodeR2Uri(bucket, objectKey) {
  if (!objectKey) return `/${bucket}`;
  return `/${bucket}/${objectKey.split("/").map((p) => encodeURIComponent(p)).join("/")}`;
}

function normalizeHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key.toLowerCase(),
      String(value).trim().replace(/\s+/g, " "),
    ]),
  );
}

function toAmzDate(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

function hashHex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmac(key, value) {
  return crypto.createHmac("sha256", key).update(value).digest();
}

function getSignatureKey(secretAccessKey, dateStamp) {
  const dateKey = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const dateRegionKey = hmac(dateKey, "auto");
  const dateRegionServiceKey = hmac(dateRegionKey, "s3");
  return hmac(dateRegionServiceKey, "aws4_request");
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
