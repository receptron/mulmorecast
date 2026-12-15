# Phrase captions (#120)

Viewer feedback on a captioned panel video: full captions were right (not everyone had a lapel mic), but they should be small, without business-media decoration, shown one phrase (文節) at a time, and should not caption backchannels or fillers.

## Design

A new caption-rules preset `phrase`; `youtube`, `film` and `compact` are unchanged (proved below).

- `CaptionRules` gains `cueBreaks` (`pause` | `phrase`), `decorated` and `dropsBackchannels`. The three existing presets are `pause` / decorated / keep backchannels.
- **Phrase cues** (`cues.ts`, `phrase_boundaries.ts`): every gap between two Whisper words is classed by `boundaryAt` (`line_breaks.ts`, the same scoring that places line breaks) as phrase, word, before a particle, or none. A Whisper pause upgrades a word gap to a phrase gap, but never a gap inside a word (中 / 島) or before a particle (二人 / から), where Whisper often hears pauses. A cue ends at a phrase gap once it holds `minChars` and either a pause follows or it holds 10 characters; when the next word would overflow the single line, the cue is cut at its last phrase gap, else word gap, else particle gap, keeping at least `minChars`, and the rest starts the next cue. A long silence still cuts outright.
- **Backchannels**: the prompt asks for `""` on a caption that is only a backchannel or filler; under `dropsBackchannels` such a caption is dropped. Other presets keep an empty answer as transcribed, as before.
- **Undecorated**: no telop section in the prompt, telops in the reply ignored, no topic-label request; captions drawn not bold with an outline of at most 2 (`captionTextStyle`). Speaker colours and hand telops stay.
- Sizes: one line of 18 characters at 60% of `caption.size`.

## Verification

- `test/test_phrase_captions.ts`: boundary classes, no cut inside a word or before a particle, one line with no word lost, silence cut, prompt and reply, plain style.
- The old code (main) and the new were run side by side for `youtube`, `film` and `compact` over the panel transcript and generated transcripts (cues, prompt, reply parsing, ASS): no difference. A control run against `phrase` showed differences, so the comparison can see them.

## Out of scope

- Better transcription (#121, #122).
