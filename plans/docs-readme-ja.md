# docs: English and Japanese READMEs, mechanism and settings pages

## Request

Write the mechanism and the settings down properly; README.md in English, plus README.ja.md; put the rules for keeping them in CLAUDE.md.

## Plan

- `README.md`: the entry point: what it makes, requirements, quick start in pipeline order (transcribe → video → captions / thumbnail / podcast / blog → review loop), one short section per command, links into `docs/`.
- `docs/how-it-works.md`: what each step does and why (moved from the old README, which carried it per command).
- `docs/configuration.md`: every JSON file with its fields and defaults, read from the `DEFAULT_*` constants and parsers in `src/`.
- `docs/outputs.md`: every output file, who writes it and who reads it, from `src/outputs.ts` and the commands.
- `README.ja.md` and `docs/ja/*.md`: the same pages in Japanese.
- `CLAUDE.md`: a Documentation section with the rules, and the first line now names captions among the outputs.

No code changes.
