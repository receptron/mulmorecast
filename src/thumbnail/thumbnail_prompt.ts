import { oneLine } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTranscriptLines, parseTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";

export const MAX_CATCH_CHARS = 20;
const MAX_MOMENTS = 3;

export interface ThumbnailPlan {
  catchLine: string;
  moments_s: number[];
}

const INSTRUCTIONS = [
  "あなたは YouTube のサムネイルを作る編集者です。インタビュー動画の書き起こしを読み、サムネイルに大きく載せる一言と、その絵に使う場面を選んでください。",
  "",
  `- 一言は ${String(MAX_CATCH_CHARS)} 文字以内。動画の一番強い主張や意外な発言を、見た人が思わず開きたくなる言葉にしてください。`,
  "- 話していないことや誇張しすぎた内容は書かないでください。句読点は使わず、区切りたいところは半角スペースにしてください。",
  `- 場面は、その一言に関係する発言をしている時刻を ${String(MAX_MOMENTS)} つまで、書き起こしの [m:ss] の形で選んでください。`,
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"catch": "一言", "moments": ["12:34"]}',
  "",
];

// With a topic, the catch line and the moments come from where the talk is about it, so the picture shows that part.
const topicInstructions = (topic: string | undefined): string[] =>
  topic === undefined
    ? []
    : [
        `今回は、次の話題について話しているところから一言と場面を選んでください:「${topic}」`,
        "一言はその話題で話していることに限り、場面もその話題を話している時刻にしてください。当てはまる場面がなければ moments は空にしてください。",
        "",
      ];

export const buildThumbnailPrompt = (transcript: Transcript, topic?: string): string =>
  [...INSTRUCTIONS, ...topicInstructions(topic), "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const isThumbnailReply = (value: unknown): boolean => isRecord(value) && typeof value["catch"] === "string";

const readMoments = (value: unknown): number[] =>
  (Array.isArray(value) ? value : [])
    .flatMap((entry) => {
      const moment_s = typeof entry === "string" ? parseTimestamp(entry) : undefined;
      return moment_s === undefined ? [] : [moment_s];
    })
    .slice(0, MAX_MOMENTS);

// One line that fits on the picture, or undefined.
export const fittingCatchLine = (text: string): string | undefined => {
  const catchLine = oneLine(text);
  return catchLine === "" || Array.from(catchLine).length > MAX_CATCH_CHARS ? undefined : catchLine;
};

export const parseThumbnailReply = (reply: string): ThumbnailPlan => {
  const json = extractJsonObject(reply, isThumbnailReply);
  const catchLine = fittingCatchLine(isRecord(json) && typeof json["catch"] === "string" ? json["catch"] : "");
  if (catchLine === undefined) {
    throw new Error(`the model returned no catch line of 1 to ${String(MAX_CATCH_CHARS)} characters`);
  }
  return { catchLine, moments_s: isRecord(json) ? readMoments(json["moments"]) : [] };
};
