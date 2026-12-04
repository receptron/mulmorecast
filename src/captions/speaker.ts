// Roles rather than numbers: captions are worded in batches, and a role means the same person in every batch.
export const SPEAKERS = ["guest", "host", "other"] as const;

export type Speaker = (typeof SPEAKERS)[number];

export const isSpeaker = (value: unknown): value is Speaker => SPEAKERS.some((speaker) => speaker === value);
