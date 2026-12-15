import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOutputPaths, OUTPUT_KINDS } from "../src/outputs.js";

describe("buildOutputPaths", () => {
  it("derives one path per output kind from the video base name", () => {
    const outputPaths = buildOutputPaths("/videos/talk.mov", "out");
    expect(outputPaths).toEqual({
      video: path.join("out", "talk.edited.mp4"),
      transcript: path.join("out", "talk.transcript.json"),
      podcast: path.join("out", "talk.podcast.mp3"),
      podcastOutline: path.join("out", "talk.podcast.json"),
      thumbnail: path.join("out", "talk.thumbnail.jpg"),
      thumbnailPlan: path.join("out", "talk.thumbnail.json"),
      blog: path.join("out", "talk.blog.md"),
      captions: path.join("out", "talk.srt"),
      captionedVideo: path.join("out", "talk.captioned.mp4"),
      edits: path.join("out", "talk.edits.json"),
      telops: path.join("out", "talk.telops.json"),
      editMap: path.join("out", "talk.map.json"),
      captionsData: path.join("out", "talk.captions.json"),
      reference: path.join("out", "talk.reference.json"),
      shorts: path.join("out", "talk.shorts.json"),
      youtube: path.join("out", "talk.youtube.md"),
      shortsText: path.join("out", "talk.shorts.md"),
    });
  });

  it("covers every output kind", () => {
    const outputPaths = buildOutputPaths("talk.mp4", "out");
    expect(new Set(Object.keys(outputPaths))).toEqual(new Set(OUTPUT_KINDS));
  });

  it("keeps dots inside the base name", () => {
    expect(buildOutputPaths("my.talk.v2.mp4", "out").blog).toBe(path.join("out", "my.talk.v2.blog.md"));
  });

  it("handles a file without an extension", () => {
    expect(buildOutputPaths("talk", "out").video).toBe(path.join("out", "talk.edited.mp4"));
  });

  it("trims surrounding whitespace", () => {
    expect(buildOutputPaths("  talk.mp4 ", "out").podcast).toBe(path.join("out", "talk.podcast.mp3"));
  });

  it.each(["", "   ", "/"])("rejects an input with no base name: %j", (input) => {
    expect(() => buildOutputPaths(input, "out")).toThrow(/cannot derive a base name/);
  });
});
