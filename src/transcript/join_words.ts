const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{Nd}]/u;

// Word texts come trimmed; Japanese joins without spaces, but two Latin words need one between them.
export const joinsWithSpace = (joined: string, text: string): boolean => LATIN_OR_DIGIT.test(joined.at(-1) ?? "") && LATIN_OR_DIGIT.test(text.at(0) ?? "");

export const joinWords = (texts: readonly string[]): string =>
  texts.reduce((joined, text) => (joinsWithSpace(joined, text) ? `${joined} ${text}` : `${joined}${text}`), "");
