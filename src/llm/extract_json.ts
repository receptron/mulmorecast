interface ScanState {
  depth: number;
  inString: boolean;
  escaped: boolean;
}

const step = (state: ScanState, character: string): ScanState => {
  if (state.inString) {
    return { ...state, escaped: !state.escaped && character === "\\", inString: state.escaped || character !== '"' };
  }
  switch (character) {
    case '"':
      return { ...state, inString: true };
    case "{":
      return { ...state, depth: state.depth + 1 };
    case "}":
      return { ...state, depth: state.depth - 1 };
    default:
      return state;
  }
};

// The index just after the "}" that closes the "{" at start, skipping braces inside strings.
const closingIndex = (text: string, start: number): number | undefined => {
  const characters = text.slice(start);
  const result = Array.from(characters).reduce<{ state: ScanState; end?: number; offset: number }>(
    (scan, character) => {
      if (scan.end !== undefined) {
        return scan;
      }
      const state = step(scan.state, character);
      const offset = scan.offset + character.length;
      return state.depth === 0 ? { state, end: start + offset, offset } : { state, offset };
    },
    { state: { depth: 0, inString: false, escaped: false }, offset: 0 },
  );
  return result.end;
};

const tryParse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// A model told to answer with JSON alone still wraps it in prose or a fence, and the prose may hold braces of its own;
// every balanced {…} is tried in order and the first that parses and passes `accept` is returned.
export const extractJsonObject = (reply: string, accept: (value: unknown) => boolean): unknown =>
  Array.from(reply.matchAll(/\{/gu), (match) => match.index)
    .map((start) => {
      const end = closingIndex(reply, start);
      return end === undefined ? undefined : tryParse(reply.slice(start, end));
    })
    .find((value) => value !== undefined && accept(value));
