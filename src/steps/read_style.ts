import { readFile } from "node:fs/promises";

// No path is the default style; a file that cannot be read or parsed is an error naming it.
export const readStyle = async <Style>(stylePath: string | undefined, fallback: Style, parse: (jsonText: string) => Style): Promise<Style> => {
  if (stylePath === undefined) {
    return fallback;
  }
  try {
    return parse(await readFile(stylePath, "utf8"));
  } catch (error) {
    throw new Error(`cannot use the style in ${stylePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};
