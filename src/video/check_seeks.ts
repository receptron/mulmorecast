import { currentAbortSignal } from "../command_signal.js";
import type { CommandRunner } from "../run_command.js";
import { type FirstFrame, NO_FRAME, parseFirstFrame } from "./probe.js";
import { countsPicturesInOrder, type RenderTimeline } from "./render_filter.js";
import type { PlannedSegment } from "./segment_plan.js";
import { buildSeekCheckArgs, landsInTime, type MovieSource, movieVideoSource, type SegmentSeek, seekCandidates, segmentSeek } from "./segment_seek.js";

type FirstFrames = Map<number, Promise<FirstFrame>>;

// A seek the source refuses gives no frame; a cancel is not a refusal, so it still stops the render.
const readFirstFrame = async (run: CommandRunner, source: MovieSource, seek_s: number): Promise<FirstFrame> => {
  try {
    return parseFirstFrame(await run("ffprobe", buildSeekCheckArgs(movieVideoSource(source, seek_s))));
  } catch {
    currentAbortSignal()?.throwIfAborted();
    return NO_FRAME;
  }
};

const firstFrameAt = (run: CommandRunner, source: MovieSource, seek_s: number, firstFrames: FirstFrames): Promise<FirstFrame> => {
  const known = firstFrames.get(seek_s) ?? readFirstFrame(run, source, seek_s);
  firstFrames.set(seek_s, known);
  return known;
};

// The first candidate whose first frame comes in time; no seek (0) needs no check.
const firstInTime = async (
  run: CommandRunner,
  source: MovieSource,
  seek: SegmentSeek,
  candidates: readonly number[],
  firstFrames: FirstFrames,
): Promise<number> => {
  const [candidate_s = 0, ...later] = candidates;
  if (candidate_s === 0) {
    return 0;
  }
  const frame = await firstFrameAt(run, source, candidate_s, firstFrames);
  // A runner that finishes a check after a cancel must not let the render go on.
  currentAbortSignal()?.throwIfAborted();
  if (landsInTime(frame, seek)) {
    return candidate_s;
  }
  return firstInTime(run, source, seek, later, firstFrames);
};

// Each segment's seek point, checked in order, so segments sharing a seek point share its check. Pictures counted by
// their index are counted from the file's start, so those segments do not seek.
export const checkSeeks = async (run: CommandRunner, source: MovieSource, planned: readonly PlannedSegment[], timeline: RenderTimeline): Promise<number[]> => {
  if (countsPicturesInOrder(timeline)) {
    return planned.map(() => 0);
  }
  const firstFrames: FirstFrames = new Map();
  const seeks_s: number[] = [];
  await planned.reduce(async (prior, segment) => {
    await prior;
    const seek = segmentSeek(segment, timeline);
    seeks_s.push(await firstInTime(run, source, seek, seekCandidates(seek.seek_s), firstFrames));
  }, Promise.resolve());
  return seeks_s;
};
