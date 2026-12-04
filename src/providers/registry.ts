import { isRecord } from "../is_record.js";
import type { ProviderDefinition, TextModel, TextProviderDefinition, Transcriber, TranscriberProviderDefinition } from "./types.js";

export interface ProviderRegistry {
  text: ReadonlyMap<string, TextProviderDefinition>;
  transcriber: ReadonlyMap<string, TranscriberProviderDefinition>;
}

const PROVIDER_KINDS: readonly unknown[] = ["text", "transcriber"];

// A plugin is code the user points at, so its export is checked at the boundary instead of trusted.
export const isProviderDefinition = (value: unknown): value is ProviderDefinition =>
  isRecord(value) &&
  PROVIDER_KINDS.includes(value["kind"]) &&
  typeof value["name"] === "string" &&
  value["name"].trim() !== "" &&
  typeof value["create"] === "function";

export const isTextModel = (value: unknown): value is TextModel => isRecord(value) && typeof value["name"] === "string" && typeof value["ask"] === "function";

export const isTranscriber = (value: unknown): value is Transcriber =>
  isRecord(value) && typeof value["name"] === "string" && typeof value["transcribe"] === "function";

const addUnique = <Definition extends ProviderDefinition>(known: Map<string, Definition>, definition: Definition): void => {
  if (known.has(definition.name)) {
    throw new Error(`two ${definition.kind} providers are named "${definition.name}"`);
  }
  known.set(definition.name, definition);
};

// A name given twice is an error rather than a silent override: which one runs would depend on load order.
export const buildRegistry = (definitions: readonly ProviderDefinition[]): ProviderRegistry => {
  const text = new Map<string, TextProviderDefinition>();
  const transcriber = new Map<string, TranscriberProviderDefinition>();
  definitions.forEach((definition) => {
    if (definition.kind === "text") {
      addUnique(text, definition);
    } else {
      addUnique(transcriber, definition);
    }
  });
  return { text, transcriber };
};

const pick = <Definition extends ProviderDefinition>(known: ReadonlyMap<string, Definition>, kind: string, name: string): Definition => {
  const definition = known.get(name);
  if (definition === undefined) {
    throw new Error(`no ${kind} provider named "${name}" (known: ${[...known.keys()].join(", ")})`);
  }
  return definition;
};

export const pickTextProvider = (registry: ProviderRegistry, name: string): TextProviderDefinition => pick(registry.text, "text", name);

export const pickTranscriberProvider = (registry: ProviderRegistry, name: string): TranscriberProviderDefinition =>
  pick(registry.transcriber, "transcriber", name);
