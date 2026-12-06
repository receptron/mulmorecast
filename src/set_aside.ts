import { constants } from "node:fs";
import { copyFile } from "node:fs/promises";

// Where hand fixes go when a run generates the file again: <name>.old.json beside it, then .old-2.json and on, so an
// earlier set of fixes is never written over.
export const setAsidePath = (dataPath: string, attempt = 1): string =>
  dataPath.replace(/\.json$/u, "") + (attempt === 1 ? ".old.json" : `.old-${String(attempt)}.json`);

const isAlreadyThere = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "EEXIST";

const MAX_SET_ASIDE = 100;

export const setAside = async (dataPath: string, attempt = 1): Promise<string> => {
  const target = setAsidePath(dataPath, attempt);
  try {
    await copyFile(dataPath, target, constants.COPYFILE_EXCL);
    return target;
  } catch (error) {
    if (isAlreadyThere(error) && attempt < MAX_SET_ASIDE) {
      return setAside(dataPath, attempt + 1);
    }
    throw error;
  }
};
