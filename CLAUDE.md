# CLAUDE.md — mulmorecast

Upload one video and get its outputs: an edited video, captions (an SRT and a captioned video), a podcast, a thumbnail, a blog post, and vertical shorts.
Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

## Using mulmorecast (for anyone who cloned this repo)

When a user asks how to use mulmorecast, or asks to turn a video into outputs, walk them through it step by step with the skills in `.claude/skills/`:

| Skill                      | Job                                                         |
| -------------------------- | ----------------------------------------------------------- |
| `mulmorecast-setup`        | check the prerequisites one by one and say what is missing  |
| `mulmorecast-all`          | run the whole pipeline on one video, explaining each output |
| `mulmorecast-review`       | the review page and the `<name>.edits.json` loop            |
| `mulmorecast-shorts`       | vertical shorts                                             |
| `mulmorecast-style`        | caption, telop, shorts and thumbnail style JSON             |
| `mulmorecast-translate`    | a caption track and captioned video in another language     |
| `mulmorecast-troubleshoot` | what the error messages mean and what to do                 |

Rules while guiding a user:

- Ask what they want (which video, which outputs, where the files should go) before running anything, and say what each command will do and roughly how long it takes before starting it.
- The user's video stays on their machine. Never upload it, attach it, or send frames anywhere; only the transcript, and the user's glossary if there is one, goes to the text model (Claude Code by default). The one exception is the opt-in `"reference"` in `mulmorecast.config.json`, which sends the audio (never frames) of the video given to `captions` and the glossary's terms to OpenAI or the configured `baseUrl`; turn it on only when the user asks for it. Do not open or describe the video's frames unless the user asks.
- Run one command at a time and read its output before the next; explain the files it printed.
- What the tool can do, by category: [SPEC.ja.md](SPEC.ja.md). Every option and default: [docs/configuration.md](docs/configuration.md). Every file: [docs/outputs.md](docs/outputs.md).

### Prerequisites

- Node.js 24+ and yarn
- ffmpeg / ffprobe 7.0 or later on `PATH`, built with libass (`captions`, `thumbnail` and `shorts` use its `ass` filter)
- whisper.cpp's `whisper-cli` on `PATH` (the built-in transcriber, named `whisper-cpp` in the config; `brew install whisper-cpp`) and its model, by default `~/mulmoclaude/models/ggml-large-v3-turbo.bin` (`transcribe` names the download command when it is missing). openai-whisper's `whisper` is the `whisper-cli` provider, chosen in `mulmorecast.config.json`
- Claude Code (`claude` on `PATH`, logged in): the built-in text model, run as `claude -p`
- only for `"telopRenderer": "html"`: `npx playwright-core install chromium-headless-shell`

```bash
yarn install && yarn build
```

### Order of commands

```bash
node lib/cli.js transcribe talk.mp4               # output/talk.transcript.json
node lib/cli.js check talk.mp4                    # exits 1 while speech is missing; --fill repairs
node lib/cli.js video talk.mp4                    # output/talk.edited.mp4 (+ edited transcript, telops, edit map)
node lib/cli.js captions output/talk.edited.mp4   # .srt, .captions.json, .captioned.mp4
node lib/cli.js thumbnail output/talk.edited.mp4  # .thumbnail.jpg
node lib/cli.js podcast output/talk.edited.mp4    # .podcast.mp3
node lib/cli.js blog output/talk.edited.mp4       # .blog.md
node lib/cli.js publish output/talk.edited.mp4    # .youtube.md (+ .shorts.md after shorts)
node lib/cli.js shorts output/talk.edited.mp4     # .short-01.mp4, … + .shorts.json
```

- `transcribe` and `video` take the recording; every other command takes the **edited** video, so times match it.
- Hand fixes: `review talk.mp4` (page on `http://127.0.0.1:4321/`) → saves into `output/talk.edits.json` → run `video` and `captions` again.
- Another language: after `captions`, `captions output/talk.edited.mp4 --translate en`.
- Outputs go to `[output-dir]` (second argument, default `./output`), named `<name>` plus a suffix.

## Gate (run in this order, judge each by its own exit code — never through a pipe)

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

- `yarn build` compiles `src/` only (`tsconfig.build.json` → `lib/`). `yarn typecheck` covers `src/` and `test/` (`tsconfig.json`). CI runs both.
- `npx ever-better check --no-write` is the ratchet CI enforces; run it before pushing.

## Tests

- vitest, files at `test/test_*.ts` (pattern set in `vitest.config.mjs`). External APIs (LLM, image generation, Whisper) MUST be mocked.
- Keep decisions in pure functions under `src/` (no fs / network / process) so they can be tested without ffmpeg or API keys.
- `test/test_edit_video_e2e.ts` renders generated clips through real ffmpeg and checks sync and length; it skips itself unless ffmpeg 7+ is on `PATH`, so run it locally after touching the render path.

## Lint ratchet (ever-better)

- Every rule in `eslint.config.mjs` is an error; inline `eslint-disable` is turned off. Never weaken a rule or widen an ignore to get green — a rule that is wrong for this repo is an issue.
- After fixing a grandfathered violation, run `npx ever-better prune`. Never re-run `freeze`.

## Documentation

- `README.md` is English and `README.ja.md` is its Japanese counterpart, with the same structure; each links to the other at the top.
- The mechanism and the settings live in `docs/` (English: `how-it-works.md`, `configuration.md`, `outputs.md`) and `docs/ja/` (the same pages in Japanese). The READMEs stay the entry point and link into them.
- Any change to a command, an option, an output file or a JSON field updates `README.md`, `README.ja.md`, and the matching `docs/` and `docs/ja/` pages in the same PR.
- Field defaults are copied from the code (`DEFAULT_*` constants and parsers), never from memory; a default changed in code is changed in all four places.
- Japanese pages use no English concept words mid-sentence; only typable strings (commands, identifiers, file names, field names) stay in English.

## Generated files — do not hand-edit

- `eslint-suppressions.json`, `.ever-better/state.json`, `QUALITY.md` (written by ever-better)
- `lib/` (build output, gitignored)
