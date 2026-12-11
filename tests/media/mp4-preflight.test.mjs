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
const tempDir = await mkdtemp(
  path.join(tmpdir(), "mistake-watch-mp4-preflight-"),
);
const sourcePath = path.join(rootDir, "lib/media/mp4-preflight.ts");
const sourceJs = ts.transpileModule(await readFile(sourcePath, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: sourcePath,
}).outputText;
const modulePath = path.join(tempDir, "mp4-preflight.mjs");

await writeFile(modulePath, sourceJs);

const { inspectMp4Structure } = await import(pathToFileURL(modulePath));

test.after(async () => {
  await rm(tempDir, { force: true, recursive: true });
});

test("accepts faststart 8-bit H.264 + stereo AAC MP4 even when mdat contains literal 'dts', 'ac-3', and 'hvc1' bytes", () => {
  const ftyp = mp4Box("ftyp", Buffer.from("isom\x00\x00\x02\x00isommp41"));
  const moov = buildMoov([
    buildAvc1SampleEntry({ profileIdc: 100 }),
    buildMp4aSampleEntry({ headerChannels: 2, esdsChannels: 2 }),
  ]);
  const mdat = mp4Box(
    "mdat",
    Buffer.from("random compressed payload containing dts and ac-3 and hvc1 and opus"),
  );
  const full = Buffer.concat([ftyp, moov, mdat]);
  const result = inspectMp4Structure({
    fileSize: full.length,
    headBytes: full,
  });

  assert.equal(result.isBrowserSafe, true);
  assert.equal(result.isFaststart, true);
  assert.equal(result.h264ProfileIdc, 100);
  assert.equal(result.audioChannels, 2);
  assert.deepEqual(result.videoCodecs, ["avc1"]);
  assert.deepEqual(result.audioCodecs, ["mp4a"]);
});

test("rejects non-faststart MP4 when mdat precedes moov in tail bytes", () => {
  const ftyp = mp4Box("ftyp", Buffer.from("isom\x00\x00\x02\x00isommp41"));
  const mdatPayload = Buffer.alloc(1024, 0xaa);
  const mdat = mp4Box("mdat", mdatPayload);
  const moov = buildMoov([
    buildAvc1SampleEntry({ profileIdc: 100 }),
    buildMp4aSampleEntry({ headerChannels: 2, esdsChannels: 2 }),
  ]);
  const full = Buffer.concat([ftyp, mdat, moov]);
  const result = inspectMp4Structure({
    fileSize: full.length,
    headBytes: full.subarray(0, 512),
    tailBytes: full.subarray(full.length - (moov.length + 128)),
  });

  assert.equal(result.moovFound, true);
  assert.equal(result.isFaststart, false);
  assert.equal(result.isBrowserSafe, false);
});

test("rejects 10-bit H.264 profile (High 10 profile_idc=110)", () => {
  const ftyp = mp4Box("ftyp", Buffer.from("isom\x00\x00\x02\x00isommp41"));
  const moov = buildMoov([
    buildAvc1SampleEntry({ profileIdc: 110 }),
    buildMp4aSampleEntry({ headerChannels: 2, esdsChannels: 2 }),
  ]);
  const mdat = mp4Box("mdat", Buffer.from([1, 2, 3, 4]));
  const full = Buffer.concat([ftyp, moov, mdat]);
  const result = inspectMp4Structure({
    fileSize: full.length,
    headBytes: full,
  });

  assert.equal(result.h264ProfileIdc, 110);
  assert.equal(result.isBrowserSafe, false);
});

test("rejects 5.1 multi-channel AAC detected via AudioSampleEntry or esds AudioSpecificConfig", () => {
  const ftyp = mp4Box("ftyp", Buffer.from("isom\x00\x00\x02\x00isommp41"));
  const moovViaEsds = buildMoov([
    buildAvc1SampleEntry({ profileIdc: 100 }),
    buildMp4aSampleEntry({ headerChannels: 2, esdsChannels: 6 }),
  ]);
  const mdat = mp4Box("mdat", Buffer.from([1, 2, 3, 4]));
  const full = Buffer.concat([ftyp, moovViaEsds, mdat]);
  const result = inspectMp4Structure({
    fileSize: full.length,
    headBytes: full,
  });

  assert.equal(result.audioChannels, 6);
  assert.equal(result.isBrowserSafe, false);
});

test("rejects HEVC (hvc1) and EAC3 (ec-3) inside stsd", () => {
  const ftyp = mp4Box("ftyp", Buffer.from("isom\x00\x00\x02\x00isommp41"));
  const moov = buildMoov([
    mp4Box("hvc1", Buffer.alloc(78, 0)),
    mp4Box("ec-3", Buffer.alloc(28, 0)),
  ]);
  const mdat = mp4Box("mdat", Buffer.from([1, 2, 3, 4]));
  const full = Buffer.concat([ftyp, moov, mdat]);
  const result = inspectMp4Structure({
    fileSize: full.length,
    headBytes: full,
  });

  assert.equal(result.isBrowserSafe, false);
  assert.deepEqual(result.videoCodecs, ["hvc1"]);
  assert.deepEqual(result.audioCodecs, ["ec-3"]);
});

function mp4Box(type, ...parts) {
  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  header.write(type, 4, 4, "ascii");
  return Buffer.concat([header, payload]);
}

function buildMoov(sampleEntries) {
  const traks = sampleEntries.map((entry) => {
    const stsdPayload = Buffer.alloc(8, 0);
    stsdPayload.writeUInt32BE(1, 4);
    const stsd = mp4Box("stsd", stsdPayload, entry);
    const stbl = mp4Box("stbl", stsd);
    const minf = mp4Box("minf", stbl);
    const mdia = mp4Box("mdia", minf);
    return mp4Box("trak", mdia);
  });
  const mvhd = mp4Box("mvhd", Buffer.alloc(24, 0));
  return mp4Box("moov", mvhd, ...traks);
}

function buildAvc1SampleEntry({ profileIdc }) {
  const visualFixed = Buffer.alloc(78, 0);
  const avcC = mp4Box("avcC", Buffer.from([1, profileIdc, 0, 41]));
  return mp4Box("avc1", visualFixed, avcC);
}

function buildMp4aSampleEntry({ esdsChannels, headerChannels }) {
  const audioFixed = Buffer.alloc(28, 0);
  audioFixed.writeUInt16BE(headerChannels, 16);
  const ascByte0 = 0x11;
  const ascByte1 = 0x80 | ((esdsChannels & 0x0f) << 3);
  const dsi = Buffer.from([0x05, 0x02, ascByte0, ascByte1]);
  const decConfig = Buffer.concat([
    Buffer.from([0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    dsi,
  ]);
  const esDesc = Buffer.concat([
    Buffer.from([0x03, 3 + decConfig.length, 0x00, 0x01, 0x00]),
    decConfig,
  ]);
  const esds = mp4Box("esds", Buffer.alloc(4, 0), esDesc);
  return mp4Box("mp4a", audioFixed, esds);
}
