# feat: swappable providers and plugins (issue #18)

Each step that calls an AI goes through an interface, so a local model can be swapped for an API one (or the other way) without touching the step. The user picks providers in a config file, and can add a provider from their own module or an npm package.

## Interfaces (`src/providers/types.ts`)

- `TextModel` — `ask(prompt: string): Promise<string>`. Used by blog, podcast outline, captions wording/speakers, thumbnail catch line.
- `Transcriber` — `transcribe({ wavPath, source }): Promise<Transcript>`: one 16 kHz mono WAV in, words with times out on the WAV's clock (the caller shifts gap re-runs). Used by `transcribe` and by the gap fill.
- `ProviderDefinition` — `{ kind: "text" | "transcriber", name, create(options, context) }`; `context` carries the command runner so built-ins stay testable.

## Built-ins (today's behaviour, the defaults)

- `claude-code` text model: `claude -p` (no tools, no settings, prompt on stdin).
- `whisper-cli` transcriber: local openai-whisper CLI, options model / language / initialPrompt.

## Config (`mulmorecast.config.json` in the working directory, or `--config <file>`)

```json
{
  "plugins": ["./providers/my-api.js", "mulmorecast-provider-foo"],
  "text": { "provider": "claude-code" },
  "transcriber": { "provider": "whisper-cli", "options": { "model": "turbo" } }
}
```

CLI flags (`--model`, `--language`, `--initial-prompt`) are passed only when given, and override the config's transcriber options; defaults (model, language, the Japanese filler prompt) belong to `whisper-cli` itself, so another transcriber is not handed Whisper defaults. `--config` is an option of every command (parsed by `parseArgs`, so a value of another option that looks like `--config=…` stays that option's value), and may also come before the command name.

## Plugins

A plugin module exports `providers: ProviderDefinition[]`. Paths are resolved against the config file's directory; bare names are imported as packages. A name already registered is an error (no silent override); an unknown provider name lists the known ones.

## Wiring

Validation is at the boundary: the config's keys, each plugin's `providers` export, and the objects `create()` returns are all checked, because they come from files and code the user points at. `video` needs no provider, so it never loads the config.

Commands receive a `Toolkit` (`run`, `text`, `transcriber`) instead of calling `claude` / `whisper` directly; defaults build the built-ins from `runCommand`, so existing tests that fake the runner keep working.

## Out of scope

Shipping API providers as built-ins — the mechanism and one example plugin (`examples/plugins/openai_compatible.ts`, an OpenAI-compatible chat API) only; other step kinds (face detection, image rendering) as providers; audio diarization.
