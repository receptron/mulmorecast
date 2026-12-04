import { describe, expect, it } from "vitest";
import { isRecord } from "../src/is_record.js";
import { extractJsonObject } from "../src/llm/extract_json.js";

const hasKey = (key: string) => (value: unknown) => isRecord(value) && key in value;
const hasTitle = hasKey("title");

describe("extractJsonObject", () => {
  it.each([
    ["bare", '{"title":1}', { title: 1 }],
    ["fenced", '```json\n{"title":1}\n```', { title: 1 }],
    ["after prose with braces", 'use {title} like this: {"title":1} ok', { title: 1 }],
    ["before prose with braces", '{"title":1}\nnote: {other}', { title: 1 }],
    ["with braces in strings", '{"title":"}{","body":{"note":"\\"}"}}', { title: "}{", body: { note: '"}' } }],
    ["nested", 'x {"title":{"list":[{"item":2}]}} y', { title: { list: [{ item: 2 }] } }],
  ])("finds the object %s", (_name, reply, expected) => {
    expect(extractJsonObject(reply, hasTitle)).toEqual(expected);
  });

  it("skips objects that parse but are not accepted", () => {
    expect(extractJsonObject('{"other":1} then {"title":2}', hasTitle)).toEqual({ title: 2 });
  });

  it("returns the outer object, not an inner one, when both are accepted", () => {
    expect(extractJsonObject('{"title":{"title":1}}', hasTitle)).toEqual({ title: { title: 1 } });
  });

  it.each(["", "no json here", "{ unclosed", '{"title":1', "{title:1}", '["title"]'])("returns undefined for %j", (reply) => {
    expect(extractJsonObject(reply, hasTitle)).toBeUndefined();
  });
});
