import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const COMPLETED_VIDEO_EXTENSIONS = new Set([
  ".avi",
  ".m4v",
  ".mkv",
  ".mov",
  ".mp4",
  ".webm",
]);

const INCOMPLETE_SUFFIXES = [
  ".crdownload",
  ".fdmdownload",
  ".part",
  ".partial",
  ".tmp",
];

const RELEASE_PAREN_PATTERN =
  /\(\s*(?:19\d\d|20\d\d|\d{3,4}p|bluray|bdrip|webrip|web-dl|hdrip|x264|x265|h\.?264|h\.?265|hevc|10bit|8bit|aac|eac3|ac3|dts|dual|atmos|hdr)[^)]*\)/gi;

const RELEASE_TOKEN_PATTERN =
  /\b(?:2160p|1080p|720p|480p|bluray|bdrip|webrip|web-dl|hdrip|x264|x265|h\.?264|h\.?265|hevc|avc|10bit|8bit|eac3|ac3|dts(?:-hd)?|truehd|atmos|flac|aac(?:5\.1|2\.0)?|dual[- ]audio|hdr10\+?)\b/gi;

export function isCompletedMediaFile(filePath) {
  const lower = path.basename(filePath).toLowerCase();

  if (INCOMPLETE_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return false;
  }

  return COMPLETED_VIDEO_EXTENSIONS.has(path.extname(lower));
}

export function parseSeriesEpisodeMetadata(fileName) {
  const withoutExtension = fileName.replace(/\.[^/.]+$/, "");
  const episodeMatch = withoutExtension.match(/\bS(\d{1,2})E(\d{1,3})\b/i);
  const seasonNumber = episodeMatch ? Number(episodeMatch[1]) : null;
  const episodeNumber = episodeMatch ? Number(episodeMatch[2]) : null;
  const sortIndex =
    seasonNumber !== null && episodeNumber !== null
      ? seasonNumber * 1000 + episodeNumber
      : 0;

  let cleaned = withoutExtension
    .replace(/\[[^\]]*\]/g, " ")
    .replace(RELEASE_PAREN_PATTERN, " ");

  if (!cleaned.includes(" ") && (cleaned.match(/\./g) ?? []).length >= 2) {
    cleaned = cleaned.replace(/\./g, " ");
  }

  cleaned = cleaned
    .replace(/_/g, " ")
    .replace(RELEASE_TOKEN_PATTERN, " ")
    .replace(/\s*-\s*/g, " - ")
    .replace(/\s+/g, " ")
    .replace(/\s+-\s+(S\d{1,2}E\d{1,3}\b)/i, (_, tag) => ` ${tag.toUpperCase()}`)
    .replace(/(?:\s*-\s*)+$/g, "")
    .replace(/^(?:\s*-\s*)+/g, "")
    .trim()
    .slice(0, 160);

  return {
    episodeNumber,
    seasonNumber,
    sortIndex,
    title: cleaned || "Uploaded video",
  };
}

export function isHdrVideoStream(videoStream) {
  if (!videoStream) {
    return false;
  }

  const transfer = String(videoStream.color_transfer ?? "").toLowerCase();
  const primaries = String(videoStream.color_primaries ?? "").toLowerCase();

  return (
    transfer === "smpte2084" ||
    transfer === "arib-std-b67" ||
    primaries === "bt2020"
  );
}

export function selectAudioStream(
  streams,
  { preferredLang = "eng", streamIndex = null } = {},
) {
  const audioStreams = (streams ?? []).filter(
    (stream) => stream.codec_type === "audio",
  );

  if (audioStreams.length === 0) {
    return null;
  }

  if (streamIndex !== null && streamIndex !== undefined) {
    const explicit = audioStreams.find(
      (stream) => Number(stream.index) === Number(streamIndex),
    );

    if (!explicit) {
      throw new Error(`Requested audio stream index ${streamIndex} not found.`);
    }

    return { audioMapArg: `0:${explicit.index}`, stream: explicit };
  }

  const target = String(preferredLang || "eng").toLowerCase();
  const matched = audioStreams.find((stream) => {
    const lang = String(stream.tags?.language ?? "").toLowerCase();

    return lang === target || (target.length >= 2 && lang.startsWith(target.slice(0, 2)));
  });
  const chosen = matched ?? audioStreams[0];

  return { audioMapArg: `0:${chosen.index}`, stream: chosen };
}

export function computePosterTimestampSeconds(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return 5;
  }

  if (durationSeconds < 20) {
    return Math.max(1, Math.floor(durationSeconds * 0.4));
  }

  return Math.min(Math.max(Math.floor(durationSeconds * 0.12), 10), 180);
}

export function buildPosterFfmpegArgs({ durationSeconds, inputPath, outputPath }) {
  const timestamp = computePosterTimestampSeconds(durationSeconds);

  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(timestamp),
    "-i",
    inputPath,
    "-frames:v",
    "1",
    "-vf",
    "scale=1280:-2",
    "-q:v",
    "3",
    "-y",
    outputPath,
  ];
}

export function buildBrowserMp4FfmpegArgs({
  audioBitrate = "256k",
  audioLang = "eng",
  audioStreamIndex = null,
  burnSubtitle = null,
  crf = 20,
  inputPath,
  maxDurationSeconds = null,
  outputPath,
  preset = "medium",
  probe,
}) {
  const videoStream = probe?.videoStream ?? null;
  const selectedAudio = selectAudioStream(probe?.streams ?? [], {
    preferredLang: audioLang,
    streamIndex: audioStreamIndex,
  });
  const filters = [];

  if (isHdrVideoStream(videoStream)) {
    filters.push(
      "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p",
    );
  }

  filters.push("scale=w='trunc(min(1920,iw)/2)*2':h=-2,setsar=1");

  if (burnSubtitle !== null && burnSubtitle !== undefined) {
    filters.push(buildSubtitleFilter(inputPath, burnSubtitle, probe?.streams ?? []));
  }

  const args = [
    "-hide_banner",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
  ];

  if (selectedAudio) {
    args.push("-map", selectedAudio.audioMapArg);
  }

  args.push("-dn", "-sn", "-vf", filters.join(","));
  args.push(
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "high",
    "-level:v",
    "4.1",
    "-preset",
    String(preset),
    "-crf",
    String(crf),
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
  );

  if (selectedAudio) {
    args.push("-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", String(audioBitrate));
  }

  if (maxDurationSeconds !== null && maxDurationSeconds !== undefined) {
    args.push("-t", String(maxDurationSeconds));
  }

  args.push("-movflags", "+faststart", outputPath);

  return args;
}

function buildSubtitleFilter(inputPath, burnSubtitle, streams) {
  const subtitleStreams = streams.filter((s) => s.codec_type === "subtitle");

  if (typeof burnSubtitle === "number" || /^\d+$/.test(String(burnSubtitle))) {
    const streamIndex = Number(burnSubtitle);
    const ordinal = subtitleStreams.findIndex(
      (s) => Number(s.index) === streamIndex,
    );
    const target = ordinal >= 0 ? subtitleStreams[ordinal] : subtitleStreams[streamIndex];

    if (!target) {
      throw new Error(`Subtitle stream ${burnSubtitle} was not found.`);
    }

    if (target.codec_name === "hdmv_pgs_subtitle" || target.codec_name === "dvd_subtitle") {
      throw new Error(
        `Subtitle stream ${target.index} (${target.codec_name}) is a bitmap track; supply a text SRT/ASS stream or sidecar path.`,
      );
    }

    const subPos = subtitleStreams.indexOf(target);

    return `subtitles='${escapeFfmpegFilterPath(inputPath)}':si=${subPos}`;
  }

  return `subtitles='${escapeFfmpegFilterPath(String(burnSubtitle))}'`;
}

function escapeFfmpegFilterPath(filePath) {
  return filePath
    .replaceAll("\\", "/")
    .replaceAll(":", "\\:")
    .replaceAll("'", "\\'");
}

export async function probeMediaFile(inputPath) {
  const jsonText = await runCommandCapture("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration,size,bit_rate:stream=index,codec_type,codec_name,profile,pix_fmt,color_space,color_transfer,color_primaries,width,height,r_frame_rate,channels,channel_layout,sample_rate,bit_rate:stream_tags=language,title",
    "-of",
    "json",
    inputPath,
  ]);
  const parsed = JSON.parse(jsonText);
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video") ?? null;
  const audioStreams = streams.filter((s) => s.codec_type === "audio");
  const subtitleStreams = streams.filter((s) => s.codec_type === "subtitle");
  const rawDuration = Number(parsed.format?.duration);

  return {
    audioStreams,
    durationSeconds:
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : null,
    format: parsed.format ?? {},
    streams,
    subtitleStreams,
    videoStream,
  };
}

export async function readTopLevelMp4Faststart(filePath) {
  const handle = await fsp.open(filePath, "r");

  try {
    const stat = await handle.stat();
    const headerBuf = Buffer.allocUnsafe(16);
    let offset = 0;
    let moovOffset = null;
    let mdatOffset = null;

    for (let boxIndex = 0; boxIndex < 64 && offset + 8 <= stat.size; boxIndex += 1) {
      const { bytesRead } = await handle.read(
        headerBuf,
        0,
        Math.min(16, stat.size - offset),
        offset,
      );

      if (bytesRead < 8) {
        break;
      }

      const size32 = headerBuf.readUInt32BE(0);
      const type = headerBuf.toString("ascii", 4, 8);
      let boxSize = size32;

      if (size32 === 1) {
        if (bytesRead < 16) break;
        boxSize = Number(headerBuf.readBigUInt64BE(8));
      } else if (size32 === 0) {
        boxSize = stat.size - offset;
      }

      if (type === "moov" && moovOffset === null) {
        moovOffset = offset;
      } else if (type === "mdat" && mdatOffset === null) {
        mdatOffset = offset;
      }

      if (!Number.isSafeInteger(boxSize) || boxSize < 8) {
        break;
      }

      offset += boxSize;
    }

    return {
      isFaststart:
        moovOffset !== null && (mdatOffset === null || moovOffset < mdatOffset),
      mdatOffset,
      moovOffset,
    };
  } finally {
    await handle.close();
  }
}

export async function verifyTranscodedMp4(outputPath) {
  const [stat, probe, faststartInfo] = await Promise.all([
    fsp.stat(outputPath),
    probeMediaFile(outputPath),
    readTopLevelMp4Faststart(outputPath),
  ]);
  const video = probe.videoStream;
  const audio = probe.audioStreams[0] ?? null;

  if (!video) {
    throw new Error("Transcoded MP4 has no video stream.");
  }

  if (video.codec_name !== "h264") {
    throw new Error(`Expected h264 video codec, got ${video.codec_name}.`);
  }

  if (video.pix_fmt !== "yuv420p") {
    throw new Error(`Expected yuv420p pixel format, got ${video.pix_fmt}.`);
  }

  if (video.width % 2 !== 0 || video.height % 2 !== 0) {
    throw new Error(
      `Expected even video dimensions, got ${video.width}x${video.height}.`,
    );
  }

  if (!probe.durationSeconds || probe.durationSeconds <= 0) {
    throw new Error("Transcoded MP4 reported zero/missing duration.");
  }

  if (!faststartInfo.isFaststart) {
    throw new Error("Transcoded MP4 is not faststart (moov must precede mdat).");
  }

  if (audio) {
    if (audio.codec_name !== "aac") {
      throw new Error(`Expected aac audio codec, got ${audio.codec_name}.`);
    }

    if (audio.channels > 2) {
      throw new Error(`Expected stereo/mono audio (<=2ch), got ${audio.channels}ch.`);
    }

    if (Number(audio.sample_rate) !== 48000) {
      throw new Error(`Expected 48000 Hz audio sample rate, got ${audio.sample_rate}.`);
    }
  }

  return {
    audioChannels: audio?.channels ?? 0,
    audioCodec: audio?.codec_name ?? null,
    durationSeconds: probe.durationSeconds,
    faststart: true,
    fileSizeBytes: stat.size,
    height: video.height,
    sampleRate: audio ? Number(audio.sample_rate) : null,
    videoCodec: video.codec_name,
    width: video.width,
  };
}

export function runFfmpeg(args, { quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", args);
    let lastLine = "";

    ffmpeg.stderr.on("data", (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (!line.trim()) {
          continue;
        }

        lastLine = line;
        if (
          !quiet &&
          (line.includes("time=") ||
            line.includes("frame=") ||
            line.includes("speed="))
        ) {
          console.log(line.trim());
        }
      }
    });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(lastLine || `ffmpeg exited with code ${code}`));
    });
  });
}

function runCommandCapture(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
    });
  });
}
