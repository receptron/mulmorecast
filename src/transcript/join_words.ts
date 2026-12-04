const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{Nd}]/u;

// Word texts come trimmed; Japanese joins without spaces, but two Latin words need one between them.
export const joinWords = (texts: readonly string[]): string =>
  texts.reduce((joined, text) => {
    const needsSpace = LATIN_OR_DIGIT.test(joined.at(-1) ?? "") && LATIN_OR_DIGIT.test(text.at(0) ?? "");
    return needsSpace ? `${joined} ${text}` : `${joined}${text}`;
  }, "");
