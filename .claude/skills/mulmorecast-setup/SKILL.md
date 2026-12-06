---
name: mulmorecast-setup
description: Check that this machine can run mulmorecast (Node 24+, yarn, ffmpeg 7+ with libass, openai-whisper, Claude Code) one prerequisite at a time, and explain what is missing and how to install it.
---

# mulmorecast setup check

Run each check on its own and report it before moving on. Do not install anything without asking.

## Ask first

- Which outputs do they want? Only some prerequisites are needed for each (see the table).
- On which OS? (Install commands differ.)

| Needed for                                                      | Prerequisite                                |
| --------------------------------------------------------------- | ------------------------------------------- |
| everything                                                      | Node.js 24+, yarn, ffmpeg / ffprobe 7.0+    |
| `captions`, `thumbnail`, `shorts`                               | ffmpeg built with libass (the `ass` filter) |
| `transcribe`, `check --fill`                                    | `whisper` (openai-whisper)                  |
| `captions`, `thumbnail`, `shorts`, `podcast`, `blog`, `publish` | Claude Code (`claude`, logged in)           |
| `captions` with `"telopRenderer": "html"`                       | Playwright's headless Chromium              |

## Checks

1. `node --version` — must be v24 or later.
2. `yarn --version` — any v1 is fine.
3. `ffmpeg -version | head -1` and `ffprobe -version | head -1` — 7.0 or later.
4. `ffmpeg -hide_banner -filters | grep " ass "` — a line means libass is in. No line: `captions`, `thumbnail` and `shorts` will fail with an ffmpeg filter error; install an ffmpeg build that includes libass.
5. `command -v whisper` — the openai-whisper CLI (for example `pipx install openai-whisper`). The model (default `turbo`) downloads on first use, which takes a while once. On Windows install with pip/pipx so `whisper.exe` exists; a `.cmd` wrapper is not launched.
6. `command -v claude` — Claude Code. It must be logged in. Do not send a test prompt with the user's content; `claude --version` is enough.
7. Only if they want HTML telops: `npx playwright-core install chromium-headless-shell`.
8. In the repo: `yarn install && yarn build`, then `node lib/cli.js` with no arguments prints the usage text (exit 1 is expected).

## Explaining the result

Give a short table: each prerequisite, found / missing, and which outputs a missing one blocks. A different text model or transcriber can replace Claude Code or Whisper through `mulmorecast.config.json` (see `docs/configuration.md#providers-and-plugins-mulmorecastconfigjson`); mention it only if they cannot use the defaults.
