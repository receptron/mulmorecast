// sums[i] is the sum of the first i values, so the sum over [from, to) is sumBetween(sums, from, to).
export const prefixSums = (values: readonly number[]): number[] =>
  values.reduce<number[]>(
    (sums, value) => {
      sums.push((sums.at(-1) ?? 0) + value);
      return sums;
    },
    [0],
  );

export const sumBetween = (sums: readonly number[], from: number, to: number): number => (sums.at(to) ?? 0) - (sums.at(from) ?? 0);
