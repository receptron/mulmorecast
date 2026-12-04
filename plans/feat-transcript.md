# feat: transcript (issue #7)

`mulmorecast transcribe <input-video> [output-dir]` writes `<name>.transcript.json`: segments and words with start/end times, transcribed locally by Whisper. Filler cuts (#6), captions (#5), the blog (#8) and the podcast (#9) read this file instead of transcribing again.

## Steps

1. ffmpeg extracts the first audio track as 16 kHz mono WAV into a temp directory (what Whisper resamples to anyway; smaller than handing it the video).
2. The `whisper` CLI (openai-whisper, on `PATH`) runs with `--model turbo --language ja --word_timestamps True --output_format json`.
3. Whisper's JSON is parsed into the project's own shape (`src/transcript/transcript.ts`) and written next to the other outputs.

## Decisions

- Local only (user's requirement): no transcription API. turbo is the user's choice of model.
- The parser is pure and validates every field it uses, so a Whisper version that changes its JSON fails with a message instead of producing an empty transcript. Words with unusable times are dropped; a segment without usable times is an error.
- The output format is ours, not Whisper's: consumers depend on `start_s` / `end_s` / `text`, and a different recogniser can fill it later.
- Japanese defaults to a filler-rich initial prompt. Measured on the first 10 minutes of the sample: without it Whisper dropped most fillers (and some speech); with it, far more fillers and more text were kept (`yomiuri-10min` with and without the prompt, counted with a filler regex). Other languages get no prompt until measured. `--initial-prompt` overrides.
- The transcript is verbatim-ish raw material. Cleaning it into readable sentences is a later step (`claude -p`), per the user.

## Out of scope

Mapping source times onto the edited video, captions, filler cuts.
