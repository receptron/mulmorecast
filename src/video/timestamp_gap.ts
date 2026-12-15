// MPEG-TS timestamps count 90 kHz ticks in 33 bits and wrap after this long.
export const MPEG_TS_WRAP_S = 2 ** 33 / 90_000;

// How long after from_s the time to_s is. Times that look further apart than half a wrap are one wrap apart: an
// MPEG-TS stream that starts a moment before zero reports a start just under the wrap.
export const timestampGap_s = (from_s: number, to_s: number): number => {
  const gap_s = to_s - from_s;
  return gap_s - MPEG_TS_WRAP_S * Math.round(gap_s / MPEG_TS_WRAP_S);
};
