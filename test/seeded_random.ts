// A small deterministic generator, so a failure names the seed and run that found it.
export const seededRandom = (seed: number): (() => number) => {
  const state = { value: seed };
  return () => {
    state.value = (Math.imul(state.value, 1_103_515_245) + 12_345) & 0x7f_ff_ff_ff;
    return state.value / 2_147_483_648;
  };
};
