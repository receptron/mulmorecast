import { describe, expect, it } from "vitest";
import { buildTopicPrompt, DEFAULT_TOPIC_LIMITS, parseTopicReply, topicSpans } from "../src/captions/topic_labels.js";
import { placeSections } from "../src/transcript/sections.js";
import type { Transcript } from "../src/transcript/transcript.js";

const segment = (start_s: number, text: string, end_s = start_s + 5) => ({ start_s, end_s, text, words: [] });

const transcript: Transcript = {
  language: "ja",
  segments: [segment(0, "はじめに"), segment(130.4, "次の話"), segment(250.2, "その次"), segment(300, ""), segment(400.7, "最後", 600)],
};

const reply = (topics: readonly { start: string; label: string }[]): string => JSON.stringify({ topics });

describe("buildTopicPrompt", () => {
  it("asks for short labels as JSON over the timed transcript", () => {
    const prompt = buildTopicPrompt(transcript);
    expect(prompt).toContain('{"topics"');
    expect(prompt).toContain(`${String(DEFAULT_TOPIC_LIMITS.maxLabelChars)} 文字以内`);
    expect(prompt).toContain("2 分以上");
    expect(prompt).toContain("[2:10] 次の話");
  });
});

describe("parseTopicReply", () => {
  it("snaps labels to sentence starts, opens at 0:00 and tidies spaces", () => {
    const topics = parseTopicReply(
      reply([
        { start: "0:05", label: " 学生 \n時代 " },
        { start: "2:11", label: "最初の会社" },
        { start: "6:40", label: "新製品" },
      ]),
      transcript,
    );
    expect(topics).toEqual([
      { start_s: 0, text: "学生 時代" },
      { start_s: 130.4, text: "最初の会社" },
      { start_s: 400.7, text: "新製品" },
    ]);
  });

  it("merges a topic that starts too soon after the one before", () => {
    const topics = parseTopicReply(
      reply([
        { start: "0:00", label: "a" },
        { start: "2:10", label: "b" },
        { start: "6:40", label: "c" },
      ]),
      transcript,
    );
    expect(topics.map((topic) => topic.text)).toEqual(["a", "b", "c"]);
    const tight = parseTopicReply(
      reply([
        { start: "0:00", label: "a" },
        { start: "2:10", label: "b" },
        { start: "6:40", label: "c" },
      ]),
      transcript,
      { ...DEFAULT_TOPIC_LIMITS, minTopic_s: 150 },
    );
    expect(tight.map((topic) => topic.text)).toEqual(["a", "c"]);
  });

  it("drops a label that is a sentence, a blank label, a bad time and a missing field, keeping the rest", () => {
    const topics = parseTopicReply(
      JSON.stringify({
        topics: [
          { start: "0:00", label: "あ".repeat(DEFAULT_TOPIC_LIMITS.maxLabelChars * 2) },
          { start: "2:10", label: "  " },
          { start: "later", label: "x" },
          { start: "4:10" },
          { start: "6:40", label: "残る" },
        ],
      }),
      transcript,
    );
    expect(topics).toEqual([{ start_s: 0, text: "残る" }]);
  });

  it("keeps a label a little over the limit", () => {
    const label = "あ".repeat(DEFAULT_TOPIC_LIMITS.maxLabelChars + 2);
    expect(parseTopicReply(reply([{ start: "0:00", label }]), transcript)).toEqual([{ start_s: 0, text: label }]);
  });

  it("throws when nothing usable comes back", () => {
    expect(() => parseTopicReply("no json here", transcript)).toThrow("no usable topic labels");
    expect(() => parseTopicReply(reply([]), transcript)).toThrow("no usable topic labels");
    expect(() => parseTopicReply(reply([{ start: "99:00", label: "後" }]), transcript)).toThrow("no usable topic labels");
  });
});

describe("topicSpans", () => {
  it("runs each label to the next one and the last to the end, in time order", () => {
    expect(
      topicSpans(
        [
          { start_s: 100, text: "b" },
          { start_s: 0, text: "a" },
        ],
        250,
      ),
    ).toEqual([
      { start_s: 0, end_s: 100, text: "a" },
      { start_s: 100, end_s: 250, text: "b" },
    ]);
  });

  it("leaves out a label that would last no time", () => {
    expect(
      topicSpans(
        [
          { start_s: 0, text: "a" },
          { start_s: 0, text: "same start" },
          { start_s: 300, text: "after the end" },
        ],
        250,
      ),
    ).toEqual([{ start_s: 0, end_s: 250, text: "same start" }]);
    expect(topicSpans([], 10)).toEqual([]);
  });
});

// MINSTD keeps the generated cases the same on every run.
const MINSTD_MULTIPLIER = 48_271;
const MINSTD_MODULUS = 2_147_483_647;
const CASES = 2000;

const generator = (seed: number) => {
  const state = { value: seed };
  return (limit: number): number => {
    state.value = (state.value * MINSTD_MULTIPLIER) % MINSTD_MODULUS;
    return (state.value / MINSTD_MODULUS) * limit;
  };
};

const randomTranscript = (next: (limit: number) => number): Transcript => {
  const clock = { time_s: next(5) };
  return {
    language: "ja",
    segments: Array.from({ length: Math.floor(next(8)) }, () => {
      const start_s = clock.time_s + next(30);
      clock.time_s = start_s + next(90);
      return segment(start_s, next(1) < 0.15 ? " " : "話", clock.time_s);
    }),
  };
};

interface Placed {
  start_s: number;
}

const expectWellPlaced = (placed: readonly Placed[], speechStarts: readonly number[], end_s: number, min_s: number): void => {
  placed.forEach((section, index) => {
    if (index === 0) {
      expect(section.start_s).toBe(0);
      return;
    }
    expect(speechStarts).toContain(section.start_s);
    expect(section.start_s - (placed.at(index - 1)?.start_s ?? 0)).toBeGreaterThanOrEqual(min_s);
  });
  const last = placed.at(-1);
  if (placed.length > 1 && last !== undefined) {
    expect(end_s - last.start_s).toBeGreaterThanOrEqual(min_s);
  }
};

describe("placeSections, over generated transcripts", () => {
  it("opens at 0:00, keeps order and spacing, uses sentence starts, and leaves the last one long enough", () => {
    const next = generator(7);
    Array.from({ length: CASES }).forEach(() => {
      const source = randomTranscript(next);
      const spoken = source.segments.filter((entry) => entry.text.trim() !== "");
      const end_s = Math.max(0, ...spoken.map((entry) => entry.end_s));
      const min_s = [0, 30, 120][Math.floor(next(3))] ?? 0;
      const sections = Array.from({ length: Math.floor(next(7)) }, (_unused, index) => ({ start_s: next(end_s + 60), title: String(index) }));
      const placed = placeSections(sections, source, min_s);
      expect(placed.length === 0).toBe(sections.every((section) => section.start_s >= end_s));
      expectWellPlaced(
        placed,
        spoken.map((entry) => entry.start_s),
        end_s,
        min_s,
      );
    });
  });
});
