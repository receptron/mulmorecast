# CLAUDE.md — mulmorecast

Upload one video and get four outputs: an edited video, a podcast, a thumbnail, and a blog post.
Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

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

## Generated files — do not hand-edit

- `eslint-suppressions.json`, `.ever-better/state.json`, `QUALITY.md` (written by ever-better)
- `lib/` (build output, gitignored)
