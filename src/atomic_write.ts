import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const replaceThroughTemp = async (filePath: string, tempPath: string, write: (tempPath: string) => Promise<void>): Promise<void> => {
  try {
    await write(tempPath);
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
};

// Readers see the old file or the new one, never a half-written one: the text goes to a temp file renamed over it.
export const writeFileAtomic = (filePath: string, text: string): Promise<void> =>
  replaceThroughTemp(filePath, `${filePath}.${randomUUID()}.tmp`, async (tempPath) => writeFile(tempPath, text));

// The same for a file a command writes; the temp file keeps the extension, which ffmpeg reads the format from.
export const renderFileAtomic = (filePath: string, render: (tempPath: string) => Promise<void>): Promise<void> => {
  const extension = path.extname(filePath);
  return replaceThroughTemp(filePath, `${filePath.slice(0, filePath.length - extension.length)}.${randomUUID()}.tmp${extension}`, render);
};
