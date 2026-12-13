import { isRecord } from "../is_record.js";
import { toInlineText } from "./inline_text.js";

export interface BlogSpeaker {
  // Given by code, not the model, so every batch refers to the same person by the same short id.
  id: string;
  name: string;
  role: string;
}

export const DEFAULT_SPEAKERS: readonly BlogSpeaker[] = [
  { id: "s1", name: "聞き手", role: "聞き手・司会" },
  { id: "s2", name: "話し手", role: "主に話している人" },
];

const readName = (value: unknown): string => (typeof value === "string" ? toInlineText(value) : "");

const toNamedEntry = (entry: unknown): { name: string; role: string } | undefined => {
  if (!isRecord(entry)) {
    return undefined;
  }
  const name = readName(entry["name"]);
  return name === "" ? undefined : { name, role: readName(entry["role"]) };
};

// Two entries with one name would print as one person, so only the first is kept.
export const readSpeakers = (value: unknown): BlogSpeaker[] => {
  const entries = Array.isArray(value) ? value.map(toNamedEntry).filter((entry) => entry !== undefined) : [];
  const unique = entries.filter((entry, index) => entries.findIndex((earlier) => earlier.name === entry.name) === index);
  return unique.length === 0 ? [...DEFAULT_SPEAKERS] : unique.map((entry, index) => ({ id: `s${String(index + 1)}`, ...entry }));
};

export const formatSpeakerList = (speakers: readonly BlogSpeaker[]): string =>
  speakers.map(({ id, name, role }) => (role === "" ? `${id} = ${name}` : `${id} = ${name}（${role}）`)).join("\n");

export const speakerName = (speakers: readonly BlogSpeaker[], id: string): string => speakers.find((speaker) => speaker.id === id)?.name ?? id;

export const unknownSpeakerIds = (ids: readonly string[], speakers: readonly BlogSpeaker[]): string[] => [
  ...new Set(ids.filter((id) => !speakers.some((speaker) => speaker.id === id))),
];
