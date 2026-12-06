import { mkdir } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./atomic_write.js";
import { decideHandFixes, type HandFixOrigin } from "./hand_fixes.js";
import { setAside } from "./set_aside.js";
import { readIfPresent } from "./side_files.js";

// Where a generated file is kept so a fix from the review page is used again.
export interface HandFixSaving {
  path: string;
  regenerate: boolean;
  warn: (message: string) => void;
}

// How one kind of generated file is read and written, and what a set-aside warning says about it.
export interface HandFixFile<Made, Saved extends Made & HandFixOrigin> {
  parse: (text: string) => Saved;
  serialize: (file: Made & HandFixOrigin) => string;
  keep: (saved: Saved) => Made;
  setAsideWarning: (filePath: string, keptPath: string) => string;
}

// A hand-fixed file is used again while what it was made from is unchanged; otherwise it is kept aside and made again.
// Either way the file is written with this run's source, marked hand-fixed only when it was used again.
export const reuseOrGenerate = async <Made, Saved extends Made & HandFixOrigin>(
  saving: HandFixSaving,
  source: string,
  file: HandFixFile<Made, Saved>,
  generate: () => Promise<Made>,
): Promise<{ made: Made; reused: boolean }> => {
  const saved = await readIfPresent(saving.path, file.parse);
  const decision = decideHandFixes(saved, source, saving.regenerate);
  if (decision.setsAsideHandFixes) {
    saving.warn(file.setAsideWarning(saving.path, await setAside(saving.path)));
  }
  const reused = saved !== undefined && decision.plan === "reuse";
  const made = reused ? file.keep(saved) : await generate();
  await mkdir(path.dirname(saving.path), { recursive: true });
  await writeFileAtomic(saving.path, file.serialize({ ...made, madeFrom: source, ...(reused ? { handFixed: true } : {}) }));
  return { made, reused };
};
