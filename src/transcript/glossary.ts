// Names and terms the speakers use, spelled as they should be written: one a line, a line starting with # is a note.
export const parseGlossary = (text: string): string[] => [
  ...new Set(
    text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#")),
  ),
];

const TERM_SEPARATOR = "、";

// Whisper keeps only the end of a long prompt (224 tokens), which would cut off the filler style before it;
// terms past this many characters are left out of the Whisper prompt (the text model still gets them all).
export const WHISPER_GLOSSARY_CHARS = 120;

export const termsWithin = (terms: readonly string[], maxChars: number): string[] =>
  terms.reduce<string[]>((kept, term) => {
    const length = Array.from([...kept, term].join(TERM_SEPARATOR)).length;
    return length <= maxChars ? [...kept, term] : kept;
  }, []);

// The terms follow the style prompt, so Whisper sees how the names are spelled and still keeps the fillers.
export const promptWithGlossary = (prompt: string | undefined, terms: readonly string[]): string | undefined => {
  const kept = termsWithin(terms, WHISPER_GLOSSARY_CHARS);
  return kept.length === 0 ? prompt : `${prompt ?? ""}${kept.join(TERM_SEPARATOR)}。`;
};

// Whisper's options with the audio's vocabulary added to the prompt it imitates, so it spells the names as written.
export const withVocabulary = <Options extends { initialPrompt?: string }>(options: Options, vocabulary: readonly string[]): Options => {
  const initialPrompt = promptWithGlossary(options.initialPrompt, vocabulary);
  return initialPrompt === undefined ? options : { ...options, initialPrompt };
};

export const glossaryLine = (terms: readonly string[]): string => terms.join(TERM_SEPARATOR);
