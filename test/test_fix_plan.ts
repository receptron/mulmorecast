import { describe, expect, it } from "vitest";
import { needsRewrite, parseFixPlan } from "../src/blog/fix_plan.js";

describe("parseFixPlan", () => {
  it("counts the rules and signals", () => {
    expect(parseFixPlan('{"rules":[{},{}],"signals":[{}],"targets":[]}')).toEqual({ ruleCount: 2, signalCount: 1 });
  });

  it.each(['{"rules":"x","signals":null}', "{}"])("counts what is not a list as none: %s", (json) => {
    expect(parseFixPlan(json)).toEqual({ ruleCount: 0, signalCount: 0 });
  });

  it.each(["[]", "null", '"text"'])("rejects output that is not an object: %s", (json) => {
    expect(() => parseFixPlan(json)).toThrow(/not a JSON object/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseFixPlan("{")).toThrow(SyntaxError);
  });
});

describe("needsRewrite", () => {
  it.each([
    [{ ruleCount: 0, signalCount: 0 }, false],
    [{ ruleCount: 1, signalCount: 0 }, true],
    [{ ruleCount: 0, signalCount: 2 }, true],
  ])("%j -> %s", (summary, expected) => {
    expect(needsRewrite(summary)).toBe(expected);
  });
});
