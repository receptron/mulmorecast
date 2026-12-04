import { describe, expect, it } from "vitest";
import { buildBurnArgs, quoteFilterPath } from "../src/captions/burn_args.js";

describe("quoteFilterPath", () => {
  it("quotes a plain path", () => {
    expect(quoteFilterPath("/work/a/captions.ass")).toBe("'/work/a/captions.ass'");
  });

  it("escapes a colon for the option parser", () => {
    expect(quoteFilterPath("C:\\work\\captions.ass")).toBe(String.raw`'C\:/work/captions.ass'`);
  });

  it("escapes a quote for both parsers", () => {
    expect(quoteFilterPath("/work/it's.ass")).toBe(String.raw`'/work/it\'\''s.ass'`);
  });
});

describe("buildBurnArgs", () => {
  it("burns the subtitles into the video and copies the audio", () => {
    const args = buildBurnArgs("in.mp4", "/work/c.ass", "out.mp4");
    expect(args).toContain("ass=filename='/work/c.ass'");
    expect(args.join(" ")).toContain("-c:a copy");
    expect(args.at(-1)).toBe("out.mp4");
  });
});
