import type { Chapter } from "./chapters.js";

export type JingleName = "intro" | "stinger" | "outro";

export interface JingleDurations {
  intro_s: number;
  stinger_s: number;
  outro_s: number;
}

type PieceBody =
  | { kind: "jingle"; name: JingleName; duration_s: number }
  | { kind: "silence"; duration_s: number }
  | { kind: "speech"; duration_s: number; from_s: number; to_s: number };

export type Piece = PieceBody & { start_s: number };

export interface ChapterMark {
  start_s: number;
  end_s: number;
  title: string;
}

export interface PodcastLayout {
  pieces: Piece[];
  chapterMarks: ChapterMark[];
  duration_s: number;
}

const durationOf = (name: JingleName, durations: JingleDurations): number => {
  switch (name) {
    case "intro":
      return durations.intro_s;
    case "stinger":
      return durations.stinger_s;
    case "outro":
      return durations.outro_s;
  }
};

const jingle = (name: JingleName, durations: JingleDurations): PieceBody => ({ kind: "jingle", name, duration_s: durationOf(name, durations) });

const silence = (duration_s: number): PieceBody => ({ kind: "silence", duration_s });

// intro, pause, chapter 1; then for each next chapter: pause, stinger, pause, chapter; and last: pause, outro.
const chapterGroups = (chapters: readonly Chapter[], speech_s: number, durations: JingleDurations, pause_s: number): PieceBody[][] =>
  chapters.map((chapter, index) => {
    const to_s = chapters.at(index + 1)?.start_s ?? speech_s;
    const speech: PieceBody = { kind: "speech", from_s: chapter.start_s, to_s, duration_s: to_s - chapter.start_s };
    return index === 0 ? [jingle("intro", durations), silence(pause_s), speech] : [silence(pause_s), jingle("stinger", durations), silence(pause_s), speech];
  });

interface Placement {
  pieces: Piece[];
  groupStarts_s: number[];
  clock_s: number;
}

const placeGroup = (placement: Placement, group: readonly PieceBody[]): Placement =>
  group.reduce<Placement>(
    (state, body) => ({ ...state, pieces: [...state.pieces, { ...body, start_s: state.clock_s }], clock_s: state.clock_s + body.duration_s }),
    {
      ...placement,
      groupStarts_s: [...placement.groupStarts_s, placement.clock_s],
    },
  );

// A chapter mark starts where its group starts: the intro for the first, the pause before the stinger for the rest.
export const layOutPodcast = (allChapters: readonly Chapter[], speech_s: number, durations: JingleDurations, pause_s: number): PodcastLayout => {
  // A transcript of another cut of the video can name times past the end of this one.
  const chapters = allChapters.filter((chapter) => chapter.start_s < speech_s);
  const groups = [...chapterGroups(chapters, speech_s, durations, pause_s), [silence(pause_s), jingle("outro", durations)]];
  const { pieces, groupStarts_s, clock_s } = groups.reduce(placeGroup, { pieces: [], groupStarts_s: [], clock_s: 0 });
  const chapterMarks = chapters.map((chapter, index) => ({
    start_s: groupStarts_s.at(index) ?? 0,
    end_s: index + 1 < chapters.length ? (groupStarts_s.at(index + 1) ?? clock_s) : clock_s,
    title: chapter.title,
  }));
  return { pieces, chapterMarks, duration_s: clock_s };
};
