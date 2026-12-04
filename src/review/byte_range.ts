export interface ByteRange {
  start: number;
  // Inclusive, as Content-Range counts it.
  end: number;
}

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/u;

// A single "bytes=" range clipped to the file; undefined serves the whole file, "unsatisfiable" a 416.
export const parseByteRange = (header: string | undefined, size: number): ByteRange | "unsatisfiable" | undefined => {
  const match = header === undefined ? null : SINGLE_RANGE.exec(header.trim());
  if (match === null) {
    return undefined;
  }
  const [, startText = "", endText = ""] = match;
  if (startText === "" && endText === "") {
    return undefined;
  }
  if (startText === "") {
    const suffix = Number(endText);
    return suffix === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startText);
  const end = endText === "" ? size - 1 : Math.min(Number(endText), size - 1);
  return start >= size || end < start ? "unsatisfiable" : { start, end };
};
