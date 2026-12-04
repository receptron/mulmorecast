# feat: cut fillers found in the transcript (issue #6)

When `<name>.transcript.json` exists, `mulmorecast video` cuts fillers (えー, えーと, あのー, まあ…) as well as silence and too-quiet parts, and writes `<name>.edited.transcript.json` on the edited video's clock.

## Why the transcript

On the sample, every word gap of 1.5 s or more left after the volume cut was a filler at speech volume; no volume rule can remove them. Transcribing the gap clips on their own was unreliable (Whisper invents "ご視聴ありがとうございました" for noise and changes its answer between runs). The full transcript with a filler-rich initial prompt (#7) does contain them, with word times.

## Steps (pure, `src/video/filler_words.ts`, `src/video/filler_cuts.ts`)

1. Words in order with punctuation stripped; a pause is punctuation, a segment edge, or 0.15 s of silence.
2. Fillers, matched over runs of up to six words (Whisper splits え・ー・と):
   - always: drawn-out hesitations (えー, えーと, えっと, あー, うーん, あのー, そのー)
   - まあ: next to a pause (it also means "well, so-so")
   - あの / その / なんか: with a pause on both sides (they are also "that" / "the" / "something")
   - never: replies (はい, ええ, うん) and あ
3. A filler's own times are unreliable (often zero length), so a cut spans the gap between the words around it, kept 0.1 s inside their times (Whisper's edges drift by about that), then moved to the quietest 50 ms window within 0.3 s, where one sound ends and the next begins. Consecutive fillers make one cut; a gap too small to cut is left.
4. Filler cuts are subtracted from the volume plan's kept ranges, then rendered by frame number as before.
5. The transcript is moved onto the edited clock (`src/transcript/remap.ts`): a word stays when its middle was kept.

`transcribe` now extracts audio through the same alignment as the cut analysis (first sample on the first video frame, padded or trimmed to the video length), so transcript times are video times.

## Verification

Ground truth is a second transcription of the result, not the plan: transcribe the audio with the filler cuts applied, strip fillers from both texts, and diff. On the first 10 minutes of the sample the first version (cut the whole gap) lost content words; the edge guard plus quiet-point snapping left only a few short words lost, most of which were recognition variance.

## Out of scope

Fillers in other languages (the patterns are Japanese), restarts and repeated phrases, coughs and laughter.
