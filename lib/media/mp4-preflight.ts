export type Mp4PreflightResult = {
  audioChannels: number | null;
  audioCodecs: string[];
  container: "mp4";
  h264ProfileIdc: number | null;
  isBrowserSafe: boolean;
  isFaststart: boolean;
  mdatOffset: number | null;
  moovFound: boolean;
  moovOffset: number | null;
  notes: string[];
  videoCodecs: string[];
};

type BoxHeader = { boxEnd: number; boxSize: number; contentStart: number; headerSize: number; type: string };

const UNSAFE_VIDEO_CODECS = new Set(["av01", "hev1", "hvc1", "mp4v", "vp08", "vp09"]);
const UNSAFE_AUDIO_CODECS = new Set([
  "ac-3", "alac", "dtsc", "dtse", "dtsh", "dtsl", "ec-3", "flac", "mlpa", "opus",
]);
const PLAUSIBLE_MOOV_CHILD_TYPES = new Set(["iods", "meta", "mvex", "mvhd", "trak", "udta"]);

/**
 * Inspects MP4 ISO-BMFF container boxes (ftyp/moov/mdat/stsd/avcC/esds)
 * without scanning raw mdat payload bytes.
 */
export function inspectMp4Structure(input: {
  fileSize: number;
  headBytes: Uint8Array;
  tailBytes?: Uint8Array;
}): Mp4PreflightResult {
  const { fileSize, headBytes, tailBytes } = input;
  let moovOffset: number | null = null;
  let mdatOffset: number | null = null;
  let moovSlice: { buffer: Uint8Array; end: number; start: number } | null = null;
  let moovTruncated = false;

  for (let offset = 0; offset + 8 <= headBytes.length; ) {
    const header = readBoxHeader(headBytes, offset, headBytes.length, fileSize);
    if (!header) break;
    if (header.type === "moov" && moovOffset === null) {
      moovOffset = offset;
      moovTruncated = offset + header.boxSize > headBytes.length;
      moovSlice = {
        buffer: headBytes,
        end: Math.min(headBytes.length, offset + header.boxSize),
        start: header.contentStart,
      };
    } else if (header.type === "mdat" && mdatOffset === null) {
      mdatOffset = offset;
    }
    const nextOffset = offset + header.boxSize;
    if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (moovOffset === null && tailBytes && tailBytes.length >= 16) {
    const tailStart = Math.max(0, fileSize - tailBytes.length);
    const tailMoov = findMoovBoxInTail(tailBytes, tailStart, fileSize);
    if (tailMoov) {
      moovOffset = tailMoov.fileOffset;
      moovTruncated = tailMoov.truncated;
      moovSlice = { buffer: tailBytes, end: tailMoov.end, start: tailMoov.contentStart };
    }
  }

  const parsed = moovSlice
    ? parseMoovBox(moovSlice.buffer, moovSlice.start, moovSlice.end)
    : { audioChannels: null, audioCodecs: [], h264ProfileIdc: null, videoCodecs: [] };
  const uniqueVideo = Array.from(new Set(parsed.videoCodecs));
  const uniqueAudio = Array.from(new Set(parsed.audioCodecs));
  const isFaststart = moovOffset !== null && (mdatOffset === null || moovOffset < mdatOffset);
  const hasH264 = uniqueVideo.some((c) => c === "avc1" || c === "avc3");
  const hasAac = uniqueAudio.some((c) => c === "mp4a");
  const hasUnsafeVideo = uniqueVideo.some((c) => UNSAFE_VIDEO_CODECS.has(c));
  const hasUnsafeAudio = uniqueAudio.some((c) => UNSAFE_AUDIO_CODECS.has(c));
  const bitDepthSafe =
    parsed.h264ProfileIdc === null ||
    (parsed.h264ProfileIdc !== 110 && parsed.h264ProfileIdc !== 122 && parsed.h264ProfileIdc !== 244);
  const stereoSafe = parsed.audioChannels === null || parsed.audioChannels <= 2;

  const notes: string[] = [];
  if (moovOffset === null) notes.push("MP4 moov metadata box was not found in the inspected bounds.");
  else if (!isFaststart) notes.push("Non-faststart MP4 (moov appears after mdat).");
  if (moovTruncated) notes.push("MP4 moov box exceeded the inspected sample window.");
  if (hasUnsafeVideo) notes.push(`Unsupported video codec in stsd: ${uniqueVideo.join(", ")}.`);
  else if (moovOffset !== null && !hasH264) notes.push("MP4 does not declare an H.264 video track.");
  if (!bitDepthSafe) notes.push(`H.264 profile ${parsed.h264ProfileIdc} (10-bit/4:2:2/4:4:4) is not universally browser-safe.`);
  if (hasUnsafeAudio) notes.push(`Unsupported audio codec in stsd: ${uniqueAudio.join(", ")}.`);
  else if (moovOffset !== null && uniqueAudio.length > 0 && !hasAac) notes.push("MP4 audio track is not AAC (mp4a).");
  if (!stereoSafe) notes.push(`Multi-channel audio (${parsed.audioChannels}ch) requires stereo downmix.`);

  const isBrowserSafe =
    moovOffset !== null &&
    !moovTruncated &&
    isFaststart &&
    hasH264 &&
    hasAac &&
    !hasUnsafeVideo &&
    !hasUnsafeAudio &&
    bitDepthSafe &&
    stereoSafe;
  if (isBrowserSafe) notes.push("MP4 box preflight confirmed faststart 8-bit H.264 and stereo AAC.");

  return {
    audioChannels: parsed.audioChannels,
    audioCodecs: uniqueAudio,
    container: "mp4",
    h264ProfileIdc: parsed.h264ProfileIdc,
    isBrowserSafe,
    isFaststart,
    mdatOffset,
    moovFound: moovOffset !== null,
    moovOffset,
    notes,
    videoCodecs: uniqueVideo,
  };
}

function findMoovBoxInTail(tailBytes: Uint8Array, tailStart: number, fileSize: number) {
  for (let i = 0; i <= tailBytes.length - 16; i += 1) {
    if (tailBytes[i + 4] !== 0x6d || tailBytes[i + 5] !== 0x6f || tailBytes[i + 6] !== 0x6f || tailBytes[i + 7] !== 0x76) {
      continue;
    }
    const header = readBoxHeader(tailBytes, i, tailBytes.length, fileSize - tailStart);
    if (!header || header.boxSize < 16) continue;
    const childEnd = Math.min(tailBytes.length, i + header.boxSize);
    if (header.contentStart + 8 > childEnd) continue;
    const firstChild = readBoxHeader(tailBytes, header.contentStart, childEnd);
    if (!firstChild || !PLAUSIBLE_MOOV_CHILD_TYPES.has(firstChild.type)) continue;
    return {
      contentStart: header.contentStart,
      end: childEnd,
      fileOffset: tailStart + i,
      truncated: i + header.boxSize > tailBytes.length,
    };
  }
  return null;
}

function parseMoovBox(buf: Uint8Array, start: number, end: number) {
  const videoCodecs: string[] = [];
  const audioCodecs: string[] = [];
  let h264ProfileIdc: number | null = null;
  let audioChannels: number | null = null;

  walkContainerPath(buf, start, end, ["trak", "mdia", "minf", "stbl", "stsd"], (stsd) => {
    const parsed = parseStsdBox(buf, stsd.contentStart, stsd.boxEnd);
    videoCodecs.push(...parsed.videoCodecs);
    audioCodecs.push(...parsed.audioCodecs);
    if (parsed.h264ProfileIdc !== null) h264ProfileIdc = parsed.h264ProfileIdc;
    if (parsed.audioChannels !== null) {
      audioChannels = audioChannels === null ? parsed.audioChannels : Math.max(audioChannels, parsed.audioChannels);
    }
  });

  return { audioChannels, audioCodecs, h264ProfileIdc, videoCodecs };
}

function walkContainerPath(
  buf: Uint8Array,
  start: number,
  end: number,
  pathTypes: string[],
  onLeaf: (box: BoxHeader) => void,
) {
  if (pathTypes.length === 0) return;
  const [targetType, ...rest] = pathTypes;
  walkBoxes(buf, start, end, (box) => {
    if (box.type !== targetType) return;
    if (rest.length === 0) onLeaf(box);
    else walkContainerPath(buf, box.contentStart, box.boxEnd, rest, onLeaf);
  });
}

function parseStsdBox(buf: Uint8Array, start: number, end: number) {
  const videoCodecs: string[] = [];
  const audioCodecs: string[] = [];
  let h264ProfileIdc: number | null = null;
  let audioChannels: number | null = null;
  if (start + 8 > end) return { audioChannels, audioCodecs, h264ProfileIdc, videoCodecs };

  const entryCount = Math.min(16, readUint32BE(buf, start + 4));
  let offset = start + 8;

  for (let index = 0; index < entryCount && offset + 8 <= end; index += 1) {
    const entry = readBoxHeader(buf, offset, end);
    if (!entry) break;
    const codec = entry.type.toLowerCase();

    if (codec === "avc1" || codec === "avc2" || codec === "avc3" || codec === "avc4" || UNSAFE_VIDEO_CODECS.has(codec)) {
      videoCodecs.push(codec);
      if (codec.startsWith("avc")) {
        const avcProfile = readAvcProfileIdc(buf, entry.contentStart + 78, entry.boxEnd);
        if (avcProfile !== null) h264ProfileIdc = avcProfile;
      }
    } else if (codec === "mp4a" || UNSAFE_AUDIO_CODECS.has(codec)) {
      audioCodecs.push(codec);
      if (codec === "mp4a") {
        const channels = readMp4aChannels(buf, entry.contentStart, entry.boxEnd);
        if (channels !== null) audioChannels = audioChannels === null ? channels : Math.max(audioChannels, channels);
      }
    }
    offset += entry.boxSize;
  }
  return { audioChannels, audioCodecs, h264ProfileIdc, videoCodecs };
}

function readAvcProfileIdc(buf: Uint8Array, start: number, end: number) {
  let profileIdc: number | null = null;
  if (start < 0 || start >= end) return null;
  walkBoxes(buf, start, end, (child) => {
    if (child.type === "avcC" && child.contentStart + 2 <= child.boxEnd) {
      profileIdc = buf[child.contentStart + 1];
    }
  });
  return profileIdc;
}

function readMp4aChannels(buf: Uint8Array, contentStart: number, boxEnd: number) {
  if (contentStart + 28 > boxEnd) return null;
  const version = readUint16BE(buf, contentStart + 8);
  let channelCount = readUint16BE(buf, contentStart + 16);
  let childStart = contentStart + 28;
  if (version === 1) childStart = contentStart + 44;
  else if (version === 2 && contentStart + 64 <= boxEnd) {
    channelCount = readUint32BE(buf, contentStart + 32);
    childStart = contentStart + 64;
  }

  let esdsChannels: number | null = null;
  if (childStart < boxEnd) {
    walkBoxes(buf, childStart, boxEnd, (child) => {
      if (child.type === "esds") esdsChannels = readEsdsAudioChannels(buf, child.contentStart, child.boxEnd);
    });
  }
  if (esdsChannels !== null) return Math.max(channelCount, esdsChannels);
  return channelCount > 0 ? channelCount : null;
}

function readEsdsAudioChannels(buf: Uint8Array, start: number, end: number) {
  let offset = start + 4;
  if (offset >= end || buf[offset] !== 0x03) return null;
  const esLen = readDescriptorLength(buf, offset + 1, end);
  if (!esLen || esLen.nextOffset + 3 > end) return null;
  const flags = buf[esLen.nextOffset + 2];
  offset = esLen.nextOffset + 3;
  if (flags & 0x80) offset += 2;
  if (flags & 0x40) {
    if (offset >= end) return null;
    offset += 1 + buf[offset];
  }
  if (flags & 0x20) offset += 2;
  if (offset >= end || buf[offset] !== 0x04) return null;
  const decLen = readDescriptorLength(buf, offset + 1, end);
  if (!decLen) return null;
  offset = decLen.nextOffset + 13;
  if (offset >= end || buf[offset] !== 0x05) return null;
  const dsiLen = readDescriptorLength(buf, offset + 1, end);
  if (!dsiLen || dsiLen.nextOffset + 2 > end) return null;

  const b0 = buf[dsiLen.nextOffset];
  const b1 = buf[dsiLen.nextOffset + 1];
  const freqIndex = ((b0 & 0x07) << 1) | ((b1 & 0x80) >> 7);
  const channelConfig =
    freqIndex === 0x0f
      ? dsiLen.nextOffset + 5 <= end
        ? (buf[dsiLen.nextOffset + 4] >> 3) & 0x0f
        : 0
      : (b1 >> 3) & 0x0f;

  if (channelConfig === 7) return 8;
  return channelConfig > 0 ? channelConfig : null;
}

function readDescriptorLength(buf: Uint8Array, start: number, end: number) {
  let length = 0;
  let offset = start;
  for (let count = 0; count < 4 && offset < end; count += 1) {
    const byte = buf[offset++];
    length = (length << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { length, nextOffset: offset };
  }
  return null;
}

function walkBoxes(buf: Uint8Array, start: number, end: number, visitor: (box: BoxHeader) => void) {
  for (let offset = start; offset + 8 <= end; ) {
    const header = readBoxHeader(buf, offset, end);
    if (!header) break;
    visitor(header);
    const next = offset + header.boxSize;
    if (!Number.isSafeInteger(next) || next <= offset) break;
    offset = next;
  }
}

function readBoxHeader(buf: Uint8Array, offset: number, limit: number, eofSize?: number): BoxHeader | null {
  if (offset + 8 > limit) return null;
  const size32 = readUint32BE(buf, offset);
  const type = String.fromCharCode(buf[offset + 4], buf[offset + 5], buf[offset + 6], buf[offset + 7]);
  let headerSize = 8;
  let boxSize = size32;

  if (size32 === 1) {
    if (offset + 16 > limit) return null;
    headerSize = 16;
    boxSize = readUint32BE(buf, offset + 8) * 2 ** 32 + readUint32BE(buf, offset + 12);
  } else if (size32 === 0) {
    boxSize = (eofSize ?? limit) - offset;
  }
  if (!Number.isSafeInteger(boxSize) || boxSize < headerSize) return null;
  return { boxEnd: Math.min(limit, offset + boxSize), boxSize, contentStart: offset + headerSize, headerSize, type };
}

function readUint16BE(buf: Uint8Array, offset: number) {
  return (buf[offset] << 8) | buf[offset + 1];
}

function readUint32BE(buf: Uint8Array, offset: number) {
  return ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
}
