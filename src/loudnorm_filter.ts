// loudnorm turns audio that is silent throughout into NaN samples, which no encoder accepts; this makes them silence again.
const FINITE_SAMPLES = "aeval=exprs='if(isnan(val(ch))+isinf(val(ch)),0,val(ch))':c=same";

export const buildLoudnormFilters = (integratedLufs: number, truePeakDb: number, loudnessRangeLu: number): string =>
  `loudnorm=I=${String(integratedLufs)}:TP=${String(truePeakDb)}:LRA=${String(loudnessRangeLu)},${FINITE_SAMPLES}`;
