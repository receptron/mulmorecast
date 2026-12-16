import { parseCaptionsData } from "../src/captions/captions_file.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import { buildBurnArgs, quoteFilterPath } from "../src/captions/burn_args.js";
import { CAPTION_RULES, captionSize } from "../src/captions/caption_rules.js";
import { breakLines } from "../src/captions/line_breaks.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { libassReady } from "./ffmpeg_ready.js";
import { browserReady } from "./browser_ready.js";
import { parseCaptionStyle } from "../src/captions/style.js";
import type { RenderPages } from "../src/captions/render_pages.js";
import { buildTelopPage } from "../src/captions/telop_html.js";
import { ENTRANCE_FPS } from "../src/captions/telop_templates.js";

const E2E_TIMEOUT_MS = 120_000;
const DURATION_S = 8;
// A black frame's luma is 16; white caption text pushes the region's maximum far above it.
const BLACK_LUMA_MAX = 40;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-captions-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const word = (start_s: number, text: string) => ({ start_s, end_s: start_s + 0.4, text, probability: 0.9 });

const TRANSCRIPT = {
  language: "ja",
  segments: [
    { start_s: 0.5, end_s: 2.5, text: "今日は晴れ", words: [word(0.5, "今日"), word(0.9, "は"), word(1.3, "晴れ"), word(1.7, "です。")] },
    { start_s: 4, end_s: 6, text: "明日は雨", words: [word(4, "明日"), word(4.4, "は"), word(4.8, "雨"), word(5.2, "です。")] },
  ],
};

const REPLY = JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [{ id: 1, text: "天気の話" }] });
const TOPIC_REPLY = JSON.stringify({ topics: [{ start: "0:00", label: "天気" }] });

const withFakeClaude = (prompts: string[]): CommandRunner => {
  return async (command, args, input) => {
    if (command === "claude") {
      prompts.push(input ?? "");
      return (input ?? "").includes('{"topics"') ? TOPIC_REPLY : REPLY;
    }
    return runCommand(command, args, input);
  };
};

// start_s moves the file's timestamps, as a recording cut from a longer one may have.
const makeBlackVideo = async (outputPath: string, start_s = 0): Promise<void> => {
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=640x360:r=25:d=${String(DURATION_S)}`],
    ...["-f", "lavfi", "-i", `sine=frequency=330:sample_rate=48000:duration=${String(DURATION_S)}`],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-output_ts_offset", String(start_s), outputPath],
  ]);
};

// The highest value of one signal (Y: brightness, V: redness) in one band of the frame at a time.
const maxSignal = async (videoPath: string, time_s: number, band: "top" | "bottom", key: "YMAX" | "VMAX"): Promise<number> => {
  const crop = band === "top" ? "crop=iw:ih/4:0:0" : "crop=iw:ih/4:0:ih*3/4";
  const stdout = await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-ss", String(time_s), "-i", videoPath, "-frames:v", "1"],
    ...["-vf", `${crop},signalstats,metadata=mode=print:key=lavfi.signalstats.${key}:file=-`, "-f", "null", "-"],
  ]);
  const match = key === "YMAX" ? /lavfi\.signalstats\.YMAX=(\d+)/u.exec(stdout) : /lavfi\.signalstats\.VMAX=(\d+)/u.exec(stdout);
  return Number(match?.[1] ?? Number.NaN);
};

// The band holds text exactly when it is bright.
const maxLuma = async (videoPath: string, time_s: number, band: "top" | "bottom"): Promise<number> => maxSignal(videoPath, time_s, band, "YMAX");

const probeStreams = async (videoPath: string): Promise<string> =>
  runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name:format=duration", "-of", "json", videoPath]);

describe.skipIf(!libassReady)("makeCaptions end to end (needs ffmpeg 7+ with libass)", () => {
  it(
    "writes an SRT and burns captions and telops in where the words are spoken",
    async () => {
      const inputPath = path.join(workDir, "talk.mp4");
      const transcriptPath = path.join(workDir, "talk.transcript.json");
      const paths = {
        srtPath: path.join(workDir, "out", "talk.srt"),
        videoPath: path.join(workDir, "out", "talk.captioned.mp4"),
        dataPath: path.join(workDir, "out", "talk.captions.json"),
      };
      await makeBlackVideo(inputPath);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
      const prompts: string[] = [];

      const edit = await makeCaptions(
        inputPath,
        transcriptPath,
        paths,
        { ...DEFAULT_CAPTION_OPTIONS, cuesPerBatch: 1 },
        builtinToolkit(withFakeClaude(prompts)),
      );

      expect(prompts).toHaveLength(3);
      expect(edit.topics).toEqual([{ start_s: 0, text: "天気" }]);
      expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は晴れです", "今日は晴れです"]);
      const srt = readFileSync(paths.srtPath, "utf8");
      expect(srt).toContain("00:00:00,500 --> ");
      expect(srt).toContain("今日は晴れです");
      const { madeFrom, ...saved } = parseCaptionsData(readFileSync(paths.dataPath, "utf8"));
      expect(saved).toEqual({ cues: edit.cues, telops: edit.telops, topics: edit.topics, rules: "youtube", handTelops: [] });
      expect(madeFrom).toMatch(/^[0-9a-f]{64}$/u);
      expect(await maxLuma(paths.videoPath, 1.5, "bottom")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 1.5, "top")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 7.5, "bottom")).toBeLessThanOrEqual(BLACK_LUMA_MAX);
      const streams = await probeStreams(paths.videoPath);
      expect(streams).toContain('"codec_name": "aac"');
      expect(streams).toContain('"codec_type": "video"');
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "finds a subtitle file whose path has a colon, a quote and (on POSIX) a backslash in it",
    async () => {
      const inputPath = path.join(workDir, "plain.mp4");
      await makeBlackVideo(inputPath);
      const oddDir = path.join(workDir, process.platform === "win32" ? "it's odd" : "it's: odd\\dir");
      mkdirSync(oddDir, { recursive: true });
      const assPath = path.join(oddDir, "c.ass");
      writeFileSync(
        assPath,
        [
          "[Script Info]",
          "ScriptType: v4.00+",
          "PlayResX: 640",
          "PlayResY: 360",
          "",
          "[V4+ Styles]",
          "Format: Name, Fontname, Fontsize, PrimaryColour, Alignment, MarginV",
          "Style: Default,Arial,40,&H00FFFFFF,2,20",
          "",
          "[Events]",
          "Format: Layer, Start, End, Style, Text",
          "Dialogue: 0,0:00:00.00,0:00:08.00,Default,HELLO",
          "",
        ].join("\n"),
      );
      const outputPath = path.join(workDir, "odd.mp4");
      await runCommand("ffmpeg", buildBurnArgs(inputPath, { assPath }, outputPath));
      expect(await maxLuma(outputPath, 1, "bottom")).toBeGreaterThan(BLACK_LUMA_MAX);
    },
    E2E_TIMEOUT_MS,
  );
});

// Black and the yellow ASS telop stay below this V; the default magenta banner is far above it.
const NOT_MAGENTA_V_MAX = 170;
const HTML_STYLE = parseCaptionStyle(JSON.stringify({ telopRenderer: "html" }));
const STILL_HTML_STYLE = parseCaptionStyle(JSON.stringify({ telopRenderer: "html", htmlTelop: { entrance_s: 0 } }));

describe.skipIf(!libassReady || !browserReady)("makeCaptions with HTML telops, end to end (needs ffmpeg 7+ with libass and Playwright's browser)", () => {
  it.each([[0], [5]])(
    "lays the designed banner over the video only while the telop is on (input timestamps starting at %f s)",
    async (start_s) => {
      const name = `html${String(start_s)}`;
      const inputPath = path.join(workDir, `${name}.mp4`);
      const transcriptPath = path.join(workDir, `${name}.transcript.json`);
      const paths = {
        srtPath: path.join(workDir, "out", `${name}.srt`),
        videoPath: path.join(workDir, "out", `${name}.captioned.mp4`),
        dataPath: path.join(workDir, "out", `${name}.captions.json`),
      };
      await makeBlackVideo(inputPath, start_s);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));

      const edit = await makeCaptions(inputPath, transcriptPath, paths, { ...DEFAULT_CAPTION_OPTIONS, style: HTML_STYLE }, builtinToolkit(withFakeClaude([])));

      expect(edit.telops).toEqual([{ start_s: 0.5, text: "天気の話" }]);
      expect(await maxSignal(paths.videoPath, 0.2, "top", "VMAX")).toBeLessThan(NOT_MAGENTA_V_MAX);
      expect(await maxSignal(paths.videoPath, 2, "top", "VMAX")).toBeGreaterThan(NOT_MAGENTA_V_MAX);
      expect(await maxLuma(paths.videoPath, 2, "top")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 2, "bottom")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 6, "top")).toBeLessThanOrEqual(BLACK_LUMA_MAX);
      expect(await probeStreams(paths.videoPath)).toContain(`"duration": "${String(DURATION_S)}`);
    },
    E2E_TIMEOUT_MS,
  );
});

describe("makeCaptions with HTML telops, before rendering", () => {
  const captionHtml = async (name: string, handTelops: readonly { start_s: number; text: string }[], style = STILL_HTML_STYLE) => {
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const calls: { command: string; args: readonly string[]; concat?: string }[] = [];
    const run: CommandRunner = (command, args) => {
      const concatIndex = args.indexOf("concat");
      const concatPath = concatIndex < 0 ? undefined : args.at(concatIndex + 4);
      calls.push({ command, args, ...(concatPath === undefined ? {} : { concat: readFileSync(concatPath, "utf8") }) });
      if (command === "claude") {
        return Promise.resolve(REPLY);
      }
      return Promise.resolve(command === "ffprobe" ? '{"streams": [{"width": 1280, "height": 720}]}' : "");
    };
    const rendered: { pages: readonly string[]; size: unknown }[] = [];
    const renderPages: RenderPages = (pages, size, outputDir) => {
      rendered.push({ pages, size });
      return Promise.resolve(pages.map((_, index) => path.join(outputDir, `page-${String(index)}.png`)));
    };
    const paths = {
      srtPath: path.join(workDir, `${name}.srt`),
      videoPath: path.join(workDir, `${name}.mp4`),
      dataPath: path.join(workDir, `${name}.captions.json`),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, style, handTelops };
    await makeCaptions("talk.mp4", transcriptPath, paths, options, builtinToolkit(run), renderPages);
    return { calls, rendered };
  };

  it("renders a blank page and one page per telop at the video's size, then overlays them", async () => {
    const { calls, rendered } = await captionHtml("htmlfake", [{ start_s: 100, text: "手動" }]);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.size).toStrictEqual({ width: 1280, height: 720 });
    expect(rendered[0]?.pages).toHaveLength(3);
    expect(rendered[0]?.pages[0]).toContain("<body></body>");
    expect(rendered[0]?.pages[1]).toContain("天気の話");
    expect(rendered[0]?.pages[2]).toContain("手動");
    const ffmpeg = calls.find((call) => call.command === "ffmpeg");
    expect(ffmpeg?.args).toContain("-filter_complex");
    expect(ffmpeg?.concat?.split("\n").filter((line) => line.startsWith("duration"))).toEqual([
      "duration 0.500000",
      "duration 4.000000",
      "duration 95.500000",
      "duration 4.000000",
    ]);
  });

  it("renders each telop's entrance frames before its frame at rest, and times them in the layer", async () => {
    const { calls, rendered } = await captionHtml("htmlentrance", [], HTML_STYLE);
    const frameCount = Math.round(HTML_STYLE.htmlTelop.entrance_s * ENTRANCE_FPS);
    const pages = rendered[0]?.pages ?? [];
    expect(pages).toHaveLength(1 + frameCount);
    expect(pages.slice(1, -1).every((page) => page.includes("天気の話") && page.includes(".wrap{transform:translateX("))).toBe(true);
    expect(pages.at(-1)).toBe(buildTelopPage("天気の話", HTML_STYLE, { width: 1280, height: 720 }));
    const durations = calls
      .find((call) => call.command === "ffmpeg")
      ?.concat?.split("\n")
      .filter((line) => line.startsWith("duration"));
    expect(durations).toEqual([
      "duration 0.500000",
      ...Array.from({ length: frameCount - 1 }, () => "duration 0.040000"),
      `duration ${(HTML_STYLE.telopDuration_s - (frameCount - 1) / ENTRANCE_FPS).toFixed(6)}`,
    ]);
  });

  it("burns with libass alone and starts no browser when there are no telops", async () => {
    const transcriptPath = path.join(workDir, "htmlnone.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const commands: string[] = [];
    const run: CommandRunner = (command) => {
      commands.push(command);
      return Promise.resolve(command === "claude" ? JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [] }) : "");
    };
    const renderPages: RenderPages = () => Promise.reject(new Error("the browser should not start"));
    const paths = {
      srtPath: path.join(workDir, "htmlnone.srt"),
      videoPath: path.join(workDir, "htmlnone.mp4"),
      dataPath: path.join(workDir, "htmlnone.captions.json"),
    };
    await makeCaptions("talk.mp4", transcriptPath, paths, { ...DEFAULT_CAPTION_OPTIONS, style: HTML_STYLE }, builtinToolkit(run), renderPages);
    expect(commands.filter((command) => command !== "claude")).toEqual(["ffmpeg"]);
  });
});

describe("makeCaptions with hand telops", () => {
  const captionWith = async (name: string, handTelops: readonly { start_s: number; text: string }[]) => {
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const run: CommandRunner = (command) => Promise.resolve(command === "claude" ? REPLY : "");
    const paths = {
      srtPath: path.join(workDir, `${name}.srt`),
      videoPath: path.join(workDir, `${name}.mp4`),
      dataPath: path.join(workDir, `${name}.captions.json`),
    };
    return makeCaptions("talk.mp4", transcriptPath, paths, { ...DEFAULT_CAPTION_OPTIONS, handTelops }, builtinToolkit(run));
  };

  it("lets a hand telop replace a generated one nearby", async () => {
    const edit = await captionWith("handnear", [{ start_s: 3, text: "手動" }]);
    expect(edit.telops).toEqual([{ start_s: 3, text: "手動" }]);
  });

  it("keeps a generated telop far from every hand one", async () => {
    const edit = await captionWith("handfar", [{ start_s: 100, text: "手動" }]);
    expect(edit.telops.map((telop) => telop.text)).toEqual(["天気の話", "手動"]);
  });
});

describe("makeCaptions with broken word times", () => {
  it("numbers the prompt and the SRT without the dropped caption and maps the model's ids to what is left", async () => {
    const transcriptPath = path.join(workDir, "squeezed.json");
    const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
    const words = [word("既存のビジネスを壊す。", 1, 3), word("ソフトも含めて。", 3, 3), word("全然違う。", 3, 4)];
    writeFileSync(transcriptPath, JSON.stringify({ language: "ja", segments: [{ start_s: 1, end_s: 4, text: "x", words }] }));
    const prompts: string[] = [];
    const run: CommandRunner = (command, _args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve(JSON.stringify({ captions: [{ id: 2, text: "全然違うと思う" }], telops: [{ id: 2, text: "違う" }] }));
      }
      return Promise.resolve("");
    };
    const paths = {
      srtPath: path.join(workDir, "squeezed.srt"),
      videoPath: path.join(workDir, "squeezed.mp4"),
      dataPath: path.join(workDir, "squeezed.captions.json"),
    };
    const edit = await makeCaptions("talk.mp4", transcriptPath, paths, DEFAULT_CAPTION_OPTIONS, builtinToolkit(run));
    expect(prompts.join("\n")).not.toContain("ソフトも含めて");
    expect(prompts.join("\n")).not.toContain("[3]");
    expect(edit.cues.map((cue) => cue.text)).toEqual(["既存のビジネスを壊す", "全然違うと思う"]);
    expect(edit.telops).toEqual([{ start_s: 3, text: "違う" }]);
    const srt = readFileSync(paths.srtPath, "utf8");
    expect(srt.split("\n").filter((line) => /^\d+$/u.test(line))).toEqual(["1", "2"]);
  });
});

describe("makeCaptions before rendering", () => {
  const refuses = async (name: string, segment: unknown, message: RegExp): Promise<void> => {
    const calls: string[] = [];
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify({ language: "ja", segments: [segment] }));
    const run: CommandRunner = (command) => {
      calls.push(command);
      return Promise.resolve("");
    };
    const paths = {
      srtPath: path.join(workDir, `${name}.srt`),
      videoPath: path.join(workDir, `${name}.mp4`),
      dataPath: path.join(workDir, `${name}.captions.json`),
    };
    await expect(makeCaptions("talk.mp4", transcriptPath, paths, undefined, builtinToolkit(run))).rejects.toThrow(message);
    expect(calls).toEqual([]);
  };

  it("refuses a transcript whose speech has no word timings before asking Claude", async () => {
    await refuses("textonly", { start_s: 0, end_s: 1, text: "話した", words: [] }, /no word timings/);
  });

  it("refuses a transcript with no speech before asking Claude", async () => {
    await refuses("silent", { start_s: 0, end_s: 1, text: " ", words: [] }, /no speech/);
  });
});

// The reverse of quoteFilterPath: drop the outer quotes, then the quote-in-quotes form, then the option escapes.
const unquoteFilterPath = (quoted: string): string =>
  quoted
    .slice(1, -1)
    .replaceAll(String.raw`'\''`, "'")
    .replaceAll(/\\(.)/gu, "$1");

describe("makeCaptions topic labels", () => {
  const ASS_FILTER_PREFIX = "ass=filename=";
  const assPathIn = (args: readonly string[]): string | undefined => {
    const filter = args.at(args.indexOf("-vf") + 1);
    return filter?.startsWith(ASS_FILTER_PREFIX) === true ? unquoteFilterPath(filter.slice(ASS_FILTER_PREFIX.length)) : undefined;
  };

  it("reads back the path buildBurnArgs quoted, on either path style", () => {
    expect(unquoteFilterPath(quoteFilterPath("C:\\Users\\RUNNER~1\\Temp\\x\\captions.ass", "windows"))).toBe("C:/Users/RUNNER~1/Temp/x/captions.ass");
    expect(unquoteFilterPath(quoteFilterPath("/work/it's: odd\\dir/c.ass", "posix"))).toBe("/work/it's: odd\\dir/c.ass");
  });

  const captionWithTopics = async (
    name: string,
    topicReply: string,
    style = DEFAULT_CAPTION_OPTIONS.style,
    rules = DEFAULT_CAPTION_OPTIONS.rules,
    transcript: unknown = TRANSCRIPT,
    captionReply = REPLY,
  ) => {
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify(transcript));
    const prompts: string[] = [];
    const burnedAss: string[] = [];
    const run: CommandRunner = (command, args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve((input ?? "").includes('{"topics"') ? topicReply : captionReply);
      }
      const assPath = assPathIn(args);
      if (assPath !== undefined) {
        burnedAss.push(readFileSync(assPath, "utf8"));
      }
      return Promise.resolve("");
    };
    const warnings: string[] = [];
    const paths = {
      srtPath: path.join(workDir, `${name}.srt`),
      videoPath: path.join(workDir, `${name}.mp4`),
      dataPath: path.join(workDir, `${name}.captions.json`),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, style, rules, warn: (message: string) => warnings.push(message) };
    const edit = await makeCaptions("talk.mp4", transcriptPath, paths, options, builtinToolkit(run));
    return { edit, prompts, burnedAss, warnings, data: parseCaptionsData(readFileSync(paths.dataPath, "utf8")) };
  };

  it("keeps the labels in the captions data and burns them in", async () => {
    const result = await captionWithTopics("topics", JSON.stringify({ topics: [{ start: "0:00", label: "天気" }] }));
    expect(result.edit.topics).toEqual([{ start_s: 0, text: "天気" }]);
    expect(result.data.topics).toEqual([{ start_s: 0, text: "天気" }]);
    expect(result.burnedAss).toHaveLength(1);
    expect(result.burnedAss[0]).toContain(",Topic,,0,0,0,,{\\fad(300,0)}天気");
    expect(result.warnings).toEqual([]);
  });

  it("warns and goes on without labels when the model's reply has none usable", async () => {
    const result = await captionWithTopics("notopics", "sorry");
    expect(result.edit.topics).toEqual([]);
    expect(result.data.topics).toEqual([]);
    expect(result.warnings).toEqual(["no topic labels: the model returned no usable topic labels"]);
    expect(result.edit.cues.length).toBeGreaterThan(0);
  });

  it("words, saves and burns by the chosen caption rules", async () => {
    const result = await captionWithTopics("film", "sorry", DEFAULT_CAPTION_OPTIONS.style, CAPTION_RULES.film);
    expect(result.prompts[0]).toContain("1 秒に 4 文字");
    expect(result.prompts[0]).toMatch(/\[1\] 0:00 （最大 \d+ 文字） /u);
    expect(result.data.rules).toBe("film");
  });

  it("groups, wraps and sizes the captions by the chosen rules through to the files and the burn", async () => {
    // Nine unbroken four-character words: one cue under compact's two lines of 20, two under youtube's lines of 16.
    const spoken = ["経済成長", "技術革新", "市場拡大", "人材育成", "研究開発", "国際競争", "産業構造", "情報通信", "社会基盤"];
    const transcript = {
      language: "ja",
      segments: [
        {
          start_s: 0,
          end_s: 2.7,
          text: spoken.join(""),
          words: spoken.map((text, index) => ({ start_s: index * 0.3, end_s: (index + 1) * 0.3, text, probability: 0.9 })),
        },
      ],
    };
    const caption = spoken.join("");
    const captionReply = JSON.stringify({ captions: [{ id: 1, text: caption }], telops: [] });
    const result = await captionWithTopics("compact", "sorry", DEFAULT_CAPTION_OPTIONS.style, CAPTION_RULES.compact, transcript, captionReply);
    const compactLines = breakLines(caption, CAPTION_RULES.compact.maxLineChars);
    expect(compactLines).not.toEqual(breakLines(caption, CAPTION_RULES.youtube.maxLineChars));
    expect(result.prompts[0]).toContain("[1] ");
    expect(result.prompts[0]).not.toContain("[2] ");
    expect(result.edit.cues.map((entry) => entry.text)).toEqual([caption]);
    expect(readFileSync(path.join(workDir, "compact.srt"), "utf8")).toContain(compactLines.join("\n"));
    expect(result.burnedAss[0]).toContain(compactLines.join("\\N"));
    expect(result.burnedAss[0]).toContain(`Hiragino Sans,${String(captionSize(CAPTION_RULES.compact, DEFAULT_CAPTION_OPTIONS.style.caption.size))},`);
    expect(result.data.rules).toBe("compact");
  });

  it("captions the words as corrected in the edits file beside the transcript", async () => {
    writeFileSync(path.join(workDir, "fixed.edits.json"), JSON.stringify({ corrections: [{ from: "晴れ", to: "快晴" }] }));
    const result = await captionWithTopics("fixed.edited.transcript", "sorry");
    expect(result.prompts[0]).toContain("今日は快晴です");
    expect(result.prompts[0]).not.toContain("晴れ");
    expect(readFileSync(path.join(workDir, "fixed.edited.transcript.json"), "utf8")).toContain("晴れ");
  });

  it("does not ask for labels when showTopics is false", async () => {
    const result = await captionWithTopics("off", "unused", parseCaptionStyle(JSON.stringify({ showTopics: false })));
    expect(result.prompts.some((prompt) => prompt.includes('{"topics"'))).toBe(false);
    expect(result.data.topics).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
