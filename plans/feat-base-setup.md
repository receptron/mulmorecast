# feat: project base with the ever-better quality ratchet

## Goal

Start mulmorecast from an empty repository with the quality tooling in place before any feature code lands.

## Scope

- TypeScript (ESM, `NodeNext`) skeleton: `src/outputs.ts` (pure: input video → the four output paths) and `src/cli.ts` (stub that prints them).
- `ever-better bootstrap`: ESLint flat config (strictTypeChecked + sonarjs + security), Prettier, vitest, knip, CI workflows, dependabot.
- `ever-better freeze` on a clean tree, so the ceiling starts at zero and `ever-better check` gates every PR.
- `CLAUDE.md` with the gate commands and the ratchet rules.

## Out of scope

The actual pipeline (transcription, auto-editing, podcast mixing, thumbnail, blog). Each becomes its own PR.

## Decisions

- `tsconfig.json` is the full project (src + test, `noEmit`) so ESLint's project service and `yarn typecheck` see the tests; `tsconfig.build.json` emits `src/` to `lib/`.
- vitest needs `vite` as an explicit devDependency because Yarn v1 does not install peer dependencies.
- Test files follow the `test/test_*.ts` convention via `vitest.config.mjs`.
