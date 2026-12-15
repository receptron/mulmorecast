import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCaptionPrompt } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES } from "../src/captions/caption_rules.js";
import { parseGlossary, promptWithGlossary, termsWithin, WHISPER_GLOSSARY_CHARS, withVocabulary } from "../src/transcript/glossary.js";
import { glossaryPathsForTranscript, readGlossaryFor } from "../src/transcript/read_transcript.js";
import type { Transcript } from "../src/transcript/transcript.js";
import { buildWhisperCppArgs } from "../src/transcript/whisper_cpp.js";

describe("parseGlossary", () => {
  it("takes one term a line, trimmed, without blank lines, notes or repeats", () => {
    expect(parseGlossary("中島聡\r\n  Singularity Society \n\n# speakers\n中島聡\nLife is Beautiful")).toEqual([
      "中島聡",
      "Singularity Society",
      "Life is Beautiful",
    ]);
  });

  it("is empty for an empty file", () => {
    expect(parseGlossary("")).toEqual([]);
    expect(parseGlossary("\n# only a note\n")).toEqual([]);
  });
});

describe("Whisper prompt", () => {
  it("adds the terms after the style prompt", () => {
    expect(promptWithGlossary("えー、あのー。", ["中島聡", "GraphAI"])).toBe("えー、あのー。中島聡、GraphAI。");
    expect(promptWithGlossary(undefined, ["中島聡"])).toBe("中島聡。");
  });

  it("leaves the prompt alone without terms", () => {
    expect(promptWithGlossary("えー。", [])).toBe("えー。");
    expect(promptWithGlossary(undefined, [])).toBeUndefined();
  });

  it("keeps the terms within the limit, skipping any that would pass it", () => {
    const long = "あ".repeat(WHISPER_GLOSSARY_CHARS);
    expect(termsWithin(["短い", long, "次"], WHISPER_GLOSSARY_CHARS)).toEqual(["短い", "次"]);
    expect(termsWithin([long], WHISPER_GLOSSARY_CHARS)).toEqual([long]);
    expect(termsWithin([`${long}あ`], WHISPER_GLOSSARY_CHARS)).toEqual([]);
  });

  it("reaches whisper.cpp's --prompt, and changes nothing without a vocabulary", () => {
    const options = { modelPath: "m.bin", dtwPreset: "large.v3.turbo", language: "ja", initialPrompt: "えー。" };
    expect(buildWhisperCppArgs("a.wav", "out", withVocabulary(options, ["中島聡"]))).toContain("えー。中島聡。");
    expect(withVocabulary(options, [])).toEqual(options);
    const withoutPrompt: { language: string; initialPrompt?: string } = { language: "en" };
    expect(withVocabulary(withoutPrompt, [])).toEqual({ language: "en" });
  });
});

describe("caption prompt", () => {
  const cues = [{ start_s: 0, end_s: 1, text: "中島さとしです" }];
  const transcript: Transcript = { language: "ja", segments: [] };

  it("lists the glossary and asks for its spellings", () => {
    const prompt = buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube, ["中島聡", "GraphAI"]);
    expect(prompt).toContain("用語集:\n中島聡、GraphAI");
    expect(prompt).toContain("用語集の表記に直してください");
    expect(prompt.indexOf("用語集の表記")).toBeLessThan(prompt.indexOf("すべての番号について"));
  });

  it("is unchanged without a glossary", () => {
    expect(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube, [])).toBe(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube));
    expect(buildCaptionPrompt(cues, transcript)).not.toContain("用語集");
  });
});

describe("glossary file", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "glossary-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("is looked for beside the transcript, then for an edited transcript beside the recording's", () => {
    expect(glossaryPathsForTranscript(path.join("out", "talk.edited.transcript.json"))).toEqual([
      path.join("out", "talk.edited.glossary.txt"),
      path.join("out", "talk.glossary.txt"),
    ]);
    expect(glossaryPathsForTranscript(path.join("out", "talk.transcript.json"))).toEqual([path.join("out", "talk.glossary.txt")]);
  });

  it("reads the recording's glossary for the edited transcript, and none when there is no file", async () => {
    const transcriptPath = path.join(dir, "talk.edited.transcript.json");
    expect(await readGlossaryFor(transcriptPath)).toEqual([]);
    await writeFile(path.join(dir, "talk.glossary.txt"), "中島聡\n");
    expect(await readGlossaryFor(transcriptPath)).toEqual(["中島聡"]);
  });
});
