// YouTube's own limits, in characters as YouTube counts them (code points).
export const YOUTUBE_TITLE_MAX_CHARS = 100;
export const YOUTUBE_DESCRIPTION_MAX_CHARS = 5000;
export const YOUTUBE_TAGS_MAX_CHARS = 500;
// YouTube makes chapters from a description only when it lists at least this many.
export const YOUTUBE_MIN_CHAPTERS = 3;

export const TITLE_CANDIDATE_COUNT = 3;
// A short's title shows over the video on a phone, so it is kept well under YouTube's limit.
export const SHORT_TITLE_MAX_CHARS = 40;
export const SHORT_DESCRIPTION_MAX_CHARS = 300;
// YouTube shows the first three hashtags of a description above the title.
export const SHORT_HASHTAGS_MAX = 3;

export const charCount = (text: string): number => Array.from(text).length;

export const overLimit = (label: string, text: string, max_chars: number): string[] => {
  const count = charCount(text);
  return count > max_chars ? [`${label} is ${String(count)} characters; the limit is ${String(max_chars)}`] : [];
};

// YouTube refuses a title or description containing < or >.
export const angleBrackets = (label: string, text: string): string[] => (/[<>]/u.test(text) ? [`${label} contains < or >, which YouTube refuses`] : []);

const TAG_SEPARATOR_CHARS = 1;
const QUOTE_CHARS = 2;

// YouTube counts the commas between tags, and the quotes it puts around a tag with a space.
export const tagListChars = (tags: readonly string[]): number =>
  tags.reduce((sum, tag) => sum + charCount(tag) + (tag.includes(" ") ? QUOTE_CHARS : 0), 0) + Math.max(0, tags.length - 1) * TAG_SEPARATOR_CHARS;
