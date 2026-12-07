import path from "node:path";

// The edited videos a final render in this process is writing. A render rewrites the edit map and the captions a fix
// is placed by, so a fix saved meanwhile would be lost or land on the old words.
const rendering = new Set<string>();

const keyOf = (editedVideoPath: string): string => path.resolve(editedVideoPath);

export const isRenderingInto = (editedVideoPath: string): boolean => rendering.has(keyOf(editedVideoPath));

export const holdRenderLock = async <Result>(editedVideoPath: string, work: () => Promise<Result>): Promise<Result> => {
  const key = keyOf(editedVideoPath);
  if (rendering.has(key)) {
    throw new Error(`a final render of ${editedVideoPath} is already running`);
  }
  rendering.add(key);
  try {
    return await work();
  } finally {
    rendering.delete(key);
  }
};
