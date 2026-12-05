export interface CandidateOptions {
  // Frames are looked for this far either side of each moment Claude picked.
  window_s: number;
  perMoment: number;
  // Frames spread over the whole video as well, skipping the very start and end, in case no moment has a good face;
  // 0 keeps to the moments.
  evenCount: number;
  edgeFraction: number;
}

export const DEFAULT_CANDIDATE_OPTIONS: CandidateOptions = { window_s: 15, perMoment: 8, evenCount: 16, edgeFraction: 0.05 };

// A thumbnail about one topic takes its picture only from around the moments the model found for it.
export const TOPIC_CANDIDATE_OPTIONS: CandidateOptions = { ...DEFAULT_CANDIDATE_OPTIONS, evenCount: 0 };

// A frame is read with neighbours a fraction of a second either side, so candidates keep clear of both ends.
const END_MARGIN_S = 0.5;

const spread = (from_s: number, to_s: number, count: number): number[] => {
  if (count <= 1) {
    return count === 1 ? [(from_s + to_s) / 2] : [];
  }
  return Array.from({ length: count }, (_unused, index) => from_s + ((to_s - from_s) * index) / (count - 1));
};

export const candidateTimes = (duration_s: number, moments_s: readonly number[], options: CandidateOptions = DEFAULT_CANDIDATE_OPTIONS): number[] => {
  const first_s = END_MARGIN_S;
  const last_s = duration_s - END_MARGIN_S;
  const usable = moments_s.filter((moment_s) => Number.isFinite(moment_s) && moment_s >= 0 && moment_s <= duration_s);
  if (last_s <= first_s) {
    const hasSource = usable.length > 0 || options.evenCount > 0;
    return duration_s > 0 && hasSource ? [duration_s / 2] : [];
  }
  const clamp = (time_s: number): number => Math.min(last_s, Math.max(first_s, time_s));
  const aroundMoments = usable.flatMap((moment_s) => spread(clamp(moment_s - options.window_s), clamp(moment_s + options.window_s), options.perMoment));
  const overWhole = spread(clamp(duration_s * options.edgeFraction), clamp(duration_s * (1 - options.edgeFraction)), options.evenCount);
  const times = [...aroundMoments, ...overWhole];
  return [...new Set(times.map((time_s) => Math.round(time_s * 100) / 100))].toSorted((first, second) => first - second);
};
