import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyCorrections } from "../src/transcript/corrections.js";
import { joinWords } from "../src/transcript/join_words.js";
import { editsPathsForTranscript, readCorrectedTranscript, readTranscript } from "../src/transcript/read_transcript.js";
import type { Transcript, TranscriptWord } from "../src/transcript/transcript.js";
import { parseHandEdits } from "../src/video/hand_edits.js";

const word = (start_s: number, text: string, probability = 0.9): TranscriptWord => ({ start_s, end_s: start_s + 0.5, text, probability });
const oneSegment = (words: TranscriptWord[], text = joinWords(words.map((entry) => entry.text))): Transcript => ({
  language: "ja",
  segments: [{ start_s: words.at(0)?.start_s ?? 0, end_s: words.at(-1)?.end_s ?? 0, text, words }],
});
const wordsOf = (transcript: Transcript): TranscriptWord[] => transcript.segments.flatMap((segment) => segment.words);

describe("applyCorrections", () => {
  it("replaces a word in the text and the words, keeping its time", () => {
    const corrected = applyCorrections(oneSegment([word(0, "人生の"), word(1, "反省"), word(2, "です")]), [{ from: "反省", to: "半生" }]);
    expect(corrected.segments.at(0)?.text).toBe("人生の半生です");
    expect(wordsOf(corrected)).toEqual([word(0, "人生の"), word(1, "半生"), word(2, "です")]);
  });

  it("joins the words a match spans into one, over their time, at the lowest probability", () => {
    const corrected = applyCorrections(oneSegment([word(0, "エヌ"), word(1, "反", 0.8), word(1.5, "省です", 0.4)]), [{ from: "反省", to: "半生" }]);
    expect(wordsOf(corrected)).toEqual([word(0, "エヌ"), { start_s: 1, end_s: 2, text: "半生です", probability: 0.4 }]);
  });

  it("replaces every match, including several in one word and matches sharing a word", () => {
    const corrected = applyCorrections(oneSegment([word(0, "ああ"), word(1, "あい"), word(2, "う")]), [{ from: "あ", to: "か" }]);
    expect(wordsOf(corrected).map((entry) => entry.text)).toEqual(["かか", "かい", "う"]);
    const shared = applyCorrections(oneSegment([word(0, "いあ"), word(1, "いあ"), word(2, "い")]), [{ from: "あい", to: "X" }]);
    expect(wordsOf(shared)).toEqual([{ start_s: 0, end_s: 2.5, text: "いXX", probability: 0.9 }]);
  });

  it("finds matches without overlaps, leaving a word after the last match on its own", () => {
    const corrected = applyCorrections(oneSegment([word(0, "あ"), word(1, "あ"), word(2, "あ")]), [{ from: "ああ", to: "X" }]);
    expect(wordsOf(corrected)).toEqual([{ start_s: 0, end_s: 1.5, text: "X", probability: 0.9 }, word(2, "あ")]);
  });

  it("keeps every word's text when a correction spanning words writes the same text back", () => {
    const corrected = applyCorrections(oneSegment([word(0, "あ"), word(1, "い")]), [{ from: "あい", to: "あい" }]);
    expect(wordsOf(corrected)).toEqual([{ start_s: 0, end_s: 1.5, text: "あい", probability: 0.9 }]);
  });

  it("matches Latin words across the space joinWords puts between them", () => {
    const corrected = applyCorrections(oneSegment([word(0, "New"), word(1, "Yrok"), word(2, "City")]), [{ from: "New Yrok", to: "New York" }]);
    expect(wordsOf(corrected).map((entry) => entry.text)).toEqual(["New York", "City"]);
    expect(corrected.segments.at(0)?.text).toBe("New York City");
  });

  it("matches Latin words that are not the first word of the segment", () => {
    const transcript = oneSegment([word(0, "New"), word(1, "York"), word(2, "City")]);
    const textsAfter = (from: string): string[] => wordsOf(applyCorrections(transcript, [{ from, to: "X" }])).map((entry) => entry.text);
    expect(textsAfter("York")).toEqual(["New", "X", "City"]);
    expect(textsAfter("York City")).toEqual(["New", "X"]);
    expect(textsAfter("City")).toEqual(["New", "York", "X"]);
  });

  it("drops a word a correction empties, and trims the text", () => {
    const corrected = applyCorrections(oneSegment([word(0, "えっと"), word(1, "本題")], "えっと 本題"), [{ from: "えっと", to: "" }]);
    expect(wordsOf(corrected)).toEqual([word(1, "本題")]);
    expect(corrected.segments.at(0)?.text).toBe("本題");
  });

  it("corrects a segment without words through its text", () => {
    const transcript: Transcript = { language: "ja", segments: [{ start_s: 0, end_s: 1, text: "反省します", words: [] }] };
    expect(applyCorrections(transcript, [{ from: "反省", to: "半生" }]).segments.at(0)?.text).toBe("半生します");
  });

  it("applies the corrections in order, each once, so a replacement holding its own text does not grow", () => {
    const transcript = oneSegment([word(0, "あ"), word(1, "い")]);
    expect(applyCorrections(transcript, [{ from: "あ", to: "ああ" }]).segments.at(0)?.text).toBe("ああい");
    expect(
      applyCorrections(transcript, [
        { from: "あ", to: "い" },
        { from: "い", to: "う" },
      ]).segments.at(0)?.text,
    ).toBe("うう");
  });

  it("rebuilds a corrected segment's text from its words, so the two cannot disagree", () => {
    const corrected = applyCorrections(oneSegment([word(0, "New"), word(1, "York")], "NewYork"), [{ from: "New York", to: "NY" }]);
    expect(corrected.segments.at(0)?.text).toBe("NY");
    expect(wordsOf(corrected).map((entry) => entry.text)).toEqual(["NY"]);
    const textOnly = applyCorrections(oneSegment([word(0, "New"), word(1, "York")], "NewYork"), [{ from: "NewYork", to: "NY" }]);
    expect(textOnly.segments.at(0)?.text).toBe("NewYork");
  });

  it("leaves a transcript with nothing to correct as it was", () => {
    const transcript = oneSegment([word(0, "そのまま")]);
    expect(applyCorrections(transcript, [{ from: "違う", to: "x" }])).toEqual(transcript);
    expect(applyCorrections(transcript, [])).toBe(transcript);
  });
});

// Words drawn from a tiny alphabet so matches often span words, and the corrections that cross them.
const generated = (seed: number) => {
  let state = seed;
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const letters = ["あ", "い", "う"];
  const pick = (): string => letters[Math.floor(next() * letters.length)] ?? "あ";
  const words = Array.from({ length: 1 + Math.floor(next() * 8) }, (_unused, index) =>
    word(index, Array.from({ length: 1 + Math.floor(next() * 3) }, pick).join("")),
  );
  const from = Array.from({ length: 1 + Math.floor(next() * 3) }, pick).join("");
  const to = ["", "か", "かき", from + "く"][Math.floor(next() * 4)] ?? "";
  return { words, correction: { from, to } };
};

describe("applyCorrections over generated words", () => {
  it("reads as the joined words with the text replaced, with words in time order inside the original span", () => {
    const SEEDS = 3000;
    const seeds = Array.from({ length: SEEDS }, (_unused, index) => index + 1);
    const spanning = seeds.filter((seed) => {
      const { words, correction } = generated(seed);
      const joined = words.map((entry) => entry.text).join("");
      const segment = applyCorrections(oneSegment(words), [correction]).segments.at(0);
      const corrected = segment?.words ?? [];
      expect({ seed, text: segment?.text }).toEqual({ seed, text: joinWords(corrected.map((entry) => entry.text)) });
      expect({ seed, text: corrected.map((entry) => entry.text).join("") }).toEqual({ seed, text: joined.replaceAll(correction.from, correction.to) });
      expect(corrected.every((entry, index) => index === 0 || entry.start_s >= (corrected.at(index - 1)?.end_s ?? 0))).toBe(true);
      expect(corrected.every((entry) => entry.start_s >= 0 && entry.end_s <= words.length)).toBe(true);
      return corrected.length < words.length;
    });
    // The property only means something where matches crossed words.
    expect(spanning.length).toBeGreaterThan(SEEDS / 10);
  });
});

describe("editsPathsForTranscript", () => {
  const inOut = (name: string): string => path.join("out", name);

  it("looks beside the transcript first, then at the recording's edits file for an edited transcript", () => {
    expect(editsPathsForTranscript(inOut("talk.transcript.json"))).toEqual([inOut("talk.edits.json")]);
    expect(editsPathsForTranscript(inOut("talk.edited.transcript.json"))).toEqual([inOut("talk.edited.edits.json"), inOut("talk.edits.json")]);
    expect(editsPathsForTranscript(inOut("my.edited.edited.transcript.json"))).toEqual([inOut("my.edited.edited.edits.json"), inOut("my.edited.edits.json")]);
  });

  it("has none for a file that is not a transcript of a name", () => {
    expect(editsPathsForTranscript(inOut("talk.json"))).toEqual([]);
    expect(editsPathsForTranscript(inOut(".transcript.json"))).toEqual([]);
    expect(editsPathsForTranscript(inOut(".edited.transcript.json"))).toEqual([inOut(".edited.edits.json")]);
  });
});

describe("hand corrections in the edits file", () => {
  it("reads from, to and a note, and defaults to none", () => {
    expect(parseHandEdits('{"corrections": [{"from": "反省", "to": "半生", "note": "誤変換"}, {"from": "えー", "to": ""}]}').corrections).toEqual([
      { from: "反省", to: "半生" },
      { from: "えー", to: "" },
    ]);
    expect(parseHandEdits("{}").corrections).toEqual([]);
  });

  it("rejects an empty from, a missing to and unknown keys", () => {
    expect(() => parseHandEdits('{"corrections": [{"from": " ", "to": "x"}]}')).toThrow("corrections[0].from must be non-empty text");
    expect(() => parseHandEdits('{"corrections": [{"from": "a"}]}')).toThrow("corrections[0].to must be text");
    expect(() => parseHandEdits('{"corrections": [{"from": "a", "to": "b", "at": "0:01"}]}')).toThrow('corrections[0]: unknown key "at"');
    expect(() => parseHandEdits('{"corrections": {}}')).toThrow("corrections must be a list");
  });
});

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-corrections-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("readCorrectedTranscript", () => {
  const TRANSCRIPT = JSON.stringify(oneSegment([word(0, "反省"), word(1, "です")]));

  it("applies the corrections from the edits file beside the transcript, leaving the file as it was", async () => {
    const transcriptPath = path.join(workDir, "talk.edited.transcript.json");
    writeFileSync(transcriptPath, TRANSCRIPT);
    writeFileSync(path.join(workDir, "talk.edits.json"), '{"corrections": [{"from": "反省", "to": "半生"}]}');
    expect((await readCorrectedTranscript(transcriptPath)).segments.at(0)?.text).toBe("半生です");
    expect((await readTranscript(transcriptPath)).segments.at(0)?.text).toBe("反省です");
  });

  it("takes a recording named <name>.edited from its own edits file, before the one its name shortens to", async () => {
    const recording = path.join(workDir, "clip.edited.transcript.json");
    writeFileSync(recording, TRANSCRIPT);
    writeFileSync(path.join(workDir, "clip.edited.edits.json"), '{"corrections": [{"from": "反省", "to": "半生"}]}');
    writeFileSync(path.join(workDir, "clip.edits.json"), '{"corrections": [{"from": "反省", "to": "違う"}]}');
    expect((await readCorrectedTranscript(recording)).segments.at(0)?.text).toBe("半生です");
  });

  it("reads the transcript as it is without an edits file, and reports a broken one", async () => {
    const plain = path.join(workDir, "solo.transcript.json");
    writeFileSync(plain, TRANSCRIPT);
    expect((await readCorrectedTranscript(plain)).segments.at(0)?.text).toBe("反省です");
    const broken = path.join(workDir, "bad.transcript.json");
    writeFileSync(broken, TRANSCRIPT);
    writeFileSync(path.join(workDir, "bad.edits.json"), '{"corrections": [{"from": ""}]}');
    await expect(readCorrectedTranscript(broken)).rejects.toThrow("bad.edits.json");
  });
});
