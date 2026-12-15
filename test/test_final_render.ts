import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithAbortSignal } from "../src/command_signal.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { runCommand } from "../src/run_command.js";
import { makeCaptionsFor } from "../src/steps/captions_step.js";
import { type FinalRenderProgress, isFinalRenderRunning, renderFinalVersion } from "../src/steps/final_render_step.js";
import { makeEditedVideo, type VideoStepResult } from "../src/steps/video_step.js";
import { saveCatchLineFix, TextFixError } from "../src/text_fixes.js";

vi.mock("../src/steps/video_step.js", () => ({ makeEditedVideo: vi.fn() }));
vi.mock("../src/steps/captions_step.js", () => ({ makeCaptionsFor: vi.fn() }));

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-final-render-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const tools = builtinToolkit(() => Promise.reject(new Error("no command should run")));
const inputPath = path.join(workDir, "talk.mp4");
const editedVideoPath = path.join(workDir, "talk.edited.mp4");
const target = { editedVideoPath, outputDir: workDir };
const videoResult: VideoStepResult = {
  edit: {
    plan: { keep: [], speechLevelDb: 0, thresholdDb: 0 },
    originalDuration_s: 0,
    timeline: { frameRate: { numerator: 25, denominator: 1 }, videoStart_s: 0, containerStart_s: 0, videoDuration_s: 0 },
    fillerCuts: [],
    frameRanges: [],
  },
  handEdits: { cuts: [], telops: [], corrections: [] },
  videoPath: editedVideoPath,
  transcriptPath: "",
  editsPath: "",
  telopsPath: "",
  editMapPath: "",
  droppedTelopMessages: [],
};
const captionsResult: Awaited<ReturnType<typeof makeCaptionsFor>> = {
  captions: { cues: [], telops: [], unchanged: 0, topics: [], reused: false },
  paths: { srtPath: "", videoPath: "", dataPath: "" },
};

const video = vi.mocked(makeEditedVideo);
const captions = vi.mocked(makeCaptionsFor);

beforeEach(() => {
  video.mockReset().mockResolvedValue(videoResult);
  captions.mockReset().mockResolvedValue(captionsResult);
});

const failureOf = async (work: () => Promise<unknown>): Promise<string> => {
  try {
    await work();
    return "resolved";
  } catch (error) {
    return error instanceof TextFixError ? `${error.reason}: ${error.message}` : String(error);
  }
};

// A video step that runs until the test fails it.
const pendingVideo = (): { promise: Promise<VideoStepResult>; fail: (error: Error) => void } => {
  const rejects: ((error: Error) => void)[] = [];
  const promise = new Promise<VideoStepResult>((_resolve, reject) => {
    rejects.push(reject);
  });
  return {
    promise,
    fail: (error) => {
      rejects.forEach((reject) => {
        reject(error);
      });
    },
  };
};

describe("renderFinalVersion", () => {
  it("renders the edited video, then its captions, reporting each step", async () => {
    const progress: FinalRenderProgress[] = [];
    const stylePath = path.join(workDir, "style.json");
    await expect(
      renderFinalVersion({ inputPath, outputDir: workDir, stylePath, rules: "film", onProgress: (event) => progress.push(event) }, tools),
    ).resolves.toEqual({ video: videoResult, captions: captionsResult });
    expect(video).toHaveBeenCalledWith({ inputPath, outputDir: workDir });
    expect(captions).toHaveBeenCalledWith({ inputPath: editedVideoPath, outputDir: workDir, stylePath, rules: "film" }, tools);
    expect(progress).toEqual([
      { step: "video", state: "started" },
      { step: "video", state: "done" },
      { step: "captions", state: "started" },
      { step: "captions", state: "done" },
    ]);
  });

  it("refuses text fixes and a second render while it runs, and allows them once it ends, even after a failure", async () => {
    writeFileSync(path.join(workDir, "talk.edited.thumbnail.json"), JSON.stringify({ catchLine: "前", moments_s: [1], madeFrom: "abc" }));
    const videoRender = pendingVideo();
    video.mockReturnValue(videoRender.promise);
    const render = renderFinalVersion({ inputPath, outputDir: workDir }, tools);
    await vi.waitFor(() => {
      expect(video).toHaveBeenCalled();
    });
    expect(isFinalRenderRunning(target)).toBe(true);
    await expect(failureOf(async () => saveCatchLineFix(target, { madeFrom: "abc", catchLine: "後" }))).resolves.toBe(
      `rendering: a final render of ${editedVideoPath} is running: save again when it is done`,
    );
    await expect(renderFinalVersion({ inputPath, outputDir: workDir }, tools)).rejects.toThrow(`a final render of ${editedVideoPath} is already running`);
    videoRender.fail(new Error("ffmpeg broke"));
    await expect(render).rejects.toThrow("ffmpeg broke");
    expect(captions).not.toHaveBeenCalled();
    expect(isFinalRenderRunning(target)).toBe(false);
    await expect(saveCatchLineFix(target, { madeFrom: "abc", catchLine: "後" })).resolves.toMatchObject({ saved: 'catch line "後"' });
  });

  it("waits for a text fix already being saved before it renders, so the render reads the fixed words", async () => {
    const planPath = path.join(workDir, "talk.edited.thumbnail.json");
    writeFileSync(planPath, JSON.stringify({ catchLine: "前", moments_s: [1], madeFrom: "abc" }));
    const seenByRender: unknown[] = [];
    video.mockImplementation(() => {
      seenByRender.push(JSON.parse(readFileSync(planPath, "utf8")));
      return Promise.resolve(videoResult);
    });
    const saving = saveCatchLineFix(target, { madeFrom: "abc", catchLine: "後" });
    const render = renderFinalVersion({ inputPath, outputDir: workDir }, tools);
    await expect(failureOf(async () => saveCatchLineFix(target, { madeFrom: "abc", catchLine: "次" }))).resolves.toMatch(/^rendering: /);
    await expect(saving).resolves.toMatchObject({ saved: 'catch line "後"' });
    await expect(render).resolves.toMatchObject({ video: videoResult });
    expect(seenByRender).toMatchObject([{ catchLine: "後", handFixed: true }]);
  });

  it("runs nothing when cancelled before it starts", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    await expect(renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal }, tools)).rejects.toThrow("cancelled");
    expect(video).not.toHaveBeenCalled();
  });

  it("does not start the captions when cancelled during the video, and reports the cancel rather than the step's error", async () => {
    const controller = new AbortController();
    const progress: FinalRenderProgress[] = [];
    video.mockImplementation(() => {
      controller.abort(new Error("cancelled"));
      return Promise.reject(new Error("ffmpeg was stopped"));
    });
    await expect(
      renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal, onProgress: (event) => progress.push(event) }, tools),
    ).rejects.toThrow("cancelled");
    expect(captions).not.toHaveBeenCalled();
    expect(progress).toEqual([{ step: "video", state: "started" }]);
    expect(isFinalRenderRunning(target)).toBe(false);
  });

  it.each([
    ["started", "video", 0],
    ["started", "captions", 1],
    ["done", "video", 1],
  ] as const)("sees a cancel made when %s is reported for the %s, before the next step runs", async (state, step, stepsRun) => {
    const controller = new AbortController();
    const onProgress = (event: FinalRenderProgress): void => {
      if (event.step === step && event.state === state) {
        controller.abort(new Error("cancelled"));
      }
    };
    await expect(renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal, onProgress }, tools)).rejects.toThrow("cancelled");
    expect(video.mock.calls.length + captions.mock.calls.length).toBe(stepsRun);
  });

  it("finishes when cancelled only after the captions are done, since the final version is then complete", async () => {
    const controller = new AbortController();
    const onProgress = (event: FinalRenderProgress): void => {
      if (event.step === "captions" && event.state === "done") {
        controller.abort(new Error("cancelled"));
      }
    };
    await expect(renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal, onProgress }, tools)).resolves.toEqual({
      video: videoResult,
      captions: captionsResult,
    });
  });

  it("keeps a step's result when its work finishes despite the cancel: the captions return the final version", async () => {
    const controller = new AbortController();
    captions.mockImplementation(() => {
      controller.abort(new Error("cancelled"));
      return Promise.resolve(captionsResult);
    });
    await expect(renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal }, tools)).resolves.toEqual({
      video: videoResult,
      captions: captionsResult,
    });
  });

  it("stops before the captions when the video finishes despite the cancel", async () => {
    const controller = new AbortController();
    video.mockImplementation(() => {
      controller.abort(new Error("cancelled"));
      return Promise.resolve(videoResult);
    });
    await expect(renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal }, tools)).rejects.toThrow("cancelled");
    expect(captions).not.toHaveBeenCalled();
  });

  it("stops a command the step is running when cancelled", async () => {
    const controller = new AbortController();
    video.mockImplementation(async () => {
      await runCommand(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
      return videoResult;
    });
    const render = renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal }, tools);
    await vi.waitFor(() => {
      expect(video).toHaveBeenCalled();
    });
    controller.abort(new Error("cancelled"));
    await expect(render).rejects.toThrow("cancelled");
  });
  it("stops a command the captions run through the toolkit, input and all, and releases the lock", async () => {
    const controller = new AbortController();
    captions.mockImplementation(async (_request, toolkit) => {
      await toolkit.run(process.execPath, ["-e", "process.stdin.resume(); setTimeout(() => {}, 60000)"], "prompt");
      return captionsResult;
    });
    const render = renderFinalVersion({ inputPath, outputDir: workDir, signal: controller.signal }, builtinToolkit(runCommand));
    await vi.waitFor(() => {
      expect(captions).toHaveBeenCalled();
    });
    controller.abort(new Error("cancelled"));
    await expect(render).rejects.toThrow("cancelled");
    expect(isFinalRenderRunning(target)).toBe(false);
  });
});

describe("runCommand under an abort signal", () => {
  it("stops the child when the signal aborts, and runs as before without one", async () => {
    const controller = new AbortController();
    const running = runWithAbortSignal(controller.signal, async () => runCommand(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]));
    controller.abort();
    await expect(running).rejects.toThrow(/failed: The operation was aborted/);
    await expect(runCommand(process.execPath, ["-e", "process.stdout.write('ok')"])).resolves.toBe("ok");
  });
});
