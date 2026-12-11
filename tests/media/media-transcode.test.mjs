import assert from "node:assert/strict";
import test from "node:test";

import {
  buildBrowserMp4FfmpegArgs,
  isCompletedMediaFile,
  isHdrVideoStream,
  parseSeriesEpisodeMetadata,
} from "../../scripts/lib/media-transcode.mjs";

test("parseSeriesEpisodeMetadata cleans Arcane filenames and computes season/episode/sortIndex", () => {
  const parsed = parseSeriesEpisodeMetadata(
    "Arcane (2021) - S01E02 - Some Mysteries Are Better Left Unsolved (1080p BluRay x265 Ghost).mkv",
  );

  assert.equal(
    parsed.title,
    "Arcane S01E02 - Some Mysteries Are Better Left Unsolved",
  );
  assert.equal(parsed.seasonNumber, 1);
  assert.equal(parsed.episodeNumber, 2);
  assert.equal(parsed.sortIndex, 1002);
});

test("parseSeriesEpisodeMetadata cleans dotted scene filenames", () => {
  const parsed = parseSeriesEpisodeMetadata(
    "Show.Name.S02E10.1080p.WEB-DL.x265.10bit.EAC3-Group.mkv",
  );

  assert.equal(parsed.seasonNumber, 2);
  assert.equal(parsed.episodeNumber, 10);
  assert.equal(parsed.sortIndex, 2010);
  assert.match(parsed.title, /^Show Name S02E10/);
});

test("isCompletedMediaFile rejects incomplete downloads and non-video assets", () => {
  assert.equal(isCompletedMediaFile("Arcane - S01E01.mkv.fdmdownload"), false);
  assert.equal(isCompletedMediaFile("01 - Playground.flac"), false);
  assert.equal(isCompletedMediaFile("Cover.jpg"), false);
  assert.equal(isCompletedMediaFile("Arcane - S01E02.mkv"), true);
});

test("buildBrowserMp4FfmpegArgs outputs browser-safe H.264 + stereo 48kHz AAC + faststart", () => {
  const sdrArgs = buildBrowserMp4FfmpegArgs({
    inputPath: "input.mkv",
    outputPath: "output.mp4",
    probe: {
      streams: [
        {
          codec_type: "video",
          color_primaries: "bt709",
          color_transfer: "bt709",
          height: 816,
          index: 0,
          width: 1920,
        },
        {
          channels: 8,
          codec_name: "eac3",
          codec_type: "audio",
          index: 1,
          tags: { language: "eng" },
        },
      ],
      videoStream: {
        codec_type: "video",
        color_primaries: "bt709",
        color_transfer: "bt709",
        height: 816,
        index: 0,
        width: 1920,
      },
    },
  });

  const joinedSdr = sdrArgs.join(" ");
  assert.match(joinedSdr, /-c:v libx264/);
  assert.match(joinedSdr, /-pix_fmt yuv420p/);
  assert.match(joinedSdr, /-profile:v high/);
  assert.match(joinedSdr, /-level:v 4\.1/);
  assert.match(joinedSdr, /trunc\(min\(1920,iw\)\/2\)\*2/);
  assert.match(joinedSdr, /-c:a aac -ac 2 -ar 48000 -b:a 256k/);
  assert.match(joinedSdr, /-movflags \+faststart/);
  assert.doesNotMatch(joinedSdr, /tonemap=/);

  const hdrStream = {
    codec_type: "video",
    color_primaries: "bt2020",
    color_transfer: "smpte2084",
    height: 1080,
    index: 0,
    width: 1920,
  };
  assert.equal(isHdrVideoStream(hdrStream), true);

  const hdrArgs = buildBrowserMp4FfmpegArgs({
    inputPath: "hdr.mkv",
    outputPath: "output-hdr.mp4",
    probe: {
      streams: [hdrStream],
      videoStream: hdrStream,
    },
  });
  assert.match(hdrArgs.join(" "), /tonemap=tonemap=hable/);
});
