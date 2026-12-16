import { buildLoudnormFilters } from "../loudnorm_filter.js";
import type { ChapterMark, JingleName, Piece, PodcastLayout } from "./layout.js";

export interface PodcastTarget {
  loudness_lufs: number;
  truePeak_dbtp: number;
  loudnessRange_lu: number;
  // Jingles are set this far under the speech so they frame it rather than compete with it.
  jingleGain_db: number;
}

// -16 LUFS / -1.5 dBTP is the loudness most podcast apps normalise stereo to.
const DEFAULT_PODCAST_TARGET: PodcastTarget = { loudness_lufs: -16, truePeak_dbtp: -1.5, loudnessRange_lu: 11, jingleGain_db: -4 };

const MIX_SAMPLE_RATE_HZ = 48_000;
const MP3_SAMPLE_RATE_HZ = 44_100;
const MS_PER_S = 1000;

const SPEECH_INPUT = 0;
const JINGLE_INPUTS: ReadonlyMap<JingleName, number> = new Map([
  ["intro", 1],
  ["stinger", 2],
  ["outro", 3],
]);
const METADATA_INPUT = 4;

const COMMON_FORMAT = `aresample=${String(MIX_SAMPLE_RATE_HZ)},aformat=sample_fmts=fltp:channel_layouts=stereo`;

const seconds = (value: number): string => value.toFixed(6);

const nameOf = (index: number): string => `piece${String(index)}`;

const bracket = (name: string): string => `[${name}]`;

const fromSource = (source: string, name: string): string => bracket(`${source}_${name}`);

// One input feeds several pieces (the speech every chapter, the stinger every break), so it is split first.
const splitInput = (input: number, source: string, names: readonly string[], extra: string): string[] => {
  if (names.length === 0) {
    return [];
  }
  const split = names.length === 1 ? "anull" : `asplit=${String(names.length)}`;
  const outputs = names.map((name) => fromSource(source, name)).join("");
  return [`[${String(input)}:a]${COMMON_FORMAT}${extra},${split}${outputs}`];
};

const pieceFilter = (piece: Piece, index: number): string => {
  const name = nameOf(index);
  const label = bracket(name);
  switch (piece.kind) {
    case "speech":
      return `${fromSource("speech", name)}atrim=start=${seconds(piece.from_s)}:end=${seconds(piece.to_s)},asetpts=PTS-STARTPTS${label}`;
    case "jingle":
      return `${fromSource(piece.name, name)}anull${label}`;
    case "silence":
      return `aevalsrc=0:channel_layout=stereo:sample_rate=${String(MIX_SAMPLE_RATE_HZ)}:duration=${seconds(piece.duration_s)},aformat=sample_fmts=fltp${label}`;
  }
};

const namesWhere = (pieces: readonly Piece[], keep: (piece: Piece) => boolean): string[] =>
  pieces.flatMap((piece, index) => (keep(piece) ? [nameOf(index)] : []));

const jingleSplits = (pieces: readonly Piece[], gain: string): string[] =>
  [...JINGLE_INPUTS].flatMap(([name, input]) =>
    splitInput(
      input,
      name,
      namesWhere(pieces, (piece) => piece.kind === "jingle" && piece.name === name),
      gain,
    ),
  );

// Every piece is cut or made to its exact length, then concatenated; loudnorm sets the level of the whole.
export const buildPodcastFilterScript = (layout: PodcastLayout, target: PodcastTarget = DEFAULT_PODCAST_TARGET): string => {
  const gain = `,volume=${String(target.jingleGain_db)}dB`;
  const speechNames = namesWhere(layout.pieces, (piece) => piece.kind === "speech");
  const loudnorm = buildLoudnormFilters(target.loudness_lufs, target.truePeak_dbtp, target.loudnessRange_lu);
  const concatInputs = layout.pieces.map((_piece, index) => bracket(nameOf(index))).join("");
  return [
    ...splitInput(SPEECH_INPUT, "speech", speechNames, ""),
    ...jingleSplits(layout.pieces, gain),
    ...layout.pieces.map(pieceFilter),
    `${concatInputs}concat=n=${String(layout.pieces.length)}:v=0:a=1,${loudnorm},aresample=${String(MP3_SAMPLE_RATE_HZ)}[out]`,
  ].join(";\n");
};

export interface PodcastInputs {
  speechPath: string;
  introPath: string;
  stingerPath: string;
  outroPath: string;
  metadataPath: string;
  filterScriptPath: string;
}

// Inputs are in the order the filter script numbers them; the metadata file carries the title and the chapters.
export const buildPodcastArgs = (inputs: PodcastInputs, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
  ...["-i", inputs.speechPath, "-i", inputs.introPath, "-i", inputs.stingerPath, "-i", inputs.outroPath, "-f", "ffmetadata", "-i", inputs.metadataPath],
  ...["-/filter_complex", inputs.filterScriptPath, "-map", "[out]", "-map_metadata", String(METADATA_INPUT), "-map_chapters", String(METADATA_INPUT)],
  ...["-c:a", "libmp3lame", "-q:a", "2", "-id3v2_version", "3"],
  outputPath,
];

// ffmetadata escapes =, ;, #, \ and newlines with a backslash.
const escapeMetadata = (text: string): string => text.replaceAll(/[=;#\\\n]/gu, (character) => `\\${character}`);

const chapterBlock = (mark: ChapterMark): string[] => [
  "[CHAPTER]",
  "TIMEBASE=1/1000",
  `START=${String(Math.round(mark.start_s * MS_PER_S))}`,
  `END=${String(Math.round(mark.end_s * MS_PER_S))}`,
  `title=${escapeMetadata(mark.title)}`,
];

export const buildPodcastMetadata = (title: string, marks: readonly ChapterMark[]): string =>
  [";FFMETADATA1", `title=${escapeMetadata(title)}`, ...marks.flatMap(chapterBlock), ""].join("\n");
