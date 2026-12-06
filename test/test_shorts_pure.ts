import { describe, expect, it } from "vitest";
import { parseCaptionsData, serializeCaptions } from "../src/captions/captions_file.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildShortClipPath } from "../src/outputs.js";
import { CLIP_LEAD_S, CLIP_TAIL_S, planClips, type ShortClip } from "../src/shorts/clip_plan.js";
import { buildShortArgs } from "../src/shorts/short_args.js";
import { buildShortAss, cuesInClip, DEFAULT_SHORT_LAYOUT } from "../src/shorts/short_subtitles.js";
import { buildShortsPrompt, DEFAULT_SHORT_LIMITS, parseShortsReply, type ShortPick } from "../src/shorts/shorts_prompt.js";
import { listedClipFiles, serializeShortsList } from "../src/shorts/shorts_list.js";
import { faceCentre, verticalCrop } from "../src/shorts/vertical_crop.js";
import type { Transcript } from "../src/transcript/transcript.js";

const segment = (start_s: number, end_s: number, text: string) => ({ start_s, end_s, text, words: [] });
// One line every ten seconds, each eight seconds of speech.
const transcript: Transcript = {
  language: "ja",
  segments: Array.from({ length: 30 }, (_unused, index) => segment(index * 10, index * 10 + 8, `${String(index)}行目`)),
};
const pick = (firstLine_s: number, lastLine_s: number, title = "見出し"): ShortPick => ({
  firstLine_s,
  lastLine_s,
  title,
  reason: "完結している",
  hook: "",
  keywords: [],
  topic: undefined,
});

describe("shorts prompt", () => {
  it("states the length range and title limit, and lists the timed lines", () => {
    const prompt = buildShortsPrompt(transcript);
    expect(prompt).toContain(`${String(DEFAULT_SHORT_LIMITS.minLength_s)}〜${String(DEFAULT_SHORT_LIMITS.maxLength_s)} 秒`);
    expect(prompt).toContain(`${String(DEFAULT_SHORT_LIMITS.maxTitleChars)} 文字以内`);
    expect(prompt).toContain("[0:10] 1行目");
  });

  it("reads the picks, skipping entries it cannot use", () => {
    const reply = `はい。${JSON.stringify({
      shorts: [
        { start: "0:10", end: "1:00", title: " 見出し  一 ", reason: "理由" },
        { start: "2:00", end: "1:00", title: "逆" },
        { start: "x", end: "1:00", title: "時刻なし" },
        { start: "0:10", end: "0:20", title: "" },
        "文字列",
        { start: "3:00", end: "3:50", title: "理由なし" },
      ],
    })}`;
    expect(parseShortsReply(reply)).toEqual({
      picks: [
        { firstLine_s: 10, lastLine_s: 60, title: "見出し 一", reason: "理由", hook: "", keywords: [], topic: undefined },
        { firstLine_s: 180, lastLine_s: 230, title: "理由なし", reason: "", hook: "", keywords: [], topic: undefined },
      ],
      unreadable: 4,
    });
  });

  it("fails without a shorts list", () => {
    expect(() => parseShortsReply("ありません")).toThrow("no {");
    expect(() => parseShortsReply('{"shorts": "none"}')).toThrow("no {");
  });
});

describe("planClips", () => {
  it("snaps to the lines, pads into the pauses and keeps the title, reason, hook, keywords and topic", () => {
    const plan = planClips([{ ...pick(11, 59), hook: "一言", keywords: ["NTT"], topic: 0 }], transcript, DEFAULT_SHORT_LIMITS);
    expect(plan.rejected).toEqual([]);
    expect(plan.clips).toEqual([
      { start_s: 10 - CLIP_LEAD_S, end_s: 68 + CLIP_TAIL_S, title: "見出し", reason: "完結している", hook: "一言", keywords: ["NTT"], topic: 0 },
    ]);
  });

  it("never pads past the middle of a short pause", () => {
    const tight: Transcript = { language: "ja", segments: [segment(0, 9.9, "前"), segment(10, 50, "本題"), segment(50.2, 55, "後")] };
    expect(planClips([pick(10, 10)], tight, DEFAULT_SHORT_LIMITS).clips.map((clip) => [clip.start_s, clip.end_s])).toEqual([[9.95, 50.1]]);
  });

  it("uses word times over segment times", () => {
    const worded: Transcript = {
      language: "ja",
      segments: [
        {
          start_s: 0,
          end_s: 60,
          text: "話",
          words: [
            { start_s: 2, end_s: 3, text: "話", probability: 1 },
            { start_s: 40, end_s: 45, text: "す", probability: 1 },
          ],
        },
      ],
    };
    expect(planClips([pick(0, 0)], worded, DEFAULT_SHORT_LIMITS).clips.map((clip) => [clip.start_s, clip.end_s])).toEqual([
      [2 - CLIP_LEAD_S, 45 + CLIP_TAIL_S],
    ]);
  });

  it("ignores a word Whisper stamped far ahead when placing the end", () => {
    const word = (text: string, start_s: number, end_s: number) => ({ start_s, end_s, text, probability: 1 });
    const stray: Transcript = {
      language: "ja",
      segments: [
        { start_s: 0, end_s: 75, text: "本題", words: [word("本", 0, 1), word("題", 40, 41), word("うん", 74, 75)] },
        { start_s: 42, end_s: 50, text: "次", words: [word("次", 42, 43)] },
      ],
    };
    expect(planClips([pick(0, 0)], stray, DEFAULT_SHORT_LIMITS).clips.map((clip) => clip.end_s)).toEqual([41 + CLIP_TAIL_S]);
  });

  it("rejects clips outside the length range, with long titles, or overlapping an earlier one, in time order", () => {
    const plan = planClips(
      [pick(200, 260), pick(0, 10), pick(0, 200), pick(30, 80, "あ".repeat(21)), pick(40, 90), pick(70, 120)],
      transcript,
      DEFAULT_SHORT_LIMITS,
    );
    expect(plan.clips.map((clip) => Math.round(clip.start_s))).toEqual([40, 200]);
    expect(plan.rejected.map((entry) => entry.why)).toEqual([
      expect.stringContaining("outside 30-90s"),
      expect.stringContaining("outside 30-90s"),
      "title longer than 20 characters",
      "overlaps the clip before it",
    ]);
  });

  it("rejects everything when there is no speech", () => {
    expect(planClips([pick(0, 60)], { language: "ja", segments: [segment(0, 1, "")] }, DEFAULT_SHORT_LIMITS).rejected).toHaveLength(1);
  });

  it("keeps clips in order, apart, within the range and inside the speech (generated)", () => {
    const random = seeded(22);
    Array.from({ length: 1000 }).forEach(() => {
      const picks = Array.from({ length: Math.floor(random() * 8) }, () => {
        const first = Math.floor(random() * 300);
        return pick(first, first + Math.floor(random() * 150));
      });
      const plan = planClips(picks, transcript, DEFAULT_SHORT_LIMITS);
      expect(plan.clips.length + plan.rejected.length).toBe(picks.length);
      plan.clips.forEach((clip, index) => {
        expect(clip.end_s - clip.start_s).toBeGreaterThanOrEqual(DEFAULT_SHORT_LIMITS.minLength_s);
        expect(clip.end_s - clip.start_s).toBeLessThanOrEqual(DEFAULT_SHORT_LIMITS.maxLength_s);
        expect(clip.start_s).toBeGreaterThanOrEqual(plan.clips[index - 1]?.end_s ?? 0);
      });
    });
  });
});

describe("vertical crop", () => {
  const box = (left: number, width = 0.1) => ({ left, top: 0.2, width, height: 0.2 });

  it("takes the median face centre, or the middle without faces", () => {
    expect(faceCentre([])).toBe(0.5);
    expect(faceCentre([box(0.6), box(0.1), box(0.65)])).toBeCloseTo(0.65);
    expect(faceCentre([box(0.2), box(0.4)])).toBeCloseTo(0.35);
  });

  it("slides the tallest 9:16 window to the face, inside the frame, on even pixels", () => {
    const size = { width: 1920, height: 1080 };
    expect(verticalCrop(size, 0.5)).toEqual({ left: 656, top: 0, width: 606, height: 1080 });
    expect(verticalCrop(size, 0)).toEqual({ left: 0, top: 0, width: 606, height: 1080 });
    expect(verticalCrop(size, 1)).toEqual({ left: 1314, top: 0, width: 606, height: 1080 });
  });

  it("crops the height of a frame already narrower than 9:16", () => {
    expect(verticalCrop({ width: 720, height: 1600 }, 0.5)).toEqual({ left: 0, top: 160, width: 720, height: 1280 });
  });
});

describe("short subtitles and render arguments", () => {
  const clip: ShortClip = { start_s: 100, end_s: 160, title: "ソフト市場はしいたけより小さい", reason: "", hook: "", keywords: [], topic: undefined };
  const cues = [
    { start_s: 95, end_s: 101, text: "前から続く" },
    { start_s: 120, end_s: 125, text: "中の字幕", speaker: "host" as const },
    { start_s: 159, end_s: 170, text: "終わりをまたぐ" },
    { start_s: 170, end_s: 171, text: "外" },
  ];

  it("moves captions onto the clip's clock and cuts them at its edges", () => {
    expect(cuesInClip(cues, clip)).toEqual([
      { start_s: 0, end_s: 1, text: "前から続く" },
      { start_s: 20, end_s: 25, text: "中の字幕", speaker: "host" },
      { start_s: 59, end_s: 60, text: "終わりをまたぐ" },
    ]);
  });

  it("draws a vertical canvas with the title for the whole clip and the speaker-coloured captions", () => {
    const ass = buildShortAss(clip, { cues, telops: [], topics: [] }, DEFAULT_CAPTION_STYLE);
    expect(ass).toContain("PlayResX: 1080\nPlayResY: 1920");
    expect(ass).toContain(`Dialogue: 0,0:00:00.00,0:01:00.00,Title,,0,0,0,,ソフト市場は\\Nしいたけより小さい`);
    expect(ass).toContain("Dialogue: 0,0:00:20.00,0:00:25.00,Caption-host,");
    expect(ass).toContain(`,${String(DEFAULT_SHORT_LAYOUT.captionMargin)},1`);
    expect(ass).not.toContain("外");
  });

  it("seeks before the input, crops, scales to 1080x1920, burns the ASS and fades the audio edges", () => {
    const args = buildShortArgs(
      {
        inputPath: "in.mp4",
        clip,
        crop: { left: 656, top: 0, width: 606, height: 1080 },
        ass: { assPath: "/work/a.ass" },
        outputPath: "out.mp4",
        hasAudio: true,
      },
      "posix",
    );
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-i") + 2)).toEqual(["-ss", "100.000", "-t", "60.000", "-i", "in.mp4"]);
    const graph = args.at(args.indexOf("-filter_complex") + 1);
    expect(graph).toBe(
      "[0:v:0]crop=606:1080:656:0,scale=1080:1920,setsar=1,ass=filename='/work/a.ass'[v];[0:a:0]afade=t=in:d=0.050,afade=t=out:st=59.950:d=0.050[a]",
    );
    expect(args.at(-1)).toBe("out.mp4");
  });

  it("gives libass the style's fonts folder when there is one", () => {
    const ass = { assPath: "/work/a.ass", fontsDir: "/work/fonts" };
    const args = buildShortArgs(
      { inputPath: "in.mp4", clip, crop: { left: 0, top: 0, width: 606, height: 1080 }, ass, outputPath: "out.mp4", hasAudio: false },
      "posix",
    );
    expect(args.at(args.indexOf("-filter_complex") + 1)).toContain("ass=filename='/work/a.ass':fontsdir='/work/fonts'[v]");
  });

  it("builds a video-only graph for a video without sound", () => {
    const args = buildShortArgs(
      {
        inputPath: "in.mp4",
        clip,
        crop: { left: 0, top: 0, width: 606, height: 1080 },
        ass: { assPath: "/work/a.ass" },
        outputPath: "out.mp4",
        hasAudio: false,
      },
      "posix",
    );
    expect(args.at(args.indexOf("-filter_complex") + 1)).not.toContain("[0:a:0]");
    expect(args).toContain("-an");
    expect(args).not.toContain("[a]");
    expect(args).not.toContain("aac");
  });
});

describe("shorts files", () => {
  it("names numbered clips next to the list", () => {
    expect(buildShortClipPath("in/talk.edited.mp4", "out", 1)).toBe("out/talk.edited.short-01.mp4".replaceAll("/", pathSeparator()));
    expect(buildShortClipPath("talk.mp4", "out", 12)).toMatch(/talk\.short-12\.mp4$/u);
  });

  it("lists file names, times, titles and reasons", () => {
    const short = { start_s: 1.23456, end_s: 61, title: "題", reason: "理由", hook: "", keywords: [], topic: undefined, filePath: "/x/talk.short-01.mp4" };
    expect(JSON.parse(serializeShortsList([short]))).toEqual({
      shorts: [{ file: "talk.short-01.mp4", start_s: 1.235, end_s: 61, title: "題", hook: "", keywords: [], reason: "理由" }],
    });
  });

  it("reads the clip files a previous list names, never a path or another kind of file", () => {
    const list = JSON.stringify({
      shorts: [{ file: "talk.short-01.mp4" }, { file: "../x.short-02.mp4" }, { file: "/abs/talk.short-03.mp4" }, { file: "talk.mp4" }, { file: 3 }, "x"],
    });
    expect(listedClipFiles(list)).toEqual(["talk.short-01.mp4"]);
    expect(listedClipFiles("[]")).toEqual([]);
    expect(listedClipFiles("{ not json")).toEqual([]);
  });

  it("round-trips worded captions with speakers and rejects broken ones", () => {
    const cues = [
      { start_s: 0, end_s: 1, text: "あ", speaker: "guest" as const },
      { start_s: 1, end_s: 2, text: "い" },
    ];
    const telops = [{ start_s: 1, text: "強調" }];
    const topics = [{ start_s: 0, text: "話題" }];
    expect(parseCaptionsData(serializeCaptions({ cues, telops, topics }))).toEqual({ cues, telops, topics });
    expect(parseCaptionsData(JSON.stringify({ cues }))).toEqual({ cues, telops: [], topics: [] });
    expect(() => parseCaptionsData("[]")).toThrow('expected {"cues"');
    expect(() => parseCaptionsData('{"cues": [], "telops": {}}')).toThrow('expected {"telops"');
    expect(() => parseCaptionsData('{"cues": [], "telops": [{"start_s": 1, "text": " "}]}')).toThrow("telops[0]");
    expect(() => parseCaptionsData('{"cues": [], "topics": {}}')).toThrow('expected {"topics"');
    expect(() => parseCaptionsData('{"cues": [], "topics": [{"start_s": -1, "text": "x"}]}')).toThrow("topics[0]");
    expect(() => parseCaptionsData('{"cues": [{"start_s": 2, "end_s": 1, "text": "x"}]}')).toThrow("cues[0]");
    expect(() => parseCaptionsData('{"cues": [{"start_s": 0, "end_s": 1, "text": "x", "speaker": "narrator"}]}')).toThrow("cues[0]");
    expect(() => parseCaptionsData('{"cues": [{"start_s": -1, "end_s": 1, "text": "x"}]}')).toThrow("cues[0]");
  });
});

function pathSeparator(): string {
  return process.platform === "win32" ? "\\" : "/";
}

function seeded(seed: number): () => number {
  const state = { value: seed };
  return () => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state.value / 2_147_483_648;
  };
}
