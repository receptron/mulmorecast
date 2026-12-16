import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyCaptionFixes, captionsInputsFor, captionsSource, parseCaptionFixes } from "../src/captions/caption_fixes.js";
import { parseCaptionsData } from "../src/captions/captions_file.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import type { Toolkit } from "../src/providers/types.js";
import { buildCaptionPrompt, parseCaptionReply } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES, captionTextStyle, cueOptionsFor, findCaptionRules } from "../src/captions/caption_rules.js";
import { buildCues, DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { MIN_READABLE_S } from "../src/captions/cue_text.js";
import { boundaryAt } from "../src/captions/line_breaks.js";
import { withBoundaries } from "../src/captions/phrase_boundaries.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildAss } from "../src/captions/subtitle_files.js";
import { readCorrectedTranscript } from "../src/transcript/read_transcript.js";
import { dropStrayWords } from "../src/transcript/stray_words.js";
import type { Transcript } from "../src/transcript/transcript.js";
import { findFillerWordIndices, toTimedWords } from "../src/video/filler_words.js";
import { seededRandom } from "./seeded_random.js";

const phrase = CAPTION_RULES.phrase;
const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
const transcriptOf = (...words: ReturnType<typeof word>[]): Transcript => ({ language: "ja", segments: [{ start_s: 0, end_s: 100, text: "", words }] });
// Words at given times: ends_s lists every start and the last end, or spans_s gives each word's own span.
const wordsAt = (texts: readonly string[], ends_s: readonly number[], spans_s?: readonly (readonly [number, number])[]): Transcript =>
  transcriptOf(
    ...texts.map((text, index) => {
      const span = spans_s?.at(index) ?? [ends_s.at(index) ?? 0, ends_s.at(index + 1) ?? 0];
      return word(text, span[0], span[1]);
    }),
  );

// Words said one after another, each 0.3 s, with a pause of pause_s before the ones listed.
const spoken = (texts: readonly string[], pausesBefore: readonly number[] = [], pause_s = 0.3) =>
  texts.map((text, index) => {
    const start_s = index * 0.3 + pausesBefore.filter((pauseIndex) => pauseIndex <= index).length * pause_s;
    return word(text, start_s, start_s + 0.3);
  });
const phraseCues = (transcript: Transcript) => buildCues(transcript, cueOptionsFor(phrase)).map((cue) => cue.text);

describe("boundaryAt", () => {
  it.each([
    ["今日は天気", 3, "phrase"],
    ["中島さん", 1, "none"],
    ["二人から", 2, "particle"],
    ["Windows 95", 7, "none"],
  ])("classifies %j before character %d as %s", (text, index, expected) => {
    expect(boundaryAt(text, index)).toBe(expected);
  });
});

describe("phrase cues", () => {
  it("is found by name", () => {
    expect(findCaptionRules("phrase")).toBe(phrase);
  });

  it("does not end a caption inside a word where Whisper heard a pause", () => {
    const cues = phraseCues(transcriptOf(...spoken(["を添えて", "中", "島", "さんの方", "から", "お願いします"], [2])));
    expect(cues.some((text) => text.endsWith("中"))).toBe(false);
    expect(cues.join("").replaceAll(" ", "")).toBe("を添えて中島さんの方からお願いします");
  });

  it("keeps a particle after a pause with its word instead of leaving it alone", () => {
    const cues = phraseCues(transcriptOf(...spoken(["まず", "お", "二人", "から", "皆さん", "ご存知だと", "思うんですけども"], [3])));
    expect(cues).not.toContain("から");
    expect(cues.every((text) => Array.from(text).length >= DEFAULT_CUE_OPTIONS.minChars)).toBe(true);
  });

  it("fits one line and loses no words over a long run of speech", () => {
    const texts = Array.from({ length: 60 }, (_, index) => ["今日は", "新しい", "機能に", "ついて", "話します"][index % 5] ?? "");
    const cues = phraseCues(transcriptOf(...spoken(texts)));
    expect(cues.every((text) => Array.from(text).length <= phrase.maxLineChars)).toBe(true);
    expect(cues.join("").replaceAll(" ", "")).toBe(texts.join(""));
  });

  it("still cuts at a long silence", () => {
    expect(phraseCues(transcriptOf(word("今日", 0, 0.5), word("は", 2, 2.2)))).toEqual(["今日", "は"]);
  });

  it("leaves the default rules' cues unchanged", () => {
    expect(DEFAULT_CUE_OPTIONS.breaks).toBe("pause");
    expect(cueOptionsFor(CAPTION_RULES.youtube).breaks).toBe("pause");
  });
});

// Words said one after another, each step_s long, with 0.3 s of silence before the indices in pausesBefore.
const timed = (texts: readonly string[], step_s = 0.4, pausesBefore: readonly number[] = []): Transcript => {
  const words = texts.reduce<{ end_s: number; words: ReturnType<typeof word>[] }>(
    (state, text, index) => {
      const start_s = state.end_s + (pausesBefore.includes(index) ? 0.3 : 0);
      return { end_s: start_s + step_s, words: [...state.words, word(text, start_s, start_s + step_s)] };
    },
    { end_s: 0, words: [] },
  ).words;
  return transcriptOf(...words);
};

describe("phrase cues, exactly", () => {
  it.each<[string, Transcript, string[]]>([
    ["keeps a short first phrase rather than dropping its words", timed(["これはテストですので", "明日"], 0.25), ["これはテストですので明日"]],
    [
      "cuts a fast run where every part can be read",
      timed(["本日は皆様に", "東京大学", "大学院教授", "からお話を伺います"], 0.25),
      ["本日は皆様に東京大学", "大学院教授からお話を伺います"],
    ],
    ["keeps a particle after a pause with a word ending in kana", timed(["こちらの", "皆さん", "から"], 0.4, [2]), ["こちらの皆さんから"]],
    [
      "cuts a short phrase off rather than a particle",
      timed(["今日は", "京都大学大学院情報学研究科教授", "から"]),
      ["今日は", "京都大学大学院情報学研究科教授から"],
    ],
    [
      "writes a name Whisper paused inside without a space",
      timed(["を添えて", "中", "島", "さんの方", "から", "お願いします"], 0.3, [2]),
      ["を添えて中島さんの方からお願いします"],
    ],
    ["ends at a pause between phrases once six characters are held", timed(["今日は天気が", "明日は雨です"], 0.4, [1]), ["今日は天気が", "明日は雨です"]],
    ["ends at a phrase without a pause once ten characters are held", timed(["今日はかなりの", "天気で", "明日も"]), ["今日はかなりの天気で", "明日も"]],
    ["does not end at a phrase without a pause at nine characters", timed(["今日はすごく", "天気で", "明日も"]), ["今日はすごく天気で明日も"]],
    [
      "cuts where the part after the cut can still be read",
      wordsAt(["本日は皆様に", "東京大学", "大学院教授", "からお話を伺いますね"], [0, 0.5, 0.6, 0.75, 2]),
      ["本日は皆様に東京大学", "大学院教授からお話を伺いますね"],
    ],
    ...["だけ", "しか", "ほど", "とか", "か", "でも", "には"].map((particle): [string, Transcript, string[]] => [
      `keeps ${particle} with the word before it across a pause`,
      timed(["こちらの", "皆さん", particle], 0.4, [2]),
      [`こちらの皆さん${particle}`],
    ]),
    [
      "keeps a short phrase that has time until the next word",
      wordsAt(
        ["今日は", "京都大学大学院情報学研究科教授", "から"],
        [0, 0.25, 0.35, 2, 2.5],
        [
          [0, 0.25],
          [0.35, 2],
          [2, 2.5],
        ],
      ),
      ["今日は", "京都大学大学院情報学研究科教授から"],
    ],
  ])("%s", (_name, transcript, expected) => {
    expect(phraseCues(transcript)).toEqual(expected);
  });

  it("splits differently from the pause rules on the same words", () => {
    const transcript = timed(["を添えて", "中", "島", "さんの方", "から", "お願いします"], 0.3, [2]);
    expect(buildCues(transcript).map((cue) => cue.text)).not.toEqual(phraseCues(transcript));
  });
});

describe("phrase captions end to end", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-phrase-test-"));
  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  // The ASS this burn draws, named in its own filter and read while it runs, before its folder is removed.
  const burnedAss = (args: readonly string[]): string => {
    const filter = args.at(args.indexOf("-vf") + 1) ?? "";
    // The filter escapes "\\", ":" and "'" in the path (a Windows drive reads C\:/…); undone to open the file.
    const assPath = /ass=filename='([^']+)'/u.exec(filter)?.at(1)?.replaceAll(/\\(.)/gu, "$1");
    return assPath === undefined ? "" : readFileSync(assPath, "utf8");
  };

  it("asks once, for captions only, and burns plain captions with the hand telops", async () => {
    const transcriptPath = path.join(workDir, "talk.edited.transcript.json");
    const spoken = timed(["今日はかなりの", "天気で", "明日も"], 0.5);
    writeFileSync(
      transcriptPath,
      JSON.stringify({ ...spoken, segments: spoken.segments.map((segment) => ({ ...segment, text: "今日はかなりの天気で明日も" })) }),
    );
    const prompts: string[] = [];
    const asses: string[] = [];
    const tools: Toolkit = {
      run: (command, args) => {
        if (command === "ffmpeg" && args.includes("-vf")) {
          asses.push(burnedAss(args));
        }
        return Promise.resolve("");
      },
      text: {
        name: "fake",
        ask: (prompt) => {
          prompts.push(prompt);
          return Promise.resolve(JSON.stringify({ captions: [{ id: 1, text: "今日はいい天気です" }], telops: [{ id: 1, text: "天気" }] }));
        },
      },
      transcriber: { name: "none", transcribe: () => Promise.reject(new Error("not used")) },
    };
    const paths = {
      srtPath: path.join(workDir, "talk.srt"),
      videoPath: path.join(workDir, "talk.captioned.mp4"),
      dataPath: path.join(workDir, "talk.captions.json"),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, rules: phrase, handTelops: [{ start_s: 0, text: "手のテロップ" }], warn: () => undefined };
    const result = await makeCaptions("talk.edited.mp4", transcriptPath, paths, options, tools);
    const saved = parseCaptionsData(readFileSync(paths.dataPath, "utf8"));
    const transcriptRead = await readCorrectedTranscript(transcriptPath);
    const inputs = captionsInputsFor({
      rules: phrase,
      showTopics: options.style.showTopics,
      cuesPerBatch: options.cuesPerBatch,
      handTelops: options.handTelops,
    });
    expect(saved.rules).toBe("phrase");
    expect(inputs.showTopics).toBe(false);
    expect(saved.madeFrom).toBe(captionsSource(transcriptRead, inputs));
    expect(prompts).toHaveLength(1);
    expect(prompts.at(0)).toContain("[1] 0:00 今日はかなりの天気で\n[2] 0:01 明日も");
    expect(result.topics).toEqual([]);
    expect(result.telops).toEqual([{ start_s: 0, text: "手のテロップ" }]);
    const captionStyle = asses
      .at(0)
      ?.split("\n")
      .find((line) => line.startsWith("Style: Caption,"));
    expect(captionStyle?.split(",").slice(1, 3)).toEqual(["Hiragino Sans", String(Math.round(DEFAULT_CAPTION_STYLE.caption.size * 0.6))]);
    expect(captionStyle?.split(",").at(7)).toBe("0");
    expect(captionStyle?.split(",").at(16)).toBe("2");
  });
});

describe("hand fixes under phrase", () => {
  const transcript = timed(["今日は"]);
  const sourceWith = (rules: typeof phrase, showTopics: boolean): string =>
    captionsSource(transcript, captionsInputsFor({ rules, showTopics, cuesPerBatch: 120, handTelops: [] }));

  it("keeps the source when only the topic switch it ignores changes", () => {
    expect(sourceWith(phrase, false)).toBe(sourceWith(phrase, true));
    expect(sourceWith(CAPTION_RULES.youtube, false)).not.toBe(sourceWith(CAPTION_RULES.youtube, true));
  });

  it("refuses a page whose captions start at other times, even with as many lines", () => {
    const saved = {
      cues: [
        { start_s: 2, end_s: 3, text: "本題" },
        { start_s: 4, end_s: 5, text: "そうですね" },
      ],
      telops: [],
      topics: [],
      madeFrom: "abc",
    };
    const fix = { madeFrom: "abc", cues: ["本題", "そう"], telops: [], topics: [] };
    expect(() => applyCaptionFixes(saved, { ...fix, cueStarts_s: [0, 2] })).toThrow("reload the page");
    expect(applyCaptionFixes(saved, { ...fix, cueStarts_s: [2, 4] }).cues.map((cue) => cue.text)).toEqual(["本題", "そう"]);
    expect(applyCaptionFixes(saved, fix).cues).toHaveLength(2);
  });

  it("refuses a phrase save without starts, as read from the page's JSON", () => {
    const saved = parseCaptionsData(JSON.stringify({ cues: [{ start_s: 2, end_s: 3, text: "本題" }], rules: "phrase", madeFrom: "abc" }));
    const without = parseCaptionFixes(JSON.stringify({ madeFrom: "abc", cues: ["本題です"], telops: [] }));
    expect(() => applyCaptionFixes(saved, without)).toThrow("reload the page");
    const withStarts = parseCaptionFixes(JSON.stringify({ madeFrom: "abc", cueStarts_s: [2], cues: ["本題です"], telops: [] }));
    expect(applyCaptionFixes(saved, withStarts).cues.at(0)?.text).toBe("本題です");
    const otherStart = parseCaptionFixes(JSON.stringify({ madeFrom: "abc", cueStarts_s: [2.0000000000000004], cues: ["本題です"], telops: [] }));
    expect(() => applyCaptionFixes(saved, otherStart)).toThrow("reload the page");
  });

  it("reads no topic labels from a phrase file", () => {
    const topics = [{ start_s: 0, text: "話題" }];
    expect(parseCaptionsData(JSON.stringify({ cues: [], topics, rules: "phrase" })).topics).toEqual([]);
    expect(parseCaptionsData(JSON.stringify({ cues: [], topics, rules: "youtube" })).topics).toEqual(topics);
  });
});

describe("joining a caption the next would leave unread", () => {
  it("joins a long fast run with what follows instead of losing it", () => {
    const transcript = wordsAt(["東京大学大学院情報学研究科", "教授会", "研究者たち", "です"], [0, 0.1, 0.15, 1.5, 2]);
    // The fast run cannot be read on its own, so it stays with 研究者たち; the only readable cut left for room is before です.
    expect(phraseCues(transcript)).toEqual(["東京大学大学院情報学研究科教授会研究者たち", "です"]);
  });

  it("parts particles where the speaker paused, not inside the next phrase", () => {
    const transcript = wordsAt(
      ["お昼ご飯には", "からあげ", "をよく食べています"],
      [],
      [
        [0, 1],
        [1.3, 2],
        [2, 3],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["お昼ご飯には", "からあげをよく食べています"]);
  });

  it("prefers a short prefix at a pause to a full one that splits a particle from its word", () => {
    const transcript = wordsAt(
      ["お昼には", "からあげ", "をよく食べていますよね"],
      [],
      [
        [0, 1],
        [1.3, 2],
        [2, 3],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["お昼には", "からあげをよく食べていますよね"]);
  });

  it("keeps a particle with its word where cutting before it at a pause would save only a caption", () => {
    const transcript = wordsAt(
      ["昨日の夜", "東京大学の大学院生", "に聞いた話を", "紹介します"],
      [],
      [
        [0, 0.5],
        [0.5, 1],
        [1.2, 1.7],
        [1.7, 2.2],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["昨日の夜", "東京大学の大学院生に聞いた話を", "紹介します"]);
  });

  it("parts a sentence between other words than a name's, even at a hesitation inside the name", () => {
    const transcript = wordsAt(
      ["I", "like", "Claude", "Code", "today"],
      [],
      [
        [0, 0.5],
        [0.5, 1],
        [1, 1.5],
        [1.75, 2.25],
        [2.25, 2.75],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["I like Claude Code", "today"]);
  });

  it.each([
    ["without a hesitation", 0],
    ["with a hesitation inside the name", 0.25],
  ])("splits a sentence around a name the same %s", (_name, hesitation_s) => {
    const texts = ["I", "saw", "New", "York", "today", "by", "helicopter"];
    const times = texts.map((_text, index): [number, number] => {
      const start_s = index * 0.5 + (index >= 3 ? hesitation_s : 0);
      return [start_s, start_s + 0.5];
    });
    expect(phraseCues(wordsAt(texts, [], times))).toEqual(["I saw New York", "today by", "helicopter"]);
  });

  it("keeps a particle with its word over a short first caption and a second word gap", () => {
    const transcript = wordsAt(
      ["昨日の夜", "東京大学の大学院生", "に聞いたニュース", "本当に驚きました"],
      [],
      [
        [0, 0.5],
        [0.5, 1],
        [1.2, 1.7],
        [1.7, 2.2],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["昨日の夜", "東京大学の大学院生に聞いたニュース", "本当に驚きました"]);
  });

  it("keeps a name that fits together across a hesitation inside it", () => {
    const transcript = wordsAt(
      ["Claude", "Code", "を使います"],
      [],
      [
        [0, 0.5],
        [0.7, 1.2],
        [1.2, 1.7],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["Claude Codeを使います"]);
  });

  it("keeps a particle with its word when a short caption can end at the pause before it", () => {
    const transcript = wordsAt(
      ["お昼には", "からあげ定食", "をよく食べていますよね"],
      [],
      [
        [0, 0.7],
        [1, 2],
        [2, 3],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["お昼には", "からあげ定食をよく食べていますよね"]);
  });

  it("cuts an English sentence between its words rather than run it over the line", () => {
    const texts = ["We", "should", "meet", "tomorrow", "morning", "before", "breakfast"];
    const transcript: Transcript = { ...wordsAt(texts, texts.map((_text, index) => index * 1.5).concat(texts.length * 1.5)), language: "en" };
    expect(phraseCues(transcript)).toEqual(["We should meet", "tomorrow morning", "before breakfast"]);
  });

  it("keeps a Latin name with its number, and lets a caption end between two Latin words, less readily inside a name", () => {
    const boundaries = withBoundaries(
      spoken(["Windows", "95", "と", "Claude", "Code", "uses", "New", "York", "I", "Like"]).map((spokenWord) => ({
        ...spokenWord,
        pauseBefore: false,
        pauseAfter: false,
      })),
    );
    expect(boundaries.map((boundaryWord) => boundaryWord.breakAfter)).toEqual([
      "none",
      "particle",
      "phrase",
      "name",
      "space",
      "space",
      "name",
      "space",
      "space",
      "phrase",
    ]);
  });

  it("keeps a name together where a shorter caption would otherwise be avoided by cutting inside it", () => {
    const texts = ["I", "live", "in", "New", "York", "and", "work", "internationally"];
    const times = texts.map((_text, index): [number, number] => [index * 0.5, index * 0.5 + 0.5]);
    expect(phraseCues(wordsAt(texts, [], times))).toEqual(["I live in New York", "and work", "internationally"]);
  });

  it("prices a caption by the time it is shown, which the next caption's start cuts short", () => {
    const transcript = wordsAt(
      ["今日は天気がいいので", "外に行く"],
      [],
      [
        [0, 8],
        [1, 2],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["今日は天気がいいので", "外に行く"]);
  });

  it("ends a phrase spoken in under 0.3 s when the next word leaves it time to be read", () => {
    const tight = wordsAt(
      ["今日は天気が", "明日は雨です"],
      [],
      [
        [0, 0.25],
        [0.29, 1.5],
      ],
    );
    const roomy = wordsAt(
      ["今日は天気が", "明日は雨です"],
      [],
      [
        [0, 0.25],
        [0.6, 1.5],
      ],
    );
    expect(phraseCues(roomy)).toEqual(["今日は天気が", "明日は雨です"]);
    expect(phraseCues(tight)).toEqual(["今日は天気が明日は雨です"]);
  });

  it("ends a caption where the next starts when their words overlap, so two are never on screen", () => {
    const overlapping = wordsAt(
      ["今日のイベントの内容を説明します", "次の発表を始めます"],
      [],
      [
        [0, 0.8],
        [0.2, 1.5],
      ],
    );
    const cues = buildCues(overlapping, cueOptionsFor(phrase));
    expect(cues.map((cue) => [cue.start_s, cue.end_s, cue.text])).toEqual([[0, 1.5, "今日のイベントの内容を説明します次の発表を始めます"]]);
    const roomy = wordsAt(
      ["今日のイベントの内容を説明します", "次の発表を始めます"],
      [],
      [
        [0, 0.8],
        [0.6, 1.5],
      ],
    );
    expect(buildCues(roomy, cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.end_s, cue.text])).toEqual([
      [0, 0.6, "今日のイベントの内容を説明します"],
      [0.6, 1.6, "次の発表を始めます"],
    ]);
  });

  it("joins captions that would start together, since the review page tells them apart by their starts", () => {
    const cues = buildCues(
      wordsAt(
        ["なるほど", "今日のイベントの内容を説明します"],
        [],
        [
          [0, 0.4],
          [0, 1.5],
        ],
      ),
      cueOptionsFor(phrase),
    );
    expect(new Set(cues.map((cue) => cue.start_s)).size).toBe(cues.length);
    expect(cues.map((cue) => cue.text).join("")).toBe("なるほど今日のイベントの内容を説明します");
  });

  it("does not end a phrase too short to read, which would later be joined whole onto a second line", () => {
    const transcript = wordsAt(
      ["今日は皆さん", "東京大学大学院情報学", "研究科です"],
      [],
      [
        [0, 0.1],
        [0.25, 1.5],
        [1.6, 2.5],
      ],
    );
    expect(phraseCues(transcript)).toEqual(["今日は皆さん 東京大学大学院情報学", "研究科です"]);
  });

  it("ends a caption at a phrase that is readable together with the words held before it", () => {
    const transcript = wordsAt(["東京大学大学院情報学", "京都大学大学院情報学", "大阪大学大学院生達は", "名古屋大学大学院"], [0, 0.1, 0.2, 0.4, 2]);
    const cues = buildCues(transcript, cueOptionsFor(phrase));
    expect(cues.map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")])).toEqual([
      [0, "東京大学大学院情報学京都大学大学院情報学大阪大学大学院生達は"],
      [0.4, "名古屋大学大学院"],
    ]);
  });

  it("counts the words a caption could not end before toward a phrase end", () => {
    const transcript = wordsAt(["東京大学大学院情報学", "京都大学の学生達は", "名古屋大学大学院"], [0, 0.1, 0.4, 2]);
    expect(buildCues(transcript, cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")])).toEqual([
      [0, "東京大学大学院情報学京都大学の学生達は"],
      [0.4, "名古屋大学大学院"],
    ]);
  });

  it("cuts for room at a word the caption can be read up to, rather than parting a particle", () => {
    const transcript = wordsAt(["東京大学大学院情報学", "京都大学大学院生達", "名古屋大学大学院", "から"], [0, 0.1, 0.35, 0.55, 2]);
    expect(buildCues(transcript, cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")])).toEqual([
      [0, "東京大学大学院情報学京都大学大学院生達"],
      [0.35, "名古屋大学大学院から"],
    ]);
  });

  it("cuts once where the rest fits rather than leaving a rest that has to be cut inside a name or before a particle", () => {
    const starts = [0, 0.5, 0.6, 1.5, 2];
    const cut = (tail: string[]): (string | number)[][] =>
      buildCues(wordsAt(["本日は皆様に", "東京大学", ...tail], starts), cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")]);
    expect(cut(["大学院教授", "からお話を伺いますね"])).toEqual([
      [0, "本日は皆様に東京大学"],
      [0.6, "大学院教授からお話を伺いますね"],
    ]);
    expect(cut(["大学院教授中", "島さんをご紹介します"])).toEqual([
      [0, "本日は皆様に東京大学"],
      [0.6, "大学院教授中島さんをご紹介します"],
    ]);
  });

  it.each([2, 1])("chooses the boundaries of a stretch together, not one word ahead (the last phrase starting at %s s)", (last_s) => {
    const spans: [number, number][] = [
      [0, 0.5],
      [0.5, 0.75],
      [0.75, 0.8],
      [0.96, last_s],
      [last_s, 3],
    ];
    const transcript = wordsAt(["本日は皆様に", "東京大学", "大学院教授", "そして京都大学の先生", "から伺います"], [], spans);
    // One word ahead, a cut taken early left 先生 / から parted, or the last caption over its line.
    expect(buildCues(transcript, cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")])).toEqual([
      [0, "本日は皆様に東京大学大学院教授"],
      [0.96, "そして京都大学の先生から伺います"],
    ]);
  });

  it("parts a particle once rather than cutting a phrase first and the same particle after", () => {
    const transcript = wordsAt(["本日は皆様に", "東京大学大学院教授", "からお話を伺いますね"], [0, 0.5, 1.5, 2]);
    expect(buildCues(transcript, cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.text.replaceAll(" ", "")])).toEqual([
      [0, "本日は皆様に東京大学大学院教授"],
      [1.5, "からお話を伺いますね"],
    ]);
  });

  it("refuses a minimum display too short to keep a lone last word", () => {
    expect(buildCues(wordsAt(["本題"], [0, 0.1]), cueOptionsFor(phrase)).map((cue) => [cue.start_s, cue.end_s, cue.text])).toEqual([[0, 1, "本題"]]);
    expect(() => buildCues(wordsAt(["本題"], [0, 0.1]), { ...cueOptionsFor(phrase), minDisplay_s: 0.1 })).toThrow("minDisplay_s");
    expect(() => buildCues(wordsAt(["本題"], [4, 4.1]), { ...cueOptionsFor(phrase), minDisplay_s: 0.3 })).toThrow("minDisplay_s");
    expect(() => buildCues(wordsAt(["本題"], [4, 4.1]), { ...cueOptionsFor(phrase), minDisplay_s: Number.NaN })).toThrow("minDisplay_s");
    expect(buildCues(wordsAt(["本題"], [4, 4.1]), { ...cueOptionsFor(phrase), minDisplay_s: 0.5 }).map((cue) => cue.text)).toEqual(["本題"]);
  });

  it("shows a joined caption as soon as it can be read, instead of joining every fast phrase that follows", () => {
    const transcript = timed(["東京大学大学院情報学", "京都大学大学院情報学", "大阪大学大学院情報学", "名古屋大学大学院情報学"], 0.2);
    const cues = buildCues(transcript, cueOptionsFor(phrase));
    expect(cues.map((cue) => cue.start_s)).toEqual([0, 0.4]);
    expect(cues.map((cue) => cue.text.replaceAll(" ", "")).join("")).toBe("東京大学大学院情報学京都大学大学院情報学大阪大学大学院情報学名古屋大学大学院情報学");
    expect(cues.at(0)?.end_s).toBeLessThanOrEqual(0.4);
  });
});

describe("conservation under phrase", () => {
  const PIECES = [
    "今日は",
    "東京",
    "大学",
    "から",
    "皆さん",
    "だけ",
    "に",
    "は",
    "お話",
    "を",
    "伺い",
    "ます",
    "中",
    "島",
    "さん",
    "の",
    "そして",
    "AI",
    "について",
    "2026",
    "年",
    "です",
    "とても",
    "楽しみ",
    "研究科",
    "教授",
  ];
  const SEED = 7;
  const RUNS = 500;

  const gapAfter = (roll: number, size: number): number => {
    if (roll < 0.15) {
      return size * 1.5;
    }
    return roll < 0.25 ? -size * 0.2 : size * 0.1;
  };

  const randomTalk = (random: () => number): Transcript => {
    const count = 1 + Math.floor(random() * 40);
    const spans = Array.from({ length: count }).reduce<{ end_s: number; words: ReturnType<typeof word>[] }>(
      (state) => {
        // Mostly short gaps, some long ones, and some words that start before the last one ends.
        const gap_s = gapAfter(random(), random());
        const length_s = random() < 0.2 ? random() * 0.05 : 0.05 + random() * 0.5;
        const start_s = Number((state.end_s + gap_s).toFixed(2));
        const text = PIECES.at(Math.floor(random() * PIECES.length)) ?? "";
        return { end_s: start_s + length_s, words: [...state.words, word(text, start_s, Number((start_s + length_s).toFixed(2)))] };
      },
      { end_s: random() * 2, words: [] },
    ).words;
    return transcriptOf(...spans);
  };

  // The words phrase grouping receives: the shared filters before it drop stray (out-of-order) words and fillers.
  const spokenText = (transcript: Transcript): string => {
    const words = toTimedWords(dropStrayWords(transcript), cueOptionsFor(phrase).pause_s);
    const fillers = findFillerWordIndices(words);
    return words
      .filter((_word, index) => !fillers.has(index))
      .map((spoken) => spoken.text)
      .join("");
  };

  it(`loses no word, shows every caption long enough to read, and one at a time (seed ${String(SEED)})`, () => {
    const random = seededRandom(SEED);
    Array.from({ length: RUNS }).forEach((_unused, run) => {
      const transcript = randomTalk(random);
      const said = spokenText(transcript);
      const cues = buildCues(transcript, cueOptionsFor(phrase));
      expect(cues.map((cue) => cue.text.replaceAll(" ", "")).join(""), `run ${String(run)}`).toBe(said);
      expect(
        cues.filter((cue) => cue.end_s - cue.start_s < MIN_READABLE_S),
        `run ${String(run)}`,
      ).toEqual([]);
      expect(
        cues.filter((cue, index) => cue.end_s > (cues.at(index + 1)?.start_s ?? Number.POSITIVE_INFINITY)),
        `run ${String(run)}`,
      ).toEqual([]);
    });
  });
});

describe("phrase prompt and reply", () => {
  const cues = [
    { start_s: 0, end_s: 1, text: "うん" },
    { start_s: 1, end_s: 3, text: "今日は 雨です" },
  ];
  const transcript: Transcript = { language: "ja", segments: [] };

  it("asks to empty backchannels and asks for no telops", () => {
    const prompt = buildCaptionPrompt(cues, transcript, phrase);
    expect(prompt).toContain("相槌");
    expect(prompt).toContain('言いよどみだけの字幕は、text を空 "" にしてください');
    expect(prompt).not.toContain("テロップについて");
    expect(prompt).not.toContain('"telops"');
    expect(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube)).not.toContain("相槌");
  });

  it("drops a caption answered empty and ignores telops", () => {
    const reply = JSON.stringify({
      captions: [
        { id: 1, text: "" },
        { id: 2, text: "今日は雨です" },
      ],
      telops: [{ id: 2, text: "雨" }],
    });
    const edit = parseCaptionReply(reply, cues, phrase);
    expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は雨です"]);
    expect(edit.telops).toEqual([]);
    expect(edit.unchanged).toBe(0);
  });

  it("keeps an empty answer as transcribed under the other rules", () => {
    const reply = JSON.stringify({ captions: [{ id: 1, text: "" }] });
    expect(parseCaptionReply(reply, cues, CAPTION_RULES.youtube).cues.map((cue) => cue.text)).toEqual(["うん", "今日は 雨です"]);
  });
});

describe("plain phrase captions", () => {
  it("draws captions smaller, not bold, with a thin outline", () => {
    const caption = captionTextStyle(phrase, DEFAULT_CAPTION_STYLE.caption);
    expect(caption.size).toBeLessThan(DEFAULT_CAPTION_STYLE.caption.size);
    expect(caption.bold).toBe(false);
    expect(caption.outline).toBeLessThan(DEFAULT_CAPTION_STYLE.caption.outline);
    expect(captionTextStyle(CAPTION_RULES.youtube, DEFAULT_CAPTION_STYLE.caption)).toEqual(DEFAULT_CAPTION_STYLE.caption);
    expect(captionTextStyle(phrase, { ...DEFAULT_CAPTION_STYLE.caption, outline: 1 }).outline).toBe(1);
  });

  it("keeps a phrase caption to one line in the ASS", () => {
    const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text: "今日は新しい機能について話します" }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, phrase);
    expect(ass).not.toContain("\\N");
  });
});
