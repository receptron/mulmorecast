// An id given twice is ambiguous, so neither answer is used for it.
export const keepUniqueIds = <T>(entries: readonly (readonly [number, T])[]): Map<number, T> => {
  const counts = entries.reduce((seen, [id]) => seen.set(id, (seen.get(id) ?? 0) + 1), new Map<number, number>());
  return new Map(entries.filter(([id]) => counts.get(id) === 1));
};
