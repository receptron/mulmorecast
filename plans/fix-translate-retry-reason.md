# fix: say why a translation was dropped when asking again (#55)

## Problem

`captions --translate` drops an answer that is missing or over its limit and asks for that line once more, with the same prompt. Nothing tells the model the first answer was too long, so one of the same length tends to come back, and after that single re-ask the run stops.

## Change

- `parseTranslateReply` also returns the answers it dropped for length (`tooLongCaptions`, `tooLongTelops`); the usable answers are unchanged.
- `buildTranslatePrompt` takes the earlier dropped answers by position and adds a note under each such line: the earlier text, its length and the limit (a caption's own limit under film rules, the telop limit for telops). Without notes the prompt is unchanged.
- `translateBatch` asks up to three times in all. Each re-ask carries only the lines still missing, with the latest dropped answer for each; a line the re-ask left out keeps its earlier note.
- The error says how many asks were made.

## Verification

- Unit tests: the note's wording and limit for a telop and for a film caption, no note for a line that was only missing, the note kept across re-asks, the third ask, and the error.
- Each part undone in turn makes a test fail.
- The old and new parse (usable answers) and prompt (no notes) were compared over generated inputs, all equal.

## Docs

`docs/how-it-works.md`, `docs/ja/how-it-works.md`, and the translate and troubleshoot skills.
