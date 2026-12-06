import { describe, expect, it } from "vitest";
import { buildFaceGrabArgs, buildGrabArgs, buildThumbnailArgs, buildThumbnailAss, buildThumbnailFilter } from "../src/thumbnail/thumbnail_render.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import { DEFAULT_THUMBNAIL_STYLE } from "../src/thumbnail/thumbnail_style.js";

const composition = { crop: { left: 0.1, top: 0.05, width: 0.8, height: 0.8 }, textAtTop: true };

describe("buildThumbnailAss", () => {
  it("draws the catch line on a 720p canvas, broken into lines, at the side away from the face", () => {
    const ass = buildThumbnailAss("仕様書の3分の1でコードが書ける", DEFAULT_THUMBNAIL_STYLE, true);
    expect(ass).toContain("PlayResX: 1280");
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:01.00,Catch,,0,0,0,,仕様書の3分の1で\\Nコードが書ける");
    expect(ass).toMatch(/Style: Catch,Hiragino Sans,118,.*,8,40,40,36,1/u);
    expect(buildThumbnailAss("短い", DEFAULT_THUMBNAIL_STYLE, false)).toMatch(/Style: Catch,.*,2,40,40,36,1/u);
  });

  it("fits the longest catch line in two lines at the default style", () => {
    const longest = Array.from("週末に書いた設計書を月曜には捨てて作り直しました").slice(0, MAX_CATCH_CHARS).join("");
    const dialogue =
      buildThumbnailAss(longest, DEFAULT_THUMBNAIL_STYLE, false)
        .split("\n")
        .find((line) => line.startsWith("Dialogue:")) ?? "";
    expect(dialogue.split("\\N")).toHaveLength(2);
  });
});

describe("buildThumbnailFilter", () => {
  it("crops towards the face, fills 1280x720, darkens the band on the text side and draws the text last", () => {
    const filter = buildThumbnailFilter(DEFAULT_THUMBNAIL_STYLE, composition, { assPath: "/work/catch.ass" }, "posix");
    expect(filter.startsWith("crop=iw*0.8000:ih*0.8000:iw*0.1000:ih*0.0500,scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720")).toBe(true);
    expect(filter).toContain("drawbox=x=0:y=0:w=iw:h=300:color=black@0.45:t=fill");
    expect(filter.endsWith("ass=filename='/work/catch.ass'")).toBe(true);
  });

  it("puts the band at the bottom when the text is there, and leaves it out at zero opacity", () => {
    expect(buildThumbnailFilter(DEFAULT_THUMBNAIL_STYLE, { ...composition, textAtTop: false }, { assPath: "/work/a.ass" })).toContain("drawbox=x=0:y=ih-300");
    expect(buildThumbnailFilter({ ...DEFAULT_THUMBNAIL_STYLE, bandOpacity: 0 }, composition, { assPath: "/work/a.ass" })).not.toContain("drawbox");
  });
});

describe("ffmpeg arguments", () => {
  it("writes one JPEG frame from the chosen time", () => {
    const args = buildThumbnailArgs("in.mp4", 12.3456, "null", "out.jpg");
    expect(args.join(" ")).toContain("-ss 12.346 -i in.mp4 -frames:v 1 -vf null");
    expect(args.at(-1)).toBe("out.jpg");
  });

  it("grabs three grey frames starting a step before the candidate, never before zero", () => {
    expect(buildGrabArgs("in.mp4", 10, "g.raw").join(" ")).toContain("-ss 9.800 -i in.mp4 -vf fps=5,scale=320:180,format=gray -frames:v 3 -f rawvideo g.raw");
    expect(buildGrabArgs("in.mp4", 0.1, "g.raw")).toContain("0.000");
  });

  it("grabs one colour frame for the face detector", () => {
    expect(buildFaceGrabArgs("in.mp4", 3, "c.raw").join(" ")).toContain("-vf scale=640:360,format=rgb24 -f rawvideo c.raw");
  });
});
