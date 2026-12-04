export interface LoudnessWindow {
  start_s: number;
  rmsDb: number;
}

interface ParseState {
  windows: LoudnessWindow[];
  pendingStart_s: number | undefined;
}

const FRAME_TIME_PATTERN = /pts_time:(\S+)/;
const RMS_PREFIX = "lavfi.astats.Overall.RMS_level=";

const parseDb = (text: string): number => {
  const value = Number(text);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
};

const parseFrameStart_s = (text: string): number | undefined => {
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
};

const consumeLine = (state: ParseState, line: string): ParseState => {
  const frameTime = FRAME_TIME_PATTERN.exec(line)?.[1];
  if (frameTime !== undefined) {
    return { windows: state.windows, pendingStart_s: parseFrameStart_s(frameTime) };
  }
  if (!line.startsWith(RMS_PREFIX) || state.pendingStart_s === undefined) {
    return state;
  }
  state.windows.push({ start_s: state.pendingStart_s, rmsDb: parseDb(line.slice(RMS_PREFIX.length).trim()) });
  return { windows: state.windows, pendingStart_s: undefined };
};

// Parses the stdout of `astats=metadata=1:reset=1,ametadata=mode=print:file=-`: a `frame:` line with
// pts_time, followed by the RMS line for that frame. "-inf" and "nan" both mean nothing audible.
export const parseLoudnessWindows = (stdout: string): LoudnessWindow[] =>
  stdout.split(/\r?\n/).reduce<ParseState>(consumeLine, { windows: [], pendingStart_s: undefined }).windows;
