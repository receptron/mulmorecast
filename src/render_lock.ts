import path from "node:path";

// The edited videos a final render in this process is writing, and the text fixes being saved beside them. A render
// rewrites the edit map and the captions a fix is placed by, so a fix saved meanwhile would be lost or land on the old
// words: a save is refused while a render runs, and a render waits for the saves already under way.
const rendering = new Set<string>();
const savesUnderWay = new Map<string, Set<Promise<unknown>>>();

const keyOf = (editedVideoPath: string): string => path.resolve(editedVideoPath);

export const isRenderingInto = (editedVideoPath: string): boolean => rendering.has(keyOf(editedVideoPath));

const settled = async (saves: ReadonlySet<Promise<unknown>> | undefined): Promise<void> => {
  await Promise.allSettled([...(saves ?? [])]);
};

export const holdRenderLock = async <Result>(editedVideoPath: string, work: () => Promise<Result>): Promise<Result> => {
  const key = keyOf(editedVideoPath);
  if (rendering.has(key)) {
    throw new Error(`a final render of ${editedVideoPath} is already running`);
  }
  rendering.add(key);
  try {
    await settled(savesUnderWay.get(key));
    return await work();
  } finally {
    rendering.delete(key);
  }
};

// The check and the start of the save happen in one turn, so no render can begin between them.
export const holdSaveLease = async <Result>(editedVideoPath: string, refuse: () => Error, work: () => Promise<Result>): Promise<Result> => {
  const key = keyOf(editedVideoPath);
  if (rendering.has(key)) {
    throw refuse();
  }
  const saving = work();
  const saves = savesUnderWay.get(key) ?? new Set<Promise<unknown>>();
  savesUnderWay.set(key, saves.add(saving));
  try {
    return await saving;
  } finally {
    saves.delete(saving);
    if (saves.size === 0) {
      savesUnderWay.delete(key);
    }
  }
};
