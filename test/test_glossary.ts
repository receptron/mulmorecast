import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCaptionPrompt } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES } from "../src/captions/caption_rules.js";
import { parseGlossary, promptWithGlossary, termsWithin, WHISPER_GLOSSARY_CHARS, withVocabulary } from "../src/transcript/glossary.js";
import { glossaryPathsForTranscript, readGlossaryFor } from "../src/transcript/read_transcript.js";
import type { Transcript } from "../src/transcript/transcript.js";
import { buildWhisperArgs } from "../src/transcript/whisper_args.js";
import { buildWhisperCppArgs } from "../src/transcript/whisper_cpp.js";

describe("parseGlossary", () => {
  it("takes one term a line, trimmed, without blank lines, notes or repeats", () => {
    expect(parseGlossary("中島聡\r\n  Singularity Society \n\n# speakers\n中島聡\nLife is Beautiful")).toEqual([
      "中島聡",
      "Singularity Society",
      "Life is Beautiful",
    ]);
  });

  it("splits on a lone carriage return too", () => {
    expect(parseGlossary("A\r# note\rB")).toEqual(["A", "B"]);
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

  it("keeps a prompt ending in a letter or digit apart from the first term", () => {
    expect(promptWithGlossary("Host", ["GraphAI"])).toBe("Host GraphAI。");
    expect(promptWithGlossary("第2", ["回"])).toBe("第2 回。");
    expect(promptWithGlossary("Host. ", ["GraphAI"])).toBe("Host. GraphAI。");
    expect(promptWithGlossary("Café".normalize("NFD"), ["GraphAI"])).toBe(`${"Café".normalize("NFD")} GraphAI。`);
  });

  it("still gives the terms when the filler style is turned off with an empty prompt", () => {
    expect(promptWithGlossary("", ["GraphAI"])).toBe("GraphAI。");
    expect(promptWithGlossary("", [])).toBe("");
  });

  it("passes a custom prompt starting with a hyphen attached too, which argparse reads as the same value", () => {
    expect(buildWhisperArgs("a.wav", "out", { model: "turbo", language: "ja", initialPrompt: "-1" })).toContain("--initial_prompt=-1");
  });

  it("attaches a prompt starting with a hyphen to openai-whisper's option, so it is not read as another option", () => {
    const args = buildWhisperArgs("a.wav", "out", withVocabulary({ model: "turbo", language: "ja", initialPrompt: "" }, ["-san"]));
    expect(args).toContain("--initial_prompt=-san。");
    expect(args).not.toContain("--initial_prompt");
    expect(buildWhisperArgs("a.wav", "out", { model: "turbo", language: "ja", initialPrompt: "えー。" })).toEqual(
      expect.arrayContaining(["--initial_prompt", "えー。"]),
    );
  });

  it("leaves the prompt alone without terms", () => {
    expect(promptWithGlossary("えー。", [])).toBe("えー。");
    expect(promptWithGlossary(undefined, [])).toBeUndefined();
  });

  it("counts the separators toward the limit in the prompt it builds", () => {
    const filling = "あ".repeat(119);
    expect(promptWithGlossary(undefined, [filling, "い"])).toBe(`${filling}。`);
    expect(promptWithGlossary(undefined, ["あ".repeat(118), "い"])).toBe(`${"あ".repeat(118)}、い。`);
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

  it("is the prompt main built when there is no glossary", () => {
    expect(
      createHash("sha256")
        .update(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube))
        .digest("hex"),
    ).toBe("732bb575346252f5a5d0f0cb8d2495cdc41f4e3b08cf3976b64ab63c16e7d5da");
  });

  it("is unchanged without a glossary", () => {
    expect(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube, [])).toBe(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube));
    expect(buildCaptionPrompt(cues, transcript)).not.toContain("用語集");
  });
});

describe("glossary file", () => {
  it("is looked for beside the transcript, then for an edited transcript beside the recording's", () => {
    expect(glossaryPathsForTranscript(path.join("out", "talk.edited.transcript.json"))).toEqual([
      path.join("out", "talk.edited.glossary.txt"),
      path.join("out", "talk.glossary.txt"),
    ]);
    expect(glossaryPathsForTranscript(path.join("out", "talk.transcript.json"))).toEqual([path.join("out", "talk.glossary.txt")]);
  });

  it("reads the recording's glossary for the edited transcript, and none when there is no file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "glossary-"));
    try {
      const transcriptPath = path.join(dir, "talk.edited.transcript.json");
      expect(await readGlossaryFor(transcriptPath)).toEqual([]);
      await writeFile(path.join(dir, "talk.glossary.txt"), "中島聡\n");
      expect(await readGlossaryFor(transcriptPath)).toEqual(["中島聡"]);
      await writeFile(path.join(dir, "talk.edited.glossary.txt"), "GraphAI\n");
      expect(await readGlossaryFor(transcriptPath)).toEqual(["GraphAI"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
