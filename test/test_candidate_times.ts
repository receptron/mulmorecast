import { describe, expect, it } from "vitest";
import { candidateTimes, TOPIC_CANDIDATE_OPTIONS } from "../src/thumbnail/candidate_times.js";

const options = { window_s: 10, perMoment: 3, evenCount: 3, edgeFraction: 0.1 };

describe("candidateTimes", () => {
  it("looks around each moment and across the whole video, sorted and without repeats", () => {
    expect(candidateTimes(100, [50], options)).toEqual([10, 40, 50, 60, 90]);
  });

  it("keeps every time inside the video, clear of both ends", () => {
    const times = candidateTimes(100, [0, 100], options);
    expect(Math.min(...times)).toBe(0.5);
    expect(Math.max(...times)).toBe(99.5);
  });

  it.each([[-5], [500], [Number.NaN]])("ignores a moment outside the video: %s", (moment_s) => {
    expect(candidateTimes(100, [moment_s], options)).toEqual(candidateTimes(100, [], options));
  });

  it("keeps to the moments when no frames are spread over the whole video", () => {
    expect(candidateTimes(100, [50], { ...options, evenCount: 0 })).toEqual([40, 50, 60]);
    expect(candidateTimes(100, [], { ...options, evenCount: 0 })).toEqual([]);
    expect(candidateTimes(100, [500], { ...options, evenCount: 0 })).toEqual([]);
  });

  it("takes a topic thumbnail only from around its moments", () => {
    const times = candidateTimes(600, [300], TOPIC_CANDIDATE_OPTIONS);
    expect(times).toHaveLength(TOPIC_CANDIDATE_OPTIONS.perMoment);
    expect(times.every((time_s) => Math.abs(time_s - 300) <= TOPIC_CANDIDATE_OPTIONS.window_s)).toBe(true);
    expect(candidateTimes(600, [], TOPIC_CANDIDATE_OPTIONS)).toEqual([]);
  });

  it("takes nothing from a video too short to look around in when it keeps to moments and has none", () => {
    expect(candidateTimes(0.8, [], TOPIC_CANDIDATE_OPTIONS)).toEqual([]);
    expect(candidateTimes(0.8, [5], TOPIC_CANDIDATE_OPTIONS)).toEqual([]);
    expect(candidateTimes(0.8, [0.2], TOPIC_CANDIDATE_OPTIONS)).toEqual([0.4]);
  });

  it("takes the middle of a video too short to look around in, and nothing from an empty one", () => {
    expect(candidateTimes(0.8, [], options)).toEqual([0.4]);
    expect(candidateTimes(0, [], options)).toEqual([]);
  });
});
