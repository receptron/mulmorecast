import type { Transcript } from "./transcript.js";

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

const twoDigits = (value: number): string => String(value).padStart(2, "0");

// YouTube turns h:mm:ss / m:ss at the start of a description line into a chapter link.
export const formatTimestamp = (time_s: number): string => {
  const whole_s = Math.max(0, Math.floor(time_s));
  const hours = Math.floor(whole_s / SECONDS_PER_HOUR);
  const minutes = Math.floor((whole_s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const seconds = whole_s % SECONDS_PER_MINUTE;
  return hours > 0 ? `${String(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}` : `${String(minutes)}:${twoDigits(seconds)}`;
};

export const formatTranscriptLines = (transcript: Transcript): string =>
  transcript.segments
    .filter((segment) => segment.text !== "")
    .map((segment) => `[${formatTimestamp(segment.start_s)}] ${segment.text}`)
    .join("\n");

const DIGITS = /^\d+$/u;
const MINUTES_PART_LENGTH = 2;
const HOURS_PART_LENGTH = 3;

const toFields = (text: string): number[] | undefined => {
  const parts = text.trim().split(":");
  const lengthOk = parts.length === MINUTES_PART_LENGTH || parts.length === HOURS_PART_LENGTH;
  return lengthOk && parts.every((part) => DIGITS.test(part)) ? parts.map(Number) : undefined;
};

// The inverse of formatTimestamp; undefined when the text is not m:ss or h:mm:ss.
export const parseTimestamp = (text: string): number | undefined => {
  const fields = toFields(text);
  if (fields === undefined) {
    return undefined;
  }
  const [seconds = 0, minutes = 0, hours = 0] = fields.toReversed();
  const minutesInRange = fields.length === MINUTES_PART_LENGTH || minutes < SECONDS_PER_MINUTE;
  return minutesInRange && seconds < SECONDS_PER_MINUTE ? hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds : undefined;
};
