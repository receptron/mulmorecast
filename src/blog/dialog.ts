import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import { type BlogSpeaker, formatSpeakerList, speakerName, unknownSpeakerIds } from "./blog_speakers.js";
import { toInlineText } from "./inline_text.js";

export const NOTE = "note";

export interface Turn {
  // A speaker's id from the outline's list, or NOTE for the editor's short explanation.
  kind: string;
  text: string;
  // The numbered transcript lines a speaker's turn is made from; empty for a note.
  lines: number[];
}

const ACKNOWLEDGEMENTS = ["はい", "うん", "ええ", "なるほど"];

const DIALOG_INSTRUCTIONS = [
  "あなたは編集者です。インタビュー動画の書き起こしの一部を、記事に載せる話し手ごとのやりとりに整えてください。",
  "",
  "- 行頭の [番号] は行の番号、続く [m:ss] は動画の中の時刻です。機械の書き起こしなので、言いよどみ（えー、あのー、まあ）、言い直し、聞き間違いを含みます。",
  "- 話した言葉は、できる限りそのまま残してください。消してよいのは言いよどみ（えー、あのー、まあ）と、同じことの言い直しだけです。聞き間違いが文脈から明らかなら直してください。言い換え、語順の入れ替え、文をまとめることはしないでください。",
  "- 話した内容を足したり削ったりしないでください。要約もしないでください。書き起こしのすべての発言を、話した順に載せてください。",
  `- 相手が話している途中に入る、相づちだけの発言（${ACKNOWLEDGEMENTS.join("、")} など）は発言として載せず、その行番号を前後どちらかの発言の lines に入れてください。`,
  "- speaker は、下の「話し手」の一覧にある id（s1、s2 など）です。誰の発言かを、名前の呼びかけ、自己紹介、話の流れと口調から判断してください。同じ人が続けて話している間は一つにまとめてください。",
  "- 発言ごとに、そのもとになった書き起こしの行番号を lines に入れてください。すべての行が、どれかの発言の lines に入っている必要があります。",
  '- 読者が話の流れを追いやすくなる短い説明を、やりとりの間に speaker "note" として入れてもかまいません。入れなくてもかまいません。説明には書き起こしから分かることだけを書き、書き起こしにない事実・数字・固有名詞を足さないでください。',
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"turns": [{"speaker": "s1", "text": "発言", "lines": [1]}, {"speaker": "s2", "text": "発言", "lines": [2, 3]}, {"speaker": "note", "text": "説明"}]}',
];

// Numbered so the reply can say which lines each turn covers, and an omission can be found in code.
export const formatNumberedLines = (batch: Transcript): string =>
  batch.segments.map((segment, index) => `[${String(index + 1)}] [${formatTimestamp(segment.start_s)}] ${segment.text}`).join("\n");

export const buildDialogPrompt = (batch: Transcript, sectionTitle: string, speakers: readonly BlogSpeaker[]): string =>
  [...DIALOG_INSTRUCTIONS, "", `この部分の見出し: ${sectionTitle}`, "話し手:", formatSpeakerList(speakers), "", "書き起こし:", formatNumberedLines(batch)].join(
    "\n",
  );

const readKind = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const readLines = (value: unknown): number[] => (Array.isArray(value) ? value.filter((line): line is number => Number.isInteger(line)) : []);

const toTurn = (entry: unknown): Turn | undefined => {
  if (!isRecord(entry) || typeof entry["text"] !== "string") {
    return undefined;
  }
  const text = toInlineText(entry["text"]);
  const kind = readKind(entry["speaker"]);
  return text === "" || kind === "" ? undefined : { kind, text, lines: kind === NOTE ? [] : readLines(entry["lines"]) };
};

const hasTurns = (value: unknown): boolean => isRecord(value) && Array.isArray(value["turns"]);

// Empty when the reply holds no usable turns; dialogProblems says so, so the request can be asked once more.
export const parseDialogReply = (reply: string): Turn[] => {
  const json = extractJsonObject(reply, hasTurns);
  const entries = isRecord(json) && Array.isArray(json["turns"]) ? json["turns"] : [];
  return entries.map(toTurn).filter((turn) => turn !== undefined);
};

// The lines of a batch of lineCount lines that no speaker's turn claims: speech the reply left out.
export const missingLines = (turns: readonly Turn[], lineCount: number): number[] => {
  const covered = new Set(turns.filter((turn) => turn.kind !== NOTE).flatMap((turn) => turn.lines));
  return Array.from({ length: lineCount }, (_unused, index) => index + 1).filter((line) => !covered.has(line));
};

// Lines outside the batch are a reply about some other text; a line named twice is fine, since one line can hold both speakers.
export const unknownLines = (turns: readonly Turn[], lineCount: number): number[] => [
  ...new Set(turns.flatMap((turn) => turn.lines).filter((line) => line < 1 || line > lineCount)),
];

export interface BatchSize {
  lineCount: number;
  sourceChars: number;
}

// Cleanup removes only fillers and restarts; set between what real recordings kept and what a requested summary kept.
export const MIN_KEPT_TEXT_RATIO = 0.75;
// Below this a batch is a few short lines, where removing one filler moves the ratio too much to mean anything.
export const MIN_SOURCE_CHARS_FOR_RATIO = 200;

export const countTextChars = (text: string): number => text.replace(/\s/g, "").length;

const SPACING_AND_PUNCTUATION = /[\s、。,.!?！？…ー〜]/gu;

// A line the prompt lets the reply leave out, so it must not count as speech the reply dropped.
export const isBareAcknowledgement = (text: string): boolean =>
  ACKNOWLEDGEMENTS.reduce((rest, word) => rest.split(word).join(""), text.replace(SPACING_AND_PUNCTUATION, "")) === "";

export const measureBatch = (batch: Transcript): BatchSize => ({
  lineCount: batch.segments.length,
  sourceChars: batch.segments.filter((segment) => !isBareAcknowledgement(segment.text)).reduce((total, segment) => total + countTextChars(segment.text), 0),
});

// The share of the batch's text the speakers' turns keep; notes are the editor's words, not speech.
export const keptTextRatio = (turns: readonly Turn[], sourceChars: number): number =>
  turns.filter((turn) => turn.kind !== NOTE).reduce((total, turn) => total + countTextChars(turn.text), 0) / sourceChars;

const sharesLine = (left: Turn, right: Turn): boolean => left.lines.some((line) => right.lines.includes(line));

// One speaker's words printed twice from the same lines; the same words said again on other lines are real speech.
export const repeatedTurns = (turns: readonly Turn[]): Turn[] =>
  turns.filter((turn, index) => turns.slice(0, index).some((earlier) => earlier.kind === turn.kind && earlier.text === turn.text && sharesLine(earlier, turn)));

const repeatProblems = (turns: readonly Turn[]): string[] =>
  repeatedTurns(turns).length === 0 ? [] : ["同じ発言が同じ行から二度入っています。一つにしてください。"];

// A short reply may still be honest (heavy cleanup), so this asks once more but does not refuse; see writeBlog.
export const summaryProblems = (turns: readonly Turn[], { sourceChars }: BatchSize): string[] =>
  sourceChars >= MIN_SOURCE_CHARS_FOR_RATIO && keptTextRatio(turns, sourceChars) < MIN_KEPT_TEXT_RATIO
    ? ["発言が元の書き起こしよりずっと短くなっています。要約せず、言いよどみと言い直しだけを消して、話した内容をすべて載せてください。"]
    : [];

const speakerProblems = (turns: readonly Turn[], speakers: readonly BlogSpeaker[]): string[] => {
  const unknown = unknownSpeakerIds(
    turns.filter((turn) => turn.kind !== NOTE).map((turn) => turn.kind),
    speakers,
  );
  return unknown.length === 0 ? [] : [`話し手 ${unknown.join(", ")} は一覧にありません。speaker には一覧の id か "note" だけを入れてください。`];
};

export const dialogProblems = (turns: readonly Turn[], { lineCount }: BatchSize, speakers: readonly BlogSpeaker[]): string[] => {
  if (!turns.some((turn) => turn.kind !== NOTE)) {
    return ["発言が一つもありません。"];
  }
  const missing = missingLines(turns, lineCount);
  const unknown = unknownLines(turns, lineCount);
  return [
    ...(missing.length === 0 ? [] : [`行 ${missing.join(", ")} の発言が入っていません。すべての行を、どれかの発言の lines に入れてください。`]),
    ...(unknown.length === 0
      ? []
      : [`行 ${unknown.join(", ")} はこの書き起こしにありません。lines には 1 から ${String(lineCount)} の番号だけを入れてください。`]),
    ...speakerProblems(turns, speakers),
    ...repeatProblems(turns),
  ];
};

const LATIN_WORD_END = /[\p{Script=Latin}\d.,;:!?'")\]]$/u;
const LATIN_WORD_START = /^[\p{Script=Latin}\d'"([]/u;

// Turns are trimmed, so two halves of an English sentence need their space back; Japanese halves join as they are.
export const joinText = (before: string, after: string): string =>
  LATIN_WORD_END.test(before) && LATIN_WORD_START.test(after) ? `${before} ${after}` : `${before}${after}`;

// A batch boundary can fall in the middle of one person's answer; the two halves read as one turn.
export const joinTurns = (turns: readonly Turn[]): Turn[] =>
  turns.reduce<Turn[]>((joined, turn) => {
    const previous = joined.at(-1);
    if (previous?.kind !== turn.kind || turn.kind === NOTE) {
      return [...joined, turn];
    }
    return [...joined.slice(0, -1), { kind: turn.kind, text: joinText(previous.text, turn.text), lines: [...previous.lines, ...turn.lines] }];
  }, []);

export const renderTurn = (turn: Turn, speakers: readonly BlogSpeaker[]): string =>
  turn.kind === NOTE ? turn.text : `${speakerName(speakers, turn.kind)}：${turn.text}`;
