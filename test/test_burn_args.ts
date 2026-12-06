import { describe, expect, it } from "vitest";
import { buildBurnArgs, quoteFilterPath } from "../src/captions/burn_args.js";

describe("quoteFilterPath", () => {
  it("quotes a plain path", () => {
    expect(quoteFilterPath("/work/a/captions.ass", "posix")).toBe("'/work/a/captions.ass'");
  });

  it("turns Windows separators into slashes and escapes the drive colon", () => {
    expect(quoteFilterPath("C:\\work\\captions.ass", "windows")).toBe(String.raw`'C\:/work/captions.ass'`);
  });

  it("keeps a backslash in a POSIX file name, escaped", () => {
    expect(quoteFilterPath("/work/odd\\dir/c.ass", "posix")).toBe(String.raw`'/work/odd\\dir/c.ass'`);
  });

  it("escapes a quote for both parsers", () => {
    expect(quoteFilterPath("/work/it's.ass", "posix")).toBe(String.raw`'/work/it\'\''s.ass'`);
  });
});

describe("buildBurnArgs", () => {
  it("burns the subtitles into the video and copies the audio", () => {
    const args = buildBurnArgs("in.mp4", { assPath: "/work/c.ass" }, "out.mp4", "posix");
    expect(args).toContain("ass=filename='/work/c.ass'");
    expect(args.join(" ")).toContain("-c:a copy");
    expect(args.at(-1)).toBe("out.mp4");
  });
});
