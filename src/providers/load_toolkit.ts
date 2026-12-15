import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isRecord } from "../is_record.js";
import { type CommandRunner, runCommand } from "../run_command.js";
import { BUILTIN_PROVIDERS } from "./builtin.js";
import { DEFAULT_CONFIG, type MulmorecastConfig, parseConfig } from "./config.js";
import { createOpenAiReference } from "./openai_reference.js";
import { isPathSpec } from "./plugin_spec.js";
import { readReferenceSettings } from "./reference_request.js";
import {
  buildRegistry,
  isProviderDefinition,
  isTextModel,
  isTranscriber,
  pickTextProvider,
  pickTranscriberProvider,
  type ProviderRegistry,
} from "./registry.js";
import type { ProviderDefinition, ProviderOptions, Toolkit } from "./types.js";

export const CONFIG_FILE_NAME = "mulmorecast.config.json";

interface LoadedConfig {
  config: MulmorecastConfig;
  baseDir: string;
}

const isMissingFile = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

// Without --config, a mulmorecast.config.json in the working directory is used if there is one.
const readConfig = async (configPath: string | undefined, cwd: string): Promise<LoadedConfig> => {
  const filePath = path.resolve(cwd, configPath ?? CONFIG_FILE_NAME);
  try {
    return { config: parseConfig(await readFile(filePath, "utf8")), baseDir: path.dirname(filePath) };
  } catch (error) {
    if (configPath === undefined && isMissingFile(error)) {
      return { config: DEFAULT_CONFIG, baseDir: cwd };
    }
    throw new Error(`cannot use the config ${filePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

// A package is resolved from the config's directory, where the user installed it, not from mulmorecast's own.
const pluginUrl = (spec: string, baseDir: string): string =>
  pathToFileURL(isPathSpec(spec) ? path.resolve(baseDir, spec) : createRequire(path.join(baseDir, CONFIG_FILE_NAME)).resolve(spec)).href;

const loadModule = async (spec: string, baseDir: string): Promise<unknown> => {
  try {
    return await import(pluginUrl(spec, baseDir));
  } catch (error) {
    throw new Error(`cannot load the plugin "${spec}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

const importPlugin = async (spec: string, baseDir: string): Promise<ProviderDefinition[]> => {
  const loaded = await loadModule(spec, baseDir);
  const providers = isRecord(loaded) ? loaded["providers"] : undefined;
  if (!Array.isArray(providers) || providers.length === 0 || !providers.every(isProviderDefinition)) {
    throw new Error(`the plugin "${spec}" must export providers: a list of {kind: "text" | "transcriber", name, create}`);
  }
  return providers.filter(isProviderDefinition);
};

const loadRegistry = async (config: MulmorecastConfig, baseDir: string): Promise<ProviderRegistry> => {
  const pluginProviders = await Promise.all(config.plugins.map((spec) => importPlugin(spec, baseDir)));
  return buildRegistry([...BUILTIN_PROVIDERS, ...pluginProviders.flat()]);
};

export interface ToolkitRequest {
  configPath?: string | undefined;
  cwd?: string;
  run?: CommandRunner;
  // Options from the command line; they win over the config's transcriber options.
  transcriberOptions?: ProviderOptions;
}

// Returned objects are checked as well as the definitions: create() is plugin code.
const buildToolkit = (registry: ProviderRegistry, config: MulmorecastConfig, run: CommandRunner, transcriberOptions: ProviderOptions = {}): Toolkit => {
  const text: unknown = pickTextProvider(registry, config.text.provider).create(config.text.options, { run });
  const transcriber: unknown = pickTranscriberProvider(registry, config.transcriber.provider).create(
    { ...config.transcriber.options, ...transcriberOptions },
    { run },
  );
  if (!isTextModel(text)) {
    throw new Error(`the text provider "${config.text.provider}" did not create a text model ({name, ask})`);
  }
  if (!isTranscriber(transcriber)) {
    throw new Error(`the transcriber provider "${config.transcriber.provider}" did not create a transcriber ({name, transcribe})`);
  }
  const reference = config.reference === undefined ? {} : { reference: createOpenAiReference(readReferenceSettings(config.reference.options), process.env) };
  return { run, text, transcriber, ...reference };
};

export const loadToolkit = async (request: ToolkitRequest = {}): Promise<Toolkit> => {
  const { config, baseDir } = await readConfig(request.configPath, request.cwd ?? process.cwd());
  return buildToolkit(await loadRegistry(config, baseDir), config, request.run ?? runCommand, request.transcriberOptions);
};

// The built-in providers on a given runner, as every command uses without a config; tests pass a fake runner.
// transcriberProvider picks another built-in transcriber (whisper-cli for openai-whisper) without a config file.
export const builtinToolkit = (
  run: CommandRunner = runCommand,
  transcriberOptions: ProviderOptions = {},
  transcriberProvider: string = DEFAULT_CONFIG.transcriber.provider,
): Toolkit =>
  buildToolkit(buildRegistry(BUILTIN_PROVIDERS), { ...DEFAULT_CONFIG, transcriber: { provider: transcriberProvider, options: {} } }, run, transcriberOptions);
