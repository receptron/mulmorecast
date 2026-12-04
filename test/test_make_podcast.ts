import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { makePodcast } from "../src/podcast/make_podcast.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";

const MIN_FFMPEG_MAJOR = 7;
const E2E_TIMEOUT_MS = 120_000;
// LAME pads the stream by up to a frame and a half; the decoder delay is trimmed by its header.
const MP3_DURATION_EPSILON_S = 0.06;
const LOUDNESS_TOLERANCE_LU = 1.5;
const MS_PER_S = 1000;

const ffmpegMajorVersion = async (): Promise<number> => {
  try {
    return Number(/ffmpeg version n?(\d+)/.exec(await runCommand("ffmpeg", ["-version"]))?.[1] ?? 0);
  } catch {
    return 0;
  }
};

const ffmpegReady = (await ffmpegMajorVersion()) >= MIN_FFMPEG_MAJOR;

// The video stops at 26 s; the podcast must still carry all of the audio.
const AUDIO_DURATION_S = 30;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-podcast-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const TRANSCRIPT = {
  language: "ja",
  segments: [
    { start_s: 0, end_s: 9, text: "はじめの話", words: [] },
    { start_s: 12.3, end_s: 20, text: "次の話", words: [] },
    { start_s: 24.6, end_s: 30, text: "最後の話", words: [] },
  ],
};

const OUTLINE_REPLY = JSON.stringify({
  title: "テスト番組",
  chapters: [
    { start: "0:00", title: "はじめ" },
    { start: "0:12", title: "なか" },
    { start: "0:25", title: "おわり" },
  ],
});

// Only Claude is faked; ffprobe and ffmpeg run for real.
const withFakeClaude = (prompts: string[]): CommandRunner => {
  return async (command, args, input) => {
    if (command === "claude") {
      prompts.push(input ?? "");
      return OUTLINE_REPLY;
    }
    return runCommand(command, args, input);
  };
};

interface ProbedChapter {
  start_time: string;
  end_time: string;
  tags?: { title?: string };
}

const probeChapters = async (filePath: string): Promise<{ duration_s: number; chapters: ProbedChapter[] }> => {
  const json: unknown = JSON.parse(await runCommand("ffprobe", ["-v", "error", "-show_chapters", "-show_entries", "format=duration", "-of", "json", filePath]));
  const record = typeof json === "object" && json !== null ? json : {};
  const format =
    "format" in record && typeof record.format === "object" && record.format !== null && "duration" in record.format
      ? Number(record.format.duration)
      : Number.NaN;
  const chapters =
    "chapters" in record && Array.isArray(record.chapters)
      ? record.chapters.filter((entry): entry is ProbedChapter => typeof entry === "object" && entry !== null && "start_time" in entry)
      : [];
  return { duration_s: format, chapters };
};

// ebur128 tags every frame with the integrated loudness so far; printed to stdout, the last value is the whole file's.
const integratedLoudness = async (filePath: string): Promise<number> => {
  const filters = "ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-";
  const stdout = await runCommand("ffmpeg", ["-hide_banner", "-nostats", "-loglevel", "error", "-i", filePath, "-af", filters, "-f", "null", "-"]);
  const lastValue = stdout
    .trim()
    .split(/\r?\n/u)
    .findLast((line) => line.startsWith("lavfi.r128.I="));
  return Number(lastValue?.slice("lavfi.r128.I=".length) ?? Number.NaN);
};

describe.skipIf(!ffmpegReady)("makePodcast end to end (needs ffmpeg 7+)", () => {
  it(
    "mixes jingles around the chapters Claude chose, at podcast loudness, with chapters in the file, keeping audio that outlasts the video",
    async () => {
      const inputPath = path.join(workDir, "talk.mp4");
      const transcriptPath = path.join(workDir, "talk.transcript.json");
      const outputPath = path.join(workDir, "out", "talk.podcast.mp3");
      await runCommand("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=25:d=26"],
        ...[
          "-f",
          "lavfi",
          "-i",
          `sine=frequency=330:sample_rate=48000:duration=${String(AUDIO_DURATION_S)}`,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          inputPath,
        ],
      ]);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
      const prompts: string[] = [];

      const { outline, layout } = await makePodcast(inputPath, transcriptPath, outputPath, { pause_s: 0.5, minChapter_s: 5 }, withFakeClaude(prompts));

      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("[0:12] 次の話");
      expect(outline.chapters.map((chapter) => chapter.start_s)).toEqual([0, 12.3, 24.6]);
      const speechEnds_s = layout.pieces.flatMap((piece) => (piece.kind === "speech" ? [piece.to_s] : []));
      expect(speechEnds_s.at(-1)).toBeCloseTo(AUDIO_DURATION_S, 1);
      const probed = await probeChapters(outputPath);
      expect(Math.abs(probed.duration_s - layout.duration_s)).toBeLessThanOrEqual(MP3_DURATION_EPSILON_S);
      expect(probed.chapters.map((chapter) => chapter.tags?.title)).toEqual(["はじめ", "なか", "おわり"]);
      expect(probed.chapters.map((chapter) => Math.round(Number(chapter.start_time) * MS_PER_S))).toEqual(
        layout.chapterMarks.map((mark) => Math.round(mark.start_s * MS_PER_S)),
      );
      expect(Math.abs((await integratedLoudness(outputPath)) - -16)).toBeLessThanOrEqual(LOUDNESS_TOLERANCE_LU);
    },
    E2E_TIMEOUT_MS,
  );
});

describe("makePodcast before mixing", () => {
  const probeJson = (withAudio: boolean): string =>
    JSON.stringify({
      streams: [
        { codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: "30" },
        ...(withAudio ? [{ codec_type: "audio", start_time: "0", duration: "30" }] : []),
      ],
      format: { duration: "30" },
    });

  const fakeRunner = (withAudio: boolean, calls: string[]): CommandRunner => {
    return (command) => {
      calls.push(command);
      return Promise.resolve(command === "ffprobe" ? probeJson(withAudio) : "");
    };
  };

  it("refuses a video without audio before asking Claude", async () => {
    const calls: string[] = [];
    const transcriptPath = path.join(workDir, "t1.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    await expect(makePodcast("silent.mp4", transcriptPath, path.join(workDir, "x.mp3"), undefined, fakeRunner(false, calls))).rejects.toThrow(/no audio track/);
    expect(calls).toEqual(["ffprobe"]);
  });

  it("refuses a transcript with no speech before asking Claude", async () => {
    const calls: string[] = [];
    const transcriptPath = path.join(workDir, "t2.json");
    writeFileSync(transcriptPath, JSON.stringify({ language: "ja", segments: [{ start_s: 0, end_s: 1, text: " ", words: [] }] }));
    await expect(makePodcast("talk.mp4", transcriptPath, path.join(workDir, "y.mp3"), undefined, fakeRunner(true, calls))).rejects.toThrow(/no speech/);
    expect(calls).toEqual(["ffprobe"]);
  });

  it("says to transcribe first when the transcript is missing", async () => {
    await expect(makePodcast("talk.mp4", path.join(workDir, "missing.json"), path.join(workDir, "z.mp3"), undefined, fakeRunner(true, []))).rejects.toThrow(
      /run "mulmorecast transcribe" first/,
    );
  });
});
