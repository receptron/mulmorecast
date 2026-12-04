# feat: podcast from the edited video (issue #9)

`mulmorecast podcast <input> [out]` turns the (edited) video and its transcript into `<name>.podcast.mp3`: an intro jingle, the talk split into chapters with a short stinger and a pause between them, an outro, loudness at podcast level, and the chapters written into the file.

## Steps

1. Read `<name>.transcript.json` (the same lookup as `blog`: give the edited video to use `.edited.transcript.json`).
2. `claude -p` reads the timed transcript and answers with JSON: `{ "title": "...", "chapters": [{ "start": "m:ss", "title": "..." }] }`.
3. The reply is checked in a pure function (`src/podcast/chapters.ts`): times are parsed, moved to the start of the nearest segment (a break never falls mid-sentence), sorted, the first chapter starts at 0, and chapters closer than a minimum to the previous one are merged away. A reply that cannot be used is an error, not a guess.
4. jinglescript renders the intro, stinger and outro from scores in `assets/podcast/` (deterministic: the same score gives the same audio).
5. A pure layout (`src/podcast/layout.ts`) places every piece on the podcast clock: intro, pause, chapter 1, pause, stinger, pause, chapter 2, …, pause, outro. The chapter marks are taken from the same layout: the first starts at 0 (with the intro), each later one at the pause before its stinger, so jumping to a chapter plays the stinger that announces it and then its speech.
6. ffmpeg (`-/filter_complex` script) cuts the speech at the chapter starts, inserts silence and jingles (4 dB under the speech), concatenates, runs `loudnorm` to -16 LUFS / -1.5 dBTP, and writes MP3 with ID3 chapters from an ffmetadata file.

## Decisions

- Jingles are fixed scores, not composed per video: they are the show's identity and stay the same across episodes; Claude decides only where the breaks go.
- Chapters snap to segment starts because Claude's times are read from `[m:ss]` lines and are only accurate to a second.
- Narration (yomiscript) is left out: its first use downloads a 325 MB model, and an intro voice needs a script the user should approve. Follow-up.

## Verification

Unit tests on the pure parts (reply parsing, layout, filter script, metadata). An e2e test renders generated tones through real ffmpeg and checks the length equals the layout's and that the chapters are in the file. A real run on the sample checks the result by ear-free means: duration, loudness (ebur128), and chapter times against the transcript.
