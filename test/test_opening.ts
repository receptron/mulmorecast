import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hostPathStyle, quoteFilterPath } from "../src/captions/burn_args.js";
import { DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { burnIn, DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import { buildOpeningBurnArgs, openingPixelFormat, type OpeningRender } from "../src/captions/opening_args.js";
import { buildOpeningPage, imageDataUrl } from "../src/captions/opening_page.js";
import { renderPagesInBrowser, type RenderPages } from "../src/captions/render_pages.js";
import { DEFAULT_CAPTION_STYLE, DEFAULT_OPENING, type OpeningStyle, parseCaptionStyle } from "../src/captions/style.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { browserReady } from "./browser_ready.js";
import { libassReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 180_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-opening-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const OPENING: OpeningStyle = { ...DEFAULT_OPENING, title: "題名", subtitle: "副題" };
const SIZE = { width: 1280, height: 720 };

describe("opening in the caption style", () => {
  it("is absent by default", () => {
    expect(DEFAULT_CAPTION_STYLE.opening).toBeUndefined();
    expect(parseCaptionStyle("{}").opening).toBeUndefined();
  });

  it("takes the defaults for what it leaves out, and finds the picture next to the style file", () => {
    expect(parseCaptionStyle(JSON.stringify({ opening: { title: " 題名 " } })).opening).toEqual({ ...DEFAULT_OPENING, title: "題名" });
    const opening = parseCaptionStyle(JSON.stringify({ opening: { title: "題名", image: "pics/back.JPG", duration_s: 4, fade_s: 1 } }), "styles").opening;
    expect(opening?.image).toBe(path.join("styles", "pics", "back.JPG"));
    expect([opening?.duration_s, opening?.fade_s]).toEqual([4, 1]);
  });

  it.each([
    [{ opening: "題名" }, "opening must be an object"],
    [{ opening: {} }, "opening.title must be some text"],
    [{ opening: { title: "  " } }, "opening.title must be some text"],
    [{ opening: { title: 3 } }, "opening.title must be text"],
    [{ opening: { title: "t", subtitle: 3 } }, "opening.subtitle must be text"],
    [{ opening: { title: "t", fade_s: 0 } }, "opening.fade_s must be above 0 and below opening.duration_s (3), got 0"],
    [{ opening: { title: "t", duration_s: 1, fade_s: 1 } }, "opening.fade_s must be above 0 and below opening.duration_s (1), got 1"],
    [{ opening: { title: "t", duration_s: -1 } }, "opening.duration_s must be a number of 0 or more"],
    [{ opening: { title: "t", image: "back.gif" } }, 'opening.image must be a .png, .jpg, .jpeg file, got "back.gif"'],
    [{ opening: { title: "t", background: "black" } }, "opening.background must be a colour"],
    [{ opening: { title: "t", font: "A;B" } }, "opening.font must not contain"],
    [{ opening: { title: "t", music: "x.mp3" } }, "opening.music is not one of"],
  ])("refuses %j", (json, message) => {
    expect(() => parseCaptionStyle(JSON.stringify(json))).toThrow(message);
  });
});

describe("the opening page", () => {
  it("shows the title, the accent line and the subtitle, escaped, on the background colour", () => {
    const page = buildOpeningPage({ ...OPENING, title: "A & <B>", subtitle: "一行目\n二行目" }, [], SIZE, undefined);
    expect(page).toContain('<div class="title">A &amp; &lt;B&gt;</div>');
    expect(page).toContain('<div class="accent"></div><div class="subtitle">一行目<br>二行目</div>');
    expect(page).toContain(`background:${DEFAULT_OPENING.background}`);
    expect(page).toContain(`font-family:"${DEFAULT_OPENING.font}"`);
  });

  it("leaves out the accent and subtitle when there is no subtitle, and lays a picture under a shade", () => {
    const page = buildOpeningPage({ ...OPENING, subtitle: "" }, [{ family: "Mine", file: "/f/Mine.ttf" }], SIZE, "data:image/png;base64,AA==");
    expect(page).not.toContain('subtitle">');
    expect(page).not.toContain('class="accent"');
    expect(page).toContain('url("data:image/png;base64,AA==") center/cover no-repeat');
    expect(page).toContain('@font-face{font-family:"Mine"');
  });

  it("turns a picture into a data URL of its type", () => {
    expect(imageDataUrl("a/b.JPG", new Uint8Array([1, 2, 3]))).toBe("data:image/jpeg;base64,AQID");
    expect(imageDataUrl("b.png", new Uint8Array([0]))).toBe("data:image/png;base64,AA==");
  });
});

describe("buildOpeningBurnArgs", () => {
  const render: OpeningRender = {
    inputPath: "in.mp4",
    ass: { assPath: "/w/c.ass" },
    telopConcatPath: undefined,
    openingImagePath: "/w/page-0.png",
    duration_s: 3,
    fade_s: 0.5,
    frameRate: { numerator: 30000, denominator: 1001 },
    size: SIZE,
    hasAudio: true,
    outputPath: "out.mp4",
  };
  const graphOf = (args: readonly string[]): string => args.at(args.indexOf("-filter_complex") + 1) ?? "";

  it("loops the opening picture for its duration at the video's frame rate, then crossfades and delays the sound", () => {
    const args = buildOpeningBurnArgs(render, "posix");
    expect(args.slice(args.indexOf("-loop"), args.indexOf("-loop") + 8)).toEqual([
      "-loop",
      "1",
      "-framerate",
      "30000/1001",
      "-t",
      "3.000",
      "-i",
      "/w/page-0.png",
    ]);
    expect(graphOf(args).split(";")).toEqual([
      "[0:v:0]ass=filename='/w/c.ass',format=yuv420p[v]",
      "[v]setpts=PTS-STARTPTS,fps=30000/1001,settb=AVTB,setsar=1[m]",
      "[1:v]scale=1280:720,setsar=1,fps=30000/1001,format=yuv420p,settb=AVTB[o]",
      "[o][m]xfade=transition=fade:duration=0.500:offset=2.500[out]",
      "[0:a:0]asetpts=PTS-STARTPTS,adelay=delays=2500:all=1[a]",
    ]);
    expect(args).toEqual(expect.arrayContaining(["-map", "[out]", "[a]", "aac"]));
  });

  it("lays the HTML telop layer over the captions and takes the opening as the third input", () => {
    const args = buildOpeningBurnArgs({ ...render, telopConcatPath: "/w/t.ffconcat", ass: { assPath: "/w/c.ass", fontsDir: "/w/fonts" } }, "posix");
    expect(args.slice(args.indexOf("concat") - 1, args.indexOf("concat") + 5)).toEqual(["-f", "concat", "-safe", "0", "-i", "/w/t.ffconcat"]);
    const graph = graphOf(args);
    expect(graph).toContain(
      "[0:v:0]ass=filename='/w/c.ass':fontsdir='/w/fonts'[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=yuv420p[v]",
    );
    expect(graph).toContain("[2:v]scale=");
  });

  it("keeps an odd-sized frame in full chroma, as 4:2:0 needs an even width and height", () => {
    const args = buildOpeningBurnArgs({ ...render, size: { width: 1281, height: 720 } }, "posix");
    expect(graphOf(args)).toContain(",format=yuv444p[v]");
    expect(graphOf(args)).toContain("format=yuv444p,settb=AVTB[o]");
    expect(args.at(args.indexOf("-pix_fmt") + 1)).toBe("yuv444p");
  });

  it.each([
    [1280, 720, "yuv420p"],
    [1281, 720, "yuv444p"],
    [1280, 721, "yuv444p"],
    [1, 1, "yuv444p"],
    [2, 2, "yuv420p"],
  ])("picks %ix%i → %s", (width, height, expected) => {
    expect(openingPixelFormat({ width, height })).toBe(expected);
  });

  it("makes a silent video without a sound graph", () => {
    const args = buildOpeningBurnArgs({ ...render, hasAudio: false }, "posix");
    expect(graphOf(args)).not.toContain("[0:a:0]");
    expect(args).toContain("-an");
    expect(args).not.toContain("aac");
  });
});

describe("burnIn with an opening, before rendering", () => {
  const probe = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "4", width: 1280, height: 720 }, { codec_type: "audio" }] });

  it.each([["ass"], ["html"]] as const)("renders the opening first (%s telops) and joins it in one ffmpeg pass", async (telopRenderer) => {
    const ffmpegCalls: string[][] = [];
    const run: CommandRunner = (command, args) => {
      if (command === "ffmpeg") {
        ffmpegCalls.push([...args]);
      }
      return Promise.resolve(command === "ffprobe" ? probe : "");
    };
    const rendered: string[][] = [];
    const renderPages: RenderPages = (pages, _size, outputDir) => {
      rendered.push([...pages]);
      return Promise.resolve(pages.map((_page, index) => path.join(outputDir, `page-${String(index)}.png`)));
    };
    const style = { ...DEFAULT_CAPTION_STYLE, telopRenderer, opening: OPENING, htmlTelop: { ...DEFAULT_CAPTION_STYLE.htmlTelop, entrance_s: 0 } };
    const job = {
      inputPath: "talk.mp4",
      outputPath: "out.mp4",
      cues: [],
      telops: [{ start_s: 1, text: "見出し" }],
      topics: [],
      style,
      rules: DEFAULT_CAPTION_RULES,
    };
    await burnIn(job, run, renderPages);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.[0]).toBe(buildOpeningPage(OPENING, [], SIZE, undefined));
    expect(rendered[0]).toHaveLength(telopRenderer === "html" ? 3 : 1);
    expect(ffmpegCalls).toHaveLength(1);
    const args = ffmpegCalls[0] ?? [];
    const graph = args.at(args.indexOf("-filter_complex") + 1) ?? "";
    expect(graph).toContain("xfade=transition=fade:duration=0.500:offset=2.500");
    expect(graph.includes("overlay")).toBe(telopRenderer === "html");
  });

  it("refuses a missing opening picture before asking the text model", async () => {
    const noCommands: CommandRunner = (command) => Promise.reject(new Error(`${command} must not run`));
    const style = { ...DEFAULT_CAPTION_STYLE, opening: { ...OPENING, image: path.join(workDir, "gone.png") } };
    await expect(
      makeCaptions("talk.mp4", "t.json", { srtPath: "a", videoPath: "b", dataPath: "c" }, { ...DEFAULT_CAPTION_OPTIONS, style }, builtinToolkit(noCommands)),
    ).rejects.toThrow(`cannot read the opening image ${path.join(workDir, "gone.png")}`);
  });
});

// One measurement from the first frame at time_s: the picture's average brightness or the sound's RMS level in dB.
const measureAt = async (graph: string, tag: string): Promise<number> => {
  const out = await runCommand("ffprobe", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    graph,
    "-show_entries",
    `frame_tags=${tag}`,
    "-read_intervals",
    "%+#1",
    "-of",
    "csv=p=0",
  ]);
  const first = out.trim().split("\n")[0] ?? "";
  return first === "-inf" ? Number.NEGATIVE_INFINITY : Number(first);
};

const brightness = async (videoPath: string, time_s: number): Promise<number> =>
  measureAt(`movie=${quoteFilterPath(videoPath, hostPathStyle())},trim=start=${String(time_s)},signalstats`, "lavfi.signalstats.YAVG");

const loudness_db = async (videoPath: string, time_s: number): Promise<number> =>
  measureAt(`amovie=${quoteFilterPath(videoPath, hostPathStyle())},atrim=start=${String(time_s)},astats=metadata=1:reset=1`, "lavfi.astats.Overall.RMS_level");

// Stands in for the browser: each page becomes a flat grey picture, so the timing checks need only ffmpeg.
const renderGreyPages: RenderPages = async (pages, size, outputDir) =>
  Promise.all(
    pages.map(async (_page, index) => {
      const imagePath = path.join(outputDir, `grey-${String(index)}.png`);
      const colour = `color=c=#808080:s=${String(size.width)}x${String(size.height)}`;
      await runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", colour, "-frames:v", "1", imagePath]);
      return imagePath;
    }),
  );

// One second of black, then two of white, with a tone throughout: the switch shows where the talk's clock is.
const makeTalk = async (name: string, size: string, pixelFormat: string): Promise<string> => {
  const inputPath = path.join(workDir, name);
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=${size}:r=25:d=1`],
    ...["-f", "lavfi", "-i", `color=c=white:s=${size}:r=25:d=2`, "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=3"],
    ...["-filter_complex", "[0][1]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", pixelFormat, "-c:a", "aac", inputPath],
  ]);
  return inputPath;
};

const OPENED = { ...OPENING, duration_s: 2, fade_s: 0.5, background: "#808080" };
const LEAD_S = OPENED.duration_s - OPENED.fade_s;
const TALK_S = 3;

const burnOpening = async (inputPath: string, outputPath: string, renderPages: RenderPages): Promise<void> => {
  const style = { ...DEFAULT_CAPTION_STYLE, opening: OPENED };
  await burnIn({ inputPath, outputPath, cues: [], telops: [], topics: [], style, rules: DEFAULT_CAPTION_RULES }, runCommand, renderPages);
};

const expectLengthenedByLead = async (outputPath: string): Promise<void> => {
  const durations = (await runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=duration", "-of", "csv=p=0", outputPath]))
    .trim()
    .split("\n")
    .map(Number);
  durations.forEach((duration_s) => {
    expect(Math.abs(duration_s - (LEAD_S + TALK_S))).toBeLessThan(0.05);
  });
};

describe.skipIf(!libassReady)("an opening, end to end (needs ffmpeg 7+ with libass)", () => {
  it(
    "starts the talk's picture and sound together after the opening, and lengthens the video by the opening less the fade",
    async () => {
      const outputPath = path.join(workDir, "opened.mp4");
      await burnOpening(await makeTalk("talk.mp4", "320x180", "yuv420p"), outputPath, renderGreyPages);
      await expectLengthenedByLead(outputPath);
      expect(await loudness_db(outputPath, LEAD_S - 0.3)).toBeLessThan(-60);
      expect(await loudness_db(outputPath, LEAD_S + 0.3)).toBeGreaterThan(-30);
      expect(await brightness(outputPath, LEAD_S + 0.9)).toBeLessThan(40);
      expect(await brightness(outputPath, LEAD_S + 1.1)).toBeGreaterThan(200);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps an odd-sized video's size, which 4:2:0 cannot encode",
    async () => {
      const outputPath = path.join(workDir, "odd-opened.mp4");
      await burnOpening(await makeTalk("odd.mp4", "321x181", "yuv444p"), outputPath, renderGreyPages);
      await expectLengthenedByLead(outputPath);
      const video = await runCommand("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
        outputPath,
      ]);
      expect(video.trim()).toBe("321,181");
    },
    E2E_TIMEOUT_MS,
  );
});

describe.skipIf(!libassReady || !browserReady)("an opening drawn by the browser (needs ffmpeg 7+ with libass and Playwright's browser)", () => {
  it(
    "renders the title page and joins it to the talk",
    async () => {
      const outputPath = path.join(workDir, "browser-opened.mp4");
      await burnOpening(await makeTalk("browser-talk.mp4", "320x180", "yuv420p"), outputPath, renderPagesInBrowser);
      await expectLengthenedByLead(outputPath);
    },
    E2E_TIMEOUT_MS,
  );
});
