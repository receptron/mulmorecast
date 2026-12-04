import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, parseConfig } from "../src/providers/config.js";
import { isPathSpec } from "../src/providers/plugin_spec.js";
import { buildRegistry, isProviderDefinition, pickTextProvider, pickTranscriberProvider } from "../src/providers/registry.js";
import type { ProviderDefinition } from "../src/providers/types.js";
import { readWhisperOptions } from "../src/providers/whisper_options.js";
import { DEFAULT_WHISPER_OPTIONS, defaultInitialPrompt } from "../src/transcript/whisper_args.js";

const textProvider = (name: string): ProviderDefinition => ({ kind: "text", name, create: () => ({ name, ask: () => Promise.resolve("") }) });
const transcriberProvider = (name: string): ProviderDefinition => ({
  kind: "transcriber",
  name,
  create: () => ({ name, transcribe: () => Promise.resolve({ language: "ja", segments: [] }) }),
});

describe("parseConfig", () => {
  it("keeps the built-in providers for what the file leaves out", () => {
    expect(parseConfig("{}")).toStrictEqual(DEFAULT_CONFIG);
    expect(parseConfig('{"text": {"provider": "mine"}}')).toStrictEqual({ ...DEFAULT_CONFIG, text: { provider: "mine", options: {} } });
  });

  it("reads plugins and provider options", () => {
    const config = parseConfig('{"plugins": ["./p.js", "pkg"], "transcriber": {"provider": "api", "options": {"model": "x"}}}');
    expect(config.plugins).toStrictEqual(["./p.js", "pkg"]);
    expect(config.transcriber).toStrictEqual({ provider: "api", options: { model: "x" } });
  });

  it.each([
    ["[]", "JSON object"],
    ['{"txt": {}}', 'unknown key "txt"'],
    ['{"plugins": "./p.js"}', "plugins must be a list"],
    ['{"plugins": [""]}', "plugins must be a list"],
    ['{"text": "claude-code"}', "text must be an object"],
    ['{"text": {"provider": ""}}', "text.provider"],
    ['{"transcriber": {"options": []}}', "transcriber.options must be an object"],
    ['{"text": {"provider": null}}', "text.provider"],
    ['{"transcriber": {"options": null}}', "transcriber.options must be an object"],
    ['{"text": {"provider": "claude-code", "option": {}}}', 'unknown key "text.option"'],
    ['{"transcriber": {"providr": "x"}}', 'unknown key "transcriber.providr"'],
  ])("rejects %s", (jsonText, message) => {
    expect(() => parseConfig(jsonText)).toThrow(message);
  });

  it("rejects text that is not JSON", () => {
    expect(() => parseConfig("{")).toThrow(SyntaxError);
  });
});

describe("the provider registry", () => {
  it("picks a provider by kind and name", () => {
    const registry = buildRegistry([textProvider("a"), transcriberProvider("a"), textProvider("b")]);
    expect(pickTextProvider(registry, "b").name).toBe("b");
    expect(pickTranscriberProvider(registry, "a").kind).toBe("transcriber");
  });

  it("names the known providers when the name is unknown", () => {
    const registry = buildRegistry([textProvider("a"), textProvider("b")]);
    expect(() => pickTextProvider(registry, "c")).toThrow('no text provider named "c" (known: a, b)');
    expect(() => pickTranscriberProvider(registry, "a")).toThrow("no transcriber provider");
  });

  it("refuses two providers of one kind with one name", () => {
    expect(() => buildRegistry([textProvider("a"), textProvider("a")])).toThrow('two text providers are named "a"');
  });

  it.each([
    [{ kind: "text", name: "a", create: () => undefined }, true],
    [{ kind: "image", name: "a", create: () => undefined }, false],
    [{ kind: "text", name: " ", create: () => undefined }, false],
    [{ kind: "text", name: "a", create: "fn" }, false],
    [null, false],
    [["text"], false],
  ])("checks a plugin's definition %j", (value, expected) => {
    expect(isProviderDefinition(value)).toBe(expected);
  });
});

describe("readWhisperOptions", () => {
  it("fills in the defaults, with the filler prompt for the default language", () => {
    expect(readWhisperOptions({})).toStrictEqual({ ...DEFAULT_WHISPER_OPTIONS, initialPrompt: defaultInitialPrompt("ja") });
  });

  it("gives no prompt to a language without one, and an explicit prompt wins", () => {
    expect(readWhisperOptions({ language: "en", model: "small" })).toStrictEqual({ model: "small", language: "en" });
    expect(readWhisperOptions({ initialPrompt: "Um." }).initialPrompt).toBe("Um.");
  });

  it("keeps an empty prompt, which turns the default filler prompt off", () => {
    expect(readWhisperOptions({ initialPrompt: "" })).toStrictEqual({ ...DEFAULT_WHISPER_OPTIONS, initialPrompt: "" });
  });

  it.each([
    [{ modle: "small" }, 'unknown option "modle"'],
    [{ model: 3 }, '"model" must be'],
    [{ language: " " }, '"language" must be'],
    [{ model: "" }, '"model" must be'],
    [{ initialPrompt: 1 }, '"initialPrompt" must be a string'],
  ])("rejects %j", (options, message) => {
    expect(() => readWhisperOptions(options)).toThrow(message);
  });
});

describe("isPathSpec", () => {
  it.each([
    ["./p.js", true],
    ["../p.js", true],
    ["/abs/p.js", true],
    ["C:\\p.js", true],
    ["pkg", false],
    ["@scope/pkg", false],
  ])("%s is a path: %s", (spec, expected) => {
    expect(isPathSpec(spec)).toBe(expected);
  });
});
