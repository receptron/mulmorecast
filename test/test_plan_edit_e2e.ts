import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import type { Transcript } from "../src/transcript/transcript.js";
import { editVideo, planEdit, renderPlan } from "../src/video/edit_video.js";
import type { TimeRange } from "../src/video/plan_cuts.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 120_000;
const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-plan-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// A tone with gaps of silence: two quiet cuts at fixed places.
const makeVideo = async (videoPath: string): Promise<void> => {
  const lavfi = (input: string): string[] => ["-f", "lavfi", "-i", input];
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y"],
    ...lavfi("sine=f=440:d=6"),
    ...lavfi("color=c=blue:s=160x120:r=30000/1001:d=6"),
    ...["-af", "volume='if(between(t,2,3.5)+between(t,4.5,5),0,1)':eval=frame", "-shortest", "-c:v", "libx264", "-c:a", "aac", videoPath],
  ]);
};

const filler: Transcript = {
  language: "ja",
  segments: [{ start_s: 0, end_s: 1, text: "えー", words: [{ text: "えー", start_s: 0.2, end_s: 0.9, probability: 1 }] }],
};
const keptFrames = (ranges: readonly { first: number; last: number }[]): number => ranges.reduce((sum, range) => sum + range.last - range.first + 1, 0);

const countVideoFrames = async (videoPath: string): Promise<number> =>
  Number(
    (
      await runCommand("ffprobe", [
        ...["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", videoPath],
      ])
    ).trim(),
  );

const HAND_CUTS: readonly (readonly TimeRange[])[] = [[], [{ start_s: 0.5, end_s: 1.5 }]];

describe.skipIf(!ffmpegReady)("planEdit", () => {
  it(
    "decides exactly what editVideo renders, and renderPlan renders the same file from it",
    async () => {
      const videoPath = path.join(workDir, "talk.mp4");
      await makeVideo(videoPath);
      for (const transcript of [undefined, filler]) {
        for (const handCuts of HAND_CUTS) {
          const planned = await planEdit(videoPath, undefined, transcript, handCuts);
          const outputPath = path.join(workDir, "edited.mp4");
          rmSync(outputPath, { force: true });
          expect(await editVideo(videoPath, outputPath, undefined, transcript, handCuts)).toEqual(planned);
          const renderedLater = path.join(workDir, "rendered-later.mp4");
          await renderPlan(videoPath, renderedLater, planned);
          expect(readFileSync(renderedLater).equals(readFileSync(outputPath))).toBe(true);
        }
      }
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders the plan it is handed, not one decided again",
    async () => {
      const videoPath = path.join(workDir, "talk3.mp4");
      await makeVideo(videoPath);
      const planned = await planEdit(videoPath);
      expect(planned.frameRanges.length).toBeGreaterThan(1);
      const narrowed = { ...planned, frameRanges: planned.frameRanges.slice(0, -1) };
      const outputPath = path.join(workDir, "narrowed.mp4");
      await renderPlan(videoPath, outputPath, narrowed);
      expect(await countVideoFrames(outputPath)).toBe(keptFrames(narrowed.frameRanges));
      expect(keptFrames(narrowed.frameRanges)).toBeLessThan(keptFrames(planned.frameRanges));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "takes the hand cuts out of what it keeps, and refuses when nothing is left",
    async () => {
      const videoPath = path.join(workDir, "talk2.mp4");
      await makeVideo(videoPath);
      const whole = await planEdit(videoPath);
      const cut = await planEdit(videoPath, undefined, undefined, [{ start_s: 0.5, end_s: 1.5 }]);
      expect(keptFrames(cut.frameRanges)).toBeLessThan(keptFrames(whole.frameRanges));
      await expect(planEdit(videoPath, undefined, undefined, [{ start_s: 0, end_s: 99 }])).rejects.toThrow("every part would be cut");
    },
    E2E_TIMEOUT_MS,
  );
});
