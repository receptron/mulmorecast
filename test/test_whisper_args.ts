import { describe, expect, it } from "vitest";
import { buildExtractAudioArgs, buildWhisperArgs, DEFAULT_WHISPER_OPTIONS, defaultInitialPrompt } from "../src/transcript/whisper_args.js";

describe("buildExtractAudioArgs", () => {
  it("extracts the first audio track as 16 kHz mono PCM on the video's clock", () => {
    const timeline = { frameRate: { numerator: 25, denominator: 1 }, videoStart_s: 0.5, containerStart_s: 0, videoDuration_s: 10 };
    const args = buildExtractAudioArgs("in.mp4", "work/a.wav", timeline);
    expect(args.join(" ")).toContain(
      "-i in.mp4 -map 0:a:0 -vn -af aresample=16000,aresample=16000:async=1:first_pts=8000,apad=whole_dur=10,asetpts=N/SR/TB,atrim=duration=10 -ac 1 -c:a pcm_s16le work/a.wav",
    );
  });
});

describe("buildWhisperArgs", () => {
  it("asks for word timestamps as JSON with the turbo model in Japanese by default", () => {
    const args = buildWhisperArgs("work/a.wav", "work", DEFAULT_WHISPER_OPTIONS);
    expect(args[0]).toBe("work/a.wav");
    expect(args.join(" ")).toContain("--model turbo --language ja --word_timestamps True --output_format json --output_dir work");
    expect(args).not.toContain("--initial_prompt");
    expect(args).not.toContain("--carry_initial_prompt");
  });

  it("passes an initial prompt as one argument", () => {
    const args = buildWhisperArgs("work/a.wav", "work", { ...DEFAULT_WHISPER_OPTIONS, initialPrompt: "えー、あのー" });
    expect(args.slice(-4)).toEqual(["--initial_prompt", "えー、あのー", "--carry_initial_prompt", "True"]);
  });
});

describe("defaultInitialPrompt", () => {
  it("gives Japanese a line of fillers", () => {
    expect(defaultInitialPrompt("ja")).toContain("あのー");
  });

  it.each(["en", "", "toString", "__proto__"])("gives no prompt for %j", (language) => {
    expect(defaultInitialPrompt(language)).toBeUndefined();
  });
});
