---
name: mulmorecast-shorts
description: Cut vertical 9:16 shorts (1080x1920, captions and a title) from the moments of an edited mulmorecast video that stand on their own.
---

# Shorts

## Ask first

- The edited video (`out/<name>.edited.mp4`). If `captions` has not run, say the shorts will show the transcript's raw words; offer to run `captions` first so they show the worded, speaker-coloured captions.
- The length range: default 30–90 s (`--min-length`, `--max-length`, in seconds).
- A style file, if they made one for `captions` (`--style`; same file).

## Run

```bash
node lib/cli.js shorts out/talk.edited.mp4 out [--min-length 30] [--max-length 90] [--style style.json]
```

The text model picks as many stand-alone moments as it finds (no fixed count). The speaker's face is found on this machine and each clip is framed on it; nothing leaves the machine except the transcript.

## Explaining the result

- Each kept short prints `start-end title` and its file `out/talk.edited.short-NN.mp4`; the list is `out/talk.edited.shorts.json`, which also says why each moment stands alone (`reason`).
- `left out "<title>" (…): <why>` lines are picks rejected for length, an over-long title or overlap. A wider range keeps more.
- A new run removes the clips the previous list named, so rename any short they want to keep before running again.
- Suggest they watch each clip before posting; titles are at most 20 characters.
