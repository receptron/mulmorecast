import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../src/atomic_write.js";
import { parseEditMap, renderWithEditMap, serializeEditMap } from "../src/review/edit_map.js";
import { buildOutputPaths } from "../src/outputs.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-atomic-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const MAP = { frameRate: { numerator: 25, denominator: 1 }, frameRanges: [{ first: 0, last: 9 }] };

describe("writeFileAtomic", () => {
  it("replaces the file and leaves no temp file behind", async () => {
    const filePath = path.join(workDir, "edits.json");
    writeFileSync(filePath, "old");
    await writeFileAtomic(filePath, "new");
    expect(readFileSync(filePath, "utf8")).toBe("new");
    expect(readdirSync(workDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("fails without leaving a temp file when the folder is missing", async () => {
    await expect(writeFileAtomic(path.join(workDir, "missing", "edits.json"), "x")).rejects.toThrow();
    expect(readdirSync(workDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});

describe("renderWithEditMap", () => {
  it("writes the map only after the render succeeds", async () => {
    const mapPath = path.join(workDir, "ok.map.json");
    const seenDuringRender: boolean[] = [];
    writeFileSync(mapPath, serializeEditMap({ ...MAP, frameRanges: [{ first: 100, last: 199 }] }));
    const result = await renderWithEditMap(
      mapPath,
      () => {
        seenDuringRender.push(readdirSync(workDir).includes("ok.map.json"));
        return Promise.resolve(MAP);
      },
      (rendered) => rendered,
    );
    expect(result).toBe(MAP);
    expect(seenDuringRender).toEqual([false]);
    expect(parseEditMap(readFileSync(mapPath, "utf8"))).toStrictEqual(MAP);
  });

  it("leaves no map when the render fails, so an old one cannot describe a new video", async () => {
    const mapPath = path.join(workDir, "failed.map.json");
    writeFileSync(mapPath, serializeEditMap(MAP));
    await expect(
      renderWithEditMap(
        mapPath,
        () => Promise.reject(new Error("ffmpeg failed")),
        () => MAP,
      ),
    ).rejects.toThrow("ffmpeg failed");
    expect(readdirSync(workDir)).not.toContain("failed.map.json");
  });

  it("is named where review looks for it: beside the edited video", () => {
    const editedVideo = buildOutputPaths("talk.mp4", "out").video;
    expect(buildOutputPaths(editedVideo, "out").editMap).toBe(path.join("out", "talk.edited.map.json"));
  });
});
