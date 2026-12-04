---
name: mulmorecast-style
description: Change the look of mulmorecast's captions, telops, shorts and thumbnail with a style JSON file (fonts, sizes, colours, outlines, margins, HTML telop banners).
---

# Styles

## Ask first

- What they want to change, and for which output: captions / telops (`captions --style`, also used by `shorts --style` and `captions --translate`) or the thumbnail (`thumbnail --style`).
- Fonts must be installed on this machine. On macOS `fc-list : family | sort -u` or Font Book shows the names.

## Writing the file

Only the fields being changed are needed; the rest keep their defaults. Unknown keys are errors, so a typo is reported. Full defaults and every field: `docs/configuration.md` (caption style, thumbnail style). Read the defaults from there or from the code, never from memory.

Caption example (pixels of a 1920x1080 frame, scaled to the video):

```json
{
  "caption": { "size": 84, "color": "#FFFFFF" },
  "speakerColors": { "host": "#8FD8FF" },
  "telop": { "font": "Hiragino Sans", "size": 100 },
  "telopRenderer": "html",
  "htmlTelop": { "band": "#E8175D", "label": "POINT" },
  "shorts": { "hook": { "size": 130, "outlineColor": "#E8175D" }, "emphasisColor": "#FFE600", "emphasisScale_pct": 125 }
}
```

`shorts` only changes shorts: the opening hook line (`hook`, `hookDuration_s`) and the emphasised keywords in the captions (`emphasisColor`, `emphasisScale_pct`).

The topic label at the top left takes `topic` (a text style like `telop`); `"showTopics": false` leaves the labels out.

`"telopRenderer": "html"` needs `npx playwright-core install chromium-headless-shell` once.

Thumbnail example (pixels of the 1280x720 thumbnail):

```json
{ "text": { "size": 130, "color": "#FFE600" }, "maxLineChars": 8, "bandOpacity": 0.5 }
```

## Run and explain

```bash
node lib/cli.js captions out/talk.edited.mp4 out --style style.json
node lib/cli.js thumbnail out/talk.edited.mp4 out --style thumb.json
```

A bad file stops with `cannot use the style in <file>: style: …`, naming the field. Suggest checking the look on a short sample before a long video, since `captions` re-renders the whole video.
