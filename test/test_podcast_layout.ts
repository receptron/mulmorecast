import { describe, expect, it } from "vitest";
import { layOutPodcast, type Piece } from "../src/podcast/layout.js";

const DURATIONS = { intro_s: 5, stinger_s: 2, outro_s: 7 };
const PAUSE_S = 0.5;

const chapters = [
  { start_s: 0, title: "a" },
  { start_s: 100, title: "b" },
  { start_s: 250, title: "c" },
];

const shape = (piece: Piece): string => (piece.kind === "jingle" ? piece.name : piece.kind);

describe("layOutPodcast", () => {
  it("frames the chapters with intro, stingers, pauses and outro", () => {
    const layout = layOutPodcast(chapters, 300, DURATIONS, PAUSE_S);
    expect(layout.pieces.map(shape)).toEqual([
      "intro",
      "silence",
      "speech",
      "silence",
      "stinger",
      "silence",
      "speech",
      "silence",
      "stinger",
      "silence",
      "speech",
      "silence",
      "outro",
    ]);
    expect(layout.pieces.filter((piece) => piece.kind === "speech").map((piece) => [piece.from_s, piece.to_s])).toEqual([
      [0, 100],
      [100, 250],
      [250, 300],
    ]);
  });

  it("places each piece right after the previous one and totals every duration", () => {
    const layout = layOutPodcast(chapters, 300, DURATIONS, PAUSE_S);
    layout.pieces.forEach((piece, index) => {
      const previous = layout.pieces.at(index - 1);
      expect(piece.start_s).toBeCloseTo(index === 0 || previous === undefined ? 0 : previous.start_s + previous.duration_s, 9);
    });
    expect(layout.duration_s).toBeCloseTo(300 + 5 + 7 + 2 * 2 + 6 * PAUSE_S, 9);
  });

  it("marks chapters from the intro and from the pause before each stinger, ending where the next begins", () => {
    const layout = layOutPodcast(chapters, 300, DURATIONS, PAUSE_S);
    expect(layout.chapterMarks).toEqual([
      { start_s: 0, end_s: 105.5, title: "a" },
      { start_s: 105.5, end_s: 258.5, title: "b" },
      { start_s: 258.5, end_s: layout.duration_s, title: "c" },
    ]);
  });

  it("has no stinger when there is one chapter", () => {
    const layout = layOutPodcast([{ start_s: 0, title: "only" }], 60, DURATIONS, PAUSE_S);
    expect(layout.pieces.map(shape)).toEqual(["intro", "silence", "speech", "silence", "outro"]);
    expect(layout.chapterMarks).toEqual([{ start_s: 0, end_s: layout.duration_s, title: "only" }]);
  });

  it("drops chapters that start at or after the end of the speech", () => {
    const layout = layOutPodcast([...chapters, { start_s: 300, title: "late" }], 260, DURATIONS, PAUSE_S);
    expect(layout.chapterMarks.map((mark) => mark.title)).toEqual(["a", "b", "c"]);
    expect(layout.pieces.filter((piece) => piece.kind === "speech").at(-1)).toMatchObject({ from_s: 250, to_s: 260 });
  });
});
