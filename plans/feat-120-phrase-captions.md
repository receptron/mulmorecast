# Phrase captions (#120)

Viewer feedback on a captioned panel video: full captions were right (not everyone had a lapel mic), but they should be small, without business-media decoration, shown one phrase (文節) at a time, and should not caption backchannels or fillers.

## Design

A new caption-rules preset `phrase`; `youtube`, `film` and `compact` are unchanged (proved below).

- `CaptionRules` gains `cueBreaks` (`pause` | `phrase`), `decorated` and `dropsBackchannels`. The three existing presets are `pause` / decorated / keep backchannels.
- **Phrase cues** (`cues.ts`, `phrase_boundaries.ts`): every gap between two Whisper words is classed by `boundaryAt` (`line_breaks.ts`, the same scoring that places line breaks) as phrase, word, before a particle, or none. A Whisper pause upgrades a word gap to a phrase gap, but never a gap inside a word (中 / 島) or before a particle (二人 / から), where Whisper often hears pauses. A word that is a particle, or starts with one that never starts a word (から, まで), counts as a particle gap even where the segmenter cannot tell (皆さん / から). A protected pause is no pause at all: it neither ends a cue nor puts a space in the text. A cue ends at a phrase gap once it holds `minChars` and either a pause follows or it holds 10 characters, and only if it lasts long enough to be read. When the next word would overflow the single line, the cue is cut by `CUT_RULES`: phrase then word gaps leaving `minChars`, then phrase then word gaps leaving fewer, then particle gaps; a cut never leaves a cue too short to read (it would be dropped with its words). A long silence still cuts outright; a single word longer than the line still wraps.
- **Review saves** carry the start of every caption the page showed (`cueStarts_s`); a page whose captions start elsewhere is refused, since captions worded again from the same inputs may drop other backchannels and still number as many.
- The hand-fix source takes the topic flag that takes effect (`captionsInputsFor`), so switching `showTopics` under `phrase` does not discard hand fixes.
- **Backchannels**: the prompt asks for `""` on a caption that is only a backchannel or filler; under `dropsBackchannels` such a caption is dropped. Other presets keep an empty answer as transcribed, as before.
- **Undecorated**: no telop section in the prompt, telops in the reply ignored, no topic-label request; captions drawn not bold with an outline of at most 2 (`captionTextStyle`). Speaker colours and hand telops stay.
- Sizes: one line of 18 characters at 60% of `caption.size`.

## Verification

- `test/test_phrase_captions.ts`: boundary classes, exact groupings (no word lost, no lone particle, names without spaces, the 6 and 10 character ends), silence cut, prompt and reply, a mocked `makeCaptions` run (one request, hand telops kept, the plain ASS style), the topic flag in the source, and stale review saves. Each of ten mutations of the fixes (phrase routed through the pause rules, no cut, no readable check, no topic guard, no plain style, no particle words, every pause counted, no start check, the raw topic flag, no backchannel drop) turns a test red.
- The old code (main) and the new were run side by side for `youtube`, `film` and `compact` over the panel transcript and generated transcripts (cues, prompt, reply parsing, ASS): no difference. A control run against `phrase` showed differences, so the comparison can see them.

## Out of scope

- Better transcription (#121, #122).
