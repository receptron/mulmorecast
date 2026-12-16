import { describe, expect, it } from "vitest";
import { nextStepsFor } from "../src/review/review_session.js";

describe("nextStepsFor", () => {
  const steps = nextStepsFor("talk.mp4", "out", "out/talk.edited.mp4");

  it.each(Object.entries(steps).filter(([, advice]) => advice.includes("mulmorecast captions")))(
    "asks %s to run captions with the same rules, style and config, which the hand fixes are kept under",
    (_name, advice) => {
      // Only the command's own flags count, not a mention of the button's config before it.
      const command = advice.slice(advice.indexOf("mulmorecast captions"));
      expect(command).toContain("out/talk.edited.mp4 out");
      expect(["--caption-rules", "--style", "--config"].filter((flag) => !command.includes(flag))).toEqual([]);
    },
  );

  it("covers every step that runs captions", () => {
    expect(
      Object.entries(steps)
        .filter(([, advice]) => advice.includes("mulmorecast captions"))
        .map(([name]) => name),
    ).toEqual(["afterEdit", "afterCorrections", "afterCaptionFixes"]);
  });
});
