import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CLAUDE_CODE, WHISPER_CPP } from "../src/providers/builtin.js";
import { CONFIG_FILE_NAME, loadToolkit } from "../src/providers/load_toolkit.js";
import type { CommandRunner } from "../src/run_command.js";

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-toolkit-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

let dirCount = 0;
const makeDir = (files: Record<string, string>): string => {
  dirCount += 1;
  const dir = path.join(testDir, String(dirCount));
  Object.entries(files).forEach(([name, content]) => {
    const filePath = path.join(dir, name);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content);
  });
  mkdirSync(dir, { recursive: true });
  return dir;
};

// Echoes the options it was created with, so a test can see what reached the provider.
const ECHO_PLUGIN = `
export const providers = [
  { kind: "text", name: "echo", create: (options) => ({ name: "echo", ask: async (prompt) => JSON.stringify({ prompt, options }) }) },
  { kind: "transcriber", name: "echo-words", create: (options) => ({ name: JSON.stringify(options), transcribe: async () => ({ language: "en", segments: [] }) }) },
];
`;

const failingRunner: CommandRunner = () => Promise.reject(new Error("no command should run"));

describe("loadToolkit", () => {
  it("uses the built-in providers when there is no config file", async () => {
    const tools = await loadToolkit({ cwd: makeDir({}), run: failingRunner });
    expect(tools.text.name).toBe(CLAUDE_CODE);
    expect(tools.transcriber.name).toBe(WHISPER_CPP);
  });

  it("reports a config file that was named and is missing", async () => {
    const dir = makeDir({});
    await expect(loadToolkit({ cwd: dir, configPath: "missing.json" })).rejects.toThrow(path.join(dir, "missing.json"));
  });

  it("reports a broken config file in the working directory", async () => {
    await expect(loadToolkit({ cwd: makeDir({ [CONFIG_FILE_NAME]: '{"txt": 1}' }) })).rejects.toThrow('unknown key "txt"');
  });

  it("loads a plugin next to the config and gives the provider its options", async () => {
    const config = { plugins: ["./plugins/echo.mjs"], text: { provider: "echo", options: { temperature: 0 } } };
    const dir = makeDir({ "conf/my.json": JSON.stringify(config), "conf/plugins/echo.mjs": ECHO_PLUGIN });
    const tools = await loadToolkit({ cwd: dir, configPath: "conf/my.json", run: failingRunner });
    await expect(tools.text.ask("hi")).resolves.toBe(JSON.stringify({ prompt: "hi", options: { temperature: 0 } }));
    expect(tools.transcriber.name).toBe(WHISPER_CPP);
  });

  it("lets the command-line transcriber options win over the config's", async () => {
    const config = { plugins: ["./echo.mjs"], transcriber: { provider: "echo-words", options: { model: "a", language: "ja" } } };
    const dir = makeDir({ [CONFIG_FILE_NAME]: JSON.stringify(config), "echo.mjs": ECHO_PLUGIN });
    const tools = await loadToolkit({ cwd: dir, transcriberOptions: { model: "b" } });
    expect(JSON.parse(tools.transcriber.name)).toStrictEqual({ model: "b", language: "ja" });
  });

  it("resolves a package plugin from the config's directory", async () => {
    const config = { plugins: ["mulmorecast-provider-echo"], text: { provider: "echo" } };
    const dir = makeDir({
      [CONFIG_FILE_NAME]: JSON.stringify(config),
      "node_modules/mulmorecast-provider-echo/package.json": '{"name": "mulmorecast-provider-echo", "main": "index.mjs"}',
      "node_modules/mulmorecast-provider-echo/index.mjs": ECHO_PLUGIN,
    });
    expect((await loadToolkit({ cwd: dir })).text.name).toBe("echo");
  });

  it.each([
    ["a module that cannot be loaded", { plugins: ["./nowhere.mjs"] }, {}, 'cannot load the plugin "./nowhere.mjs"'],
    ["a package that is not installed", { plugins: ["mulmorecast-provider-missing"] }, {}, 'cannot load the plugin "mulmorecast-provider-missing"'],
    ["a module without providers", { plugins: ["./p.mjs"] }, { "p.mjs": "export const other = 1;" }, "must export providers"],
    ["an empty provider list", { plugins: ["./p.mjs"] }, { "p.mjs": "export const providers = [];" }, "must export providers"],
    [
      "a provider that takes a built-in's name",
      { plugins: ["./p.mjs"] },
      { "p.mjs": 'export const providers = [{ kind: "text", name: "claude-code", create: () => ({}) }];' },
      'two text providers are named "claude-code"',
    ],
    [
      "a provider that creates the wrong object",
      { plugins: ["./p.mjs"], text: { provider: "bad" } },
      { "p.mjs": 'export const providers = [{ kind: "text", name: "bad", create: () => ({ name: "bad" }) }];' },
      'the text provider "bad" did not create a text model',
    ],
    ["an unknown provider name", { text: { provider: "nope" } }, {}, 'no text provider named "nope" (known: claude-code)'],
    ["an unknown whisper option", { transcriber: { options: { modle: "x" } } }, {}, 'unknown option "modle"'],
  ])("rejects %s", async (_label, config, files, message) => {
    const dir = makeDir({ [CONFIG_FILE_NAME]: JSON.stringify(config), ...files });
    await expect(loadToolkit({ cwd: dir })).rejects.toThrow(message);
  });
});
