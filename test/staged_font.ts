import { existsSync } from "node:fs";
import path from "node:path";

// Whether the fontsdir a filter graph names held the first staged font when ffmpeg was given the graph.
export const firstFontStaged = (graph: string): boolean => {
  const quoted = /fontsdir='([^']+)'/u.exec(graph)?.[1];
  return quoted !== undefined && existsSync(path.join(quoted.replaceAll(/\\(.)/gu, "$1"), "font-0.ttf"));
};
