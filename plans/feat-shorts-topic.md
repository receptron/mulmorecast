# feat: shorts by topic, with a hook line, emphasised keywords and pop-in telops

Closes #42.

## Goal

- `shorts --topic "<words>"` (repeatable): the text model looks for where each topic is discussed and cuts the best stand-alone stretch around it. Without `--topic` nothing changes in how moments are chosen.
- Shorts hype more, without adding claims:
  - a hook line in the first seconds, a question or the strongest claim, quoting or paraphrasing the speaker;
  - keywords drawn larger and in colour inside the captions;
  - the clip's telops (from `<name>.captions.json`) popping in.

## Changes

- `shorts_prompt.ts`: numbered topics in the prompt; every pick also answers `hook`, `keywords` and `topic` (a number). The parser drops a hook that is too long, extra or empty keywords, and a topic number that is out of range, but keeps the pick.
- `clip_plan.ts`: the new fields pass through to the clip.
- `emphasis.ts` (pure): wraps every keyword occurrence in ASS tags. Matches never overlap; the longer of two keywords starting together wins. Everything else is escaped.
- `short_subtitles.ts`:
  - a Hook event under the title with a pop-in tag;
  - telops inside the clip on its clock, starting no earlier than the end of the hook (they share its place);
  - captions with their keywords emphasised.
- `ass.ts`: `rawDialogue` for text that already carries tags. `dialogue` escapes its text, then calls it.
- `style.ts`: a `shorts` section (`hook`, `hookDuration_s`, `emphasisColor`, `emphasisScale_pct`). Unknown keys inside it are errors.
- `shorts.json` gains `hook`, `keywords` and `topic` (the topic's text). The CLI reports topics with no short.
- Docs: README.md, README.ja.md, docs/ and docs/ja/ (configuration, how-it-works, outputs), the shorts and style skills, SPEC.ja.md.

## Left out

- A keyword split across two caption lines is not emphasised.
- Translated shorts.
