---
name: mulmorecast-shorts
description: Cut vertical 9:16 shorts (1080x1920, captions, a title, an opening hook line and emphasised keywords) from the moments of an edited mulmorecast video that stand on their own, or around topics the user names.
---

# Shorts

## Ask first

- The edited video (`out/<name>.edited.mp4`). If `captions` has not run, say the shorts will show the transcript's raw words; offer to run `captions` first so they show the worded, speaker-coloured captions.
- Whether they want shorts about particular topics (`--topic "<words>"`, repeatable, e.g. `--topic "Bill Gates" --topic "working at Microsoft"`), or any stand-alone moment (no `--topic`).
- The length range: default 30–90 s (`--min-length`, `--max-length`, in seconds).
- A style file, if they made one for `captions` (`--style`; same file).

## Run

```bash
node lib/cli.js shorts out/talk.edited.mp4 out [--min-length 30] [--max-length 90] [--style style.json] [--topic "<words>"]…
```

The text model picks as many stand-alone moments as it finds (no fixed count), or with `--topic` the best stretch around where each topic is discussed. For each it also writes a hook line shown big in the first seconds and the keywords emphasised in the captions; telops from `captions` that fall inside a clip pop in too. The speaker's face is found on this machine and each clip is framed on it; nothing leaves the machine except the transcript.

## Explaining the result

- Each kept short prints `start-end title / hook` and its file `out/talk.edited.short-NN.mp4`; the list is `out/talk.edited.shorts.json`, which also has each short's `hook`, `keywords`, `topic` and why the moment stands alone (`reason`).
- `no short about "<topic>"` means the model found no stand-alone stretch for that topic; suggest other words for it or a wider length range.
- `left out "<title>" (…): <why>` lines are picks rejected for length, an over-long title or overlap. A wider range keeps more.
- A new run removes the clips the previous list named, so rename any short they want to keep before running again.
- To change a title or hook, fix it on the review page (see `mulmorecast-review`) and run `shorts` again with the same `--topic` and lengths: the same clips are rendered with the fixed words, without the text model. `--regenerate` picks the moments again, keeping the fixed list as `talk.edited.shorts.old.json`.
- Suggest they watch each clip before posting; titles are at most 20 characters and hooks 16. The hook and keywords quote or paraphrase the speaker, but check that the hook says nothing the speaker did not. Their look is under `shorts` in the style file (see the mulmorecast-style skill).
