import path from "node:path";

// "./x.js", "../x.js" and absolute paths are files next to the config; anything else is a package name.
export const isPathSpec = (spec: string): boolean =>
  spec.startsWith("./") || spec.startsWith("../") || spec.startsWith(".\\") || spec.startsWith("..\\") || path.isAbsolute(spec) || path.win32.isAbsolute(spec);
