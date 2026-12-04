# feat: translated captions as an extra version (#40)

## Command

`captions <edited-video> [output-dir] --translate <language tag>` after a normal `captions` run. The Japanese outputs stay; the translation is written beside them as `<name>.<tag>.srt`, `<name>.<tag>.captions.json` and `<name>.<tag>.captioned.mp4`.

## Flow

1. `<name>.captions.json` now holds the telops too (`{cues, telops}`; a file without `telops` reads as none), so the translation needs no second wording pass.
2. `translateCaptions` (`src/captions/translate_captions.ts`): batches of cues, each telop sent with the batch it starts in; the model answers one text per numbered line (`src/captions/translate_prompt.ts`). Unusable or missing lines (wrong id, blank, longer than two lines' worth for the target script) are asked for once more on their own; anything still missing stops the run with its times.
3. Times and speakers are kept from the source cues, so the track lines up with the speech.
4. Line breaking (`breakLines`): text with no Chinese, Japanese or Korean characters wraps at spaces into lines of near-equal length, counting about two and a half Latin letters per Japanese character width; a word longer than a line is cut. Japanese breaking is unchanged.
5. The SRT and burned video use the same writer and style as `captions` (`burnIn` is now exported).

## Not in this PR

`shorts` keeps Japanese captions; a translated short needs translated titles too (later, with #42).

## Tests

`test/test_translate_captions.ts`: line breaking (incl. a generated property), language tags, limits, prompt, reply parsing, batching, retry of missing lines, stop when still missing, files written; `test_cli_args` (`--translate`), `test_shorts_pure` (captions data with telops).
