# Phrase captions (#120)

Viewer feedback on a captioned panel video: full captions were right (not everyone had a lapel mic), but they should be small, without business-media decoration, shown one phrase (文節) at a time, and should not caption backchannels or fillers.

## Design

A new caption-rules preset `phrase`; `youtube`, `film` and `compact` are unchanged (proved below).

- `CaptionRules` gains `cueBreaks` (`pause` | `phrase`), `decorated` and `dropsBackchannels`. The three existing presets are `pause` / decorated / keep backchannels.
- **Phrase cues** (`cues.ts`, `phrase_boundaries.ts`): every gap between two Whisper words is classed by `boundaryAt` (`line_breaks.ts`, the same scoring that places line breaks) as phrase, word, before a particle, or none. A word gap counts only before a word that starts with something other than hiragana; before hiragana it is a particle gap, since particles and endings are hiragana and too many to list (だけ, しか, には, から, …). The trade: some real breaks before a hiragana word (… / そして) are not used. A Whisper pause upgrades a word gap to a phrase gap; anywhere else (中 / 島, 皆さん / だけ) it is no pause at all: it neither ends a cue nor puts a space in the text. A cue prefers to end at a phrase gap once it holds `minChars` and either a pause follows or it holds 10 characters. When the next word would overflow the single line, the cue is cut by `CUT_RULES` (phrase then word gaps leaving `minChars`, then the same leaving fewer, then particle gaps, where the speaker paused first), first among cuts whose rest fits with the next word (so the rest is not cut again, often worse), then among all; choosing only cuts that leave both parts on screen long enough (`staysReadable`, the time extendShort will give them). A long silence still cuts outright; a single word longer than the line still wraps.
- **No word is lost, by construction**: every boundary follows one rule, applied during grouping when it is chosen (a phrase end in `addPhraseWord` or a cut for room in `makeRoom`): a cue ends only where what it shows stays readable until the next word starts, judged exactly as `giveRoomBefore` judges what to drop. Where there is no such place the words stay in the current cue, so the length thresholds and the cut choice count them. Words starting with the next word are never readable, so no two cues share a start (the review page tells cues apart by their starts). The last words always make a cue, and phrase options with `minDisplay_s` under 0.5 s are refused (a margin over 0.3 s for rounding), so that cue is never dropped. A cue that kept words together may take a second line. A generated-input test checks text conservation and that every cue is readable.
- **Review saves** carry the start of every caption the page showed (`cueStarts_s`); a page whose captions start elsewhere is refused, since captions worded again from the same inputs may drop other backchannels and still number as many. Under `phrase` (any rules that drop backchannels) a save without them is refused; under the other rules it is still taken, as older pages and library calls send none.
- **Review renders** add `--caption-rules` from the captions file when the captions step runs, so pressing 字幕だけ書き出す keeps `phrase` and reuses the hand fixes instead of wording everything again under `youtube`.
- **Topic labels**: none are asked for under `phrase`, and a `phrase` captions file is read with no topic labels, so none are burned in or translated even if written in by hand. The hand-fix source takes the topic flag that takes effect (`captionsInputsFor`).
- **Backchannels**: the prompt asks for `""` on a caption that is only a backchannel or filler; under `dropsBackchannels` such a caption is dropped. Other presets keep an empty answer as transcribed, as before.
- **Undecorated**: no telop section in the prompt, telops in the reply ignored, no topic-label request; captions drawn not bold with an outline of at most 2 (`captionTextStyle`). Speaker colours and hand telops stay.
- Sizes: one line of 18 characters at 60% of `caption.size`.

## Verification

- `test/test_phrase_captions.ts`: boundary classes, exact groupings (the reviewer's cases, particles after a pause, names without spaces, the 6, 9 and 10 character ends), a seeded generated-input check that no word is lost and every cue is readable, silence cut, prompt and reply, a mocked `makeCaptions` run (one request, hand telops kept, the plain ASS style read from the burn's own filter), the topic flag in the source, saves through JSON with and without starts, and no topics from a phrase file. `test_review_server.ts` checks the review render passes the saved rules; `test_review_page_browser.ts` saves phrase captions through the real page. Each fix was broken on purpose and every break turned a test red (the list is in the PR).
- The old code (main) and the new were run side by side for `youtube`, `film` and `compact` over the panel transcript and generated transcripts (cues, prompt, reply parsing, ASS): no difference. A control run against `phrase` showed differences, so the comparison can see them.

## Out of scope

- Better transcription (#121, #122).
