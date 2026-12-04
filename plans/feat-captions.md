# feat: captions and telops (issue #5)

`mulmorecast captions <input> [out] [--style <json>]` writes `<name>.srt` and `<name>.captioned.mp4`: captions (what is said) at the bottom and telops (short emphasis) at the top, burned into the video.

## Steps

1. Read `<name>.transcript.json` (give the edited video so `.edited.transcript.json` is used and the times match it).
2. Captions are built from Whisper's words in a pure function (`src/captions/cues.ts`): fillers dropped, a caption ends at a pause once it has a few characters, and never runs past two lines, six seconds or a one-second gap. Short captions are held for at least a second when the next one leaves room.
3. `claude -p` gets the numbered captions with their times plus the sentence-level transcript of the same span, and answers with JSON: each caption's text cleaned up (fillers, misheard words, words Whisper dropped), and which captions start a telop. Captions go in batches so a long talk does not ask for one huge reply; telops from all batches are spaced at least 30 s apart afterwards. An answer that is missing, empty or too long keeps the word-built text; a reply with no JSON at all is an error.
4. Lines are broken in `src/captions/line_breaks.ts` because libass does not wrap text without spaces: lines are kept close to equal length, and a break prefers a space, then a point where hiragana gives way to another script (after a particle, before the next phrase), then a word boundary from `Intl.Segmenter`; a line does not start with a small kana or a long-vowel mark unless there is nowhere else to break; a space at a break becomes the break.
5. The SRT and an ASS file (styles from the JSON, defaults in `src/captions/style.ts`) are written; ffmpeg burns the ASS in with the `ass` filter, re-encoding the video with libx264 and copying the audio.

## Decisions

- Captions are built from words rather than Whisper's segments: segments run up to 30 s and do not follow sentence ends.
- Claude only rewrites and picks; timing stays with the words, so a reply cannot move or merge captions.
- The ASS file lives in a temporary directory; its path is quoted for both levels of ffmpeg's filter parser so any directory works.

## Verification

Unit tests for cue building, line breaking (fixed cases and generated mixed-script text), the SRT/ASS writers, style parsing, reply parsing, batching and path quoting. An e2e test burns captions into a generated black video through real ffmpeg with libass and checks, by pixel brightness, that the caption and telop are on screen while words are spoken and gone afterwards, and that the audio is copied. A real run on the sample was checked by looking at frames.
