import { isRecord } from "../is_record.js";
import { toEditedTime } from "../transcript/remap.js";
import type { FrameRange, FrameRate } from "../video/frame_grid.js";
import type { HandTelop } from "../video/hand_edits.js";
import type { Telop } from "./subtitle_files.js";

export interface PlacedTelops {
  telops: Telop[];
  // Hand telops whose moment was cut out of the video.
  dropped: HandTelop[];
}

// Hand telops are written on the original clock; the edited video shows them where that moment ended up.
export const placeHandTelops = (handTelops: readonly HandTelop[], ranges: readonly FrameRange[], frameRate: FrameRate): PlacedTelops =>
  handTelops.reduce<PlacedTelops>(
    (placed, telop) => {
      const start_s = toEditedTime(telop.at_s, ranges, frameRate);
      return start_s === undefined
        ? { ...placed, dropped: [...placed.dropped, telop] }
        : { ...placed, telops: [...placed.telops, { start_s, text: telop.text }] };
    },
    { telops: [], dropped: [] },
  );

// A hand telop wins: a generated one closer to it than the minimum gap is dropped.
export const mergeTelops = (generated: readonly Telop[], hand: readonly Telop[], minGap_s: number): Telop[] =>
  [...generated.filter((telop) => hand.every((handTelop) => Math.abs(handTelop.start_s - telop.start_s) >= minGap_s)), ...hand].toSorted(
    (left, right) => left.start_s - right.start_s,
  );

// Which of a captions file's telops are hand ones: a merge keeps no generated telop at a hand telop's start.
export const markHandTelops = (telops: readonly Telop[], hand: readonly Telop[]): boolean[] =>
  telops.map((telop) => hand.some((handTelop) => handTelop.start_s === telop.start_s));

const isTelop = (value: unknown): value is Telop =>
  isRecord(value) &&
  typeof value["start_s"] === "number" &&
  Number.isFinite(value["start_s"]) &&
  value["start_s"] >= 0 &&
  typeof value["text"] === "string" &&
  value["text"].trim() !== "";

export const parseTelopsFile = (jsonText: string): Telop[] => {
  const json: unknown = JSON.parse(jsonText);
  if (!Array.isArray(json) || !json.every(isTelop)) {
    throw new Error('expected a list of {"start_s": seconds, "text": "..."}');
  }
  return json.filter(isTelop);
};
