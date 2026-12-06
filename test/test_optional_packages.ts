import { describe, expect, it } from "vitest";
import { BLOG_CHECK_PACKAGES, FACE_DETECTION_PACKAGES, HTML_TELOP_PACKAGES, importOptional, requireOptionalPackages } from "../src/optional_packages.js";

describe("requireOptionalPackages", () => {
  it("passes when every package is installed", () => {
    expect(() => {
      requireOptionalPackages([...FACE_DETECTION_PACKAGES, ...HTML_TELOP_PACKAGES, ...BLOG_CHECK_PACKAGES], "anything");
    }).not.toThrow();
  });

  it("names only the missing ones, and the install command for all of them", () => {
    expect(() => {
      requireOptionalPackages(["playwright-core", "mulmorecast-no-such-package"], "HTML telops");
    }).toThrow(
      'HTML telops needs packages that are not installed: mulmorecast-no-such-package. Install them with "npm install playwright-core mulmorecast-no-such-package"',
    );
  });
});

describe("importOptional", () => {
  it("returns a module of the expected shape", async () => {
    const isPath = (loaded: unknown): loaded is typeof import("node:path") => typeof loaded === "object" && loaded !== null && "join" in loaded;
    expect(typeof (await importOptional("node:path", isPath)).join).toBe("function");
  });

  it("refuses a module of another shape", async () => {
    const never = (loaded: unknown): loaded is never => loaded === undefined;
    await expect(importOptional("node:path", never)).rejects.toThrow("node:path did not provide what mulmorecast uses from it");
  });
});
