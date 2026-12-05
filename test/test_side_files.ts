import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseTelopsFile } from "../src/captions/hand_telops.js";
import { readIfPresent, writeEditedTelops } from "../src/side_files.js";
import { parseHandEdits } from "../src/video/hand_edits.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-side-files-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// Keep 2-4 s and 10-20 s at 25 fps.
const CLOCK = {
  frameRanges: [
    { first: 50, last: 99 },
    { first: 250, last: 499 },
  ],
  frameRate: { numerator: 25, denominator: 1 },
};

describe("readIfPresent", () => {
  it("returns undefined for a missing file", async () => {
    expect(await readIfPresent(path.join(workDir, "none.json"), parseTelopsFile)).toBeUndefined();
  });

  it("parses a file that exists", async () => {
    const filePath = path.join(workDir, "ok.telops.json");
    writeFileSync(filePath, '[{"start_s": 1, "text": "本題"}]');
    expect(await readIfPresent(filePath, parseTelopsFile)).toEqual([{ start_s: 1, text: "本題" }]);
  });

  it("names the file when it cannot be parsed, with the chosen verb", async () => {
    const filePath = path.join(workDir, "bad.telops.json");
    writeFileSync(filePath, "{}");
    await expect(readIfPresent(filePath, parseTelopsFile)).rejects.toThrow(`cannot use ${filePath}: expected a list`);
    await expect(readIfPresent(filePath, parseTelopsFile, "read")).rejects.toThrow(`cannot read ${filePath}: expected a list`);
  });

  it("reports a path it cannot read instead of treating it as missing", async () => {
    await expect(readIfPresent(workDir, parseTelopsFile)).rejects.toThrow(`cannot use ${workDir}`);
  });
});

describe("writeEditedTelops", () => {
  it("writes the kept telops on the edited clock and warns for the ones in a cut", async () => {
    const telopsPath = path.join(workDir, "kept.telops.json");
    const warnings: string[] = [];
    const edits = parseHandEdits('{"telops": [{"at": "0:03", "text": "冒頭"}, {"at": "0:06", "text": "消える"}]}');
    await writeEditedTelops(edits, CLOCK, telopsPath, (message) => warnings.push(message));
    expect(parseTelopsFile(readFileSync(telopsPath, "utf8"))).toEqual([{ start_s: 1, text: "冒頭" }]);
    expect(warnings).toEqual(["telop at 0:06 falls in a cut, not shown: 消える"]);
  });

  it("overwrites an earlier list with an empty one when the edits have no telops", async () => {
    const telopsPath = path.join(workDir, "stale.telops.json");
    writeFileSync(telopsPath, '[{"start_s": 1, "text": "古い"}]');
    await writeEditedTelops({ cuts: [], telops: [], corrections: [] }, CLOCK, telopsPath, () => undefined);
    expect(parseTelopsFile(readFileSync(telopsPath, "utf8"))).toEqual([]);
  });
});
