# docs: a usage guide for anyone who clones the repo

For #41, plus SPEC.ja.md (asked for in the same conversation).

## Goal

Someone who clones mulmorecast opens it in Claude Code and is walked through using it: prerequisites, the order of commands, what each output is, and what an error means.

## Changes

- `CLAUDE.md`: a user-facing section first (prerequisites, build, order of commands, where outputs go, rules for guiding a user: ask first, one command at a time, the video never leaves the machine). The developer sections stay below.
- `.claude/skills/mulmorecast-*/SKILL.md`, one per job: setup, all, review, shorts, style, translate, troubleshoot. Each says what to ask, what to run, and how to explain the result.
- `SPEC.ja.md`: what the tool can do, by category, with its limits, linking into `docs/ja/`.
- `README.md` / `README.ja.md`: a short "Using it with Claude Code" section linking to the above.

## Rules

- Flags, defaults, file names and error messages are copied from `src/` and `docs/`, never from memory.
- The troubleshooting table lists only messages the code prints (plus YouTube's SRT error, marked as not ours).
