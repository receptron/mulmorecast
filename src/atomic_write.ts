import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";

// Readers see the old file or the new one, never a half-written one: the text goes to a temp file renamed over it.
export const writeFileAtomic = async (filePath: string, text: string): Promise<void> => {
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, text);
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
};
