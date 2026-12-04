# fix: transcript gaps (issue #17)

Whisper sometimes skips whole 30-second windows. On the 10-minute sample the transcript had no real words from 7:41 to 9:50 while the audio had speech throughout; the few words it did leave there were lines from elsewhere said again. Captions, the blog and podcast chapters all lost that part. Re-transcribing the span alone returns the full text.

## What changes

1. `transcribe` also measures where the audio is at speech level, the same way `video` does (`planCuts(...).keep`).
2. A gap is a hole between spoken words (or the start or end of the video) holding more than a sentence's worth of speech-level audio, ignoring a margin next to each word (Whisper's word times run loose). Gaps closer than half a Whisper window to each other are one gap, so the stray words between skipped windows are transcribed again with them. The values are `DEFAULT_GAP_OPTIONS`.
3. Each gap's audio is cut from the extracted WAV and given to Whisper alone. Its words go back on the video clock; they replace whatever the transcript had inside the gap. A gap that comes back empty leaves the transcript as it was.
4. Up to `MAX_FILL_PASSES` passes; what is still missing is printed as a warning with its times.
5. `check <video> [output-dir]` reports gaps in an existing transcript and exits 1 while any is left; `--fill` repairs it in place the same way (takes the transcribe options), so a long transcript need not be redone.

## Decisions

- The gap rules (`src/transcript/transcript_gaps.ts`) are pure and tested without ffmpeg or Whisper; `transcribe.ts` only runs the commands.
- Thresholds are measured on the sample: with them `check` finds exactly the skipped stretch and nothing else in the 10 minutes.
- Speech-level audio that Whisper cannot read (music, crosstalk) stays reported rather than retried forever.

## Out of scope

Choosing another transcriber (issue #18).
