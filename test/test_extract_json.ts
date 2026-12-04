import { describe, expect, it } from "vitest";
import { isRecord } from "../src/is_record.js";
import { extractJsonObject } from "../src/llm/extract_json.js";

const hasKey = (key: string) => (value: unknown) => isRecord(value) && key in value;

describe("extractJsonObject", () => {
  it.each([
    ["bare", '{"a":1}', { a: 1 }],
    ["fenced", '```json\n{"a":1}\n```', { a: 1 }],
    ["after prose with braces", 'use {a} like this: {"a":1} ok', { a: 1 }],
    ["before prose with braces", '{"a":1}\nnote: {x}', { a: 1 }],
    ["with braces in strings", '{"a":"}{","b":{"c":"\\"}"}}', { a: "}{", b: { c: '"}' } }],
    ["nested", 'x {"a":{"b":[{"c":2}]}} y', { a: { b: [{ c: 2 }] } }],
  ])("finds the object %s", (_name, reply, expected) => {
    expect(extractJsonObject(reply, hasKey("a"))).toEqual(expected);
  });

  it("skips objects that parse but are not accepted", () => {
    expect(extractJsonObject('{"b":1} then {"a":2}', hasKey("a"))).toEqual({ a: 2 });
  });

  it("returns the outer object, not an inner one, when both are accepted", () => {
    expect(extractJsonObject('{"a":{"a":1}}', hasKey("a"))).toEqual({ a: { a: 1 } });
  });

  it.each(["", "no json here", "{ unclosed", '{"a":1', "{a:1}", '["a"]'])("returns undefined for %j", (reply) => {
    expect(extractJsonObject(reply, hasKey("a"))).toBeUndefined();
  });
});
