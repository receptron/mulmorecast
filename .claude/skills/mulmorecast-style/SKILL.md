---
name: mulmorecast-style
description: Change the look of mulmorecast's captions, telops, shorts and thumbnail with a style JSON file (fonts, font files, sizes, colours, outlines, margins, HTML telop banners).
---

# Styles

## Ask first

- What they want to change, and for which output: captions / telops (`captions --style`, also used by `shorts --style` and `captions --translate`) or the thumbnail (`thumbnail --style`).
- A font is either installed on this machine (on macOS `fc-list : family | sort -u` or Font Book shows the names) or listed as a `.ttf`/`.otf` file under `fonts` in the style, with the family name stored in the file (see below).

## Writing the file

Only the fields being changed are needed; the rest keep their defaults. Unknown keys are errors, so a typo is reported. Full defaults and every field: `docs/configuration.md` (caption style, thumbnail style). Read the defaults from there or from the code, never from memory.

Caption example (pixels of a 1920x1080 frame, scaled to the video):

```json
{
  "caption": { "size": 84, "color": "#FFFFFF" },
  "speakerColors": { "host": "#8FD8FF" },
  "telop": { "font": "Hiragino Sans", "size": 100 },
  "telopRenderer": "html",
  "htmlTelop": { "template": "card", "entrance_s": 0.3, "band": "#E8175D", "label": "POINT" },
  "shorts": { "hook": { "size": 130, "outlineColor": "#E8175D" }, "emphasisColor": "#FFE600", "emphasisScale_pct": 125 }
}
```

`shorts` only changes shorts: the opening hook line (`hook`, `hookDuration_s`), the emphasised keywords in the captions (`emphasisColor`, `emphasisScale_pct`), and the left and right margin that keeps text clear of the players' buttons on the right (`sideMargin`, default 140 px of the 1080-wide frame).

`safeArea_pct` (default 5) keeps text in the 16:9 video that far in from each edge; a full caption line is sized to fit inside it at the default size, so a larger `size`, a wider safe area without a smaller `caption.size`, or a long hand telop can reach past it. In shorts, a caption line holding emphasised words is broken shorter so it still fits.

When the video shows slides or other text, captions over it are hard to read: give the caption a translucent box with `"caption": { "boxOpacity": 0.75 }` (`boxColor` defaults to black; any text style takes both). The box needs libass 0.17+.

The topic label at the top left takes `topic` (a text style like `telop`); `"showTopics": false` leaves the labels out.

`"telopRenderer": "html"` needs `npx playwright-core install chromium-headless-shell` once. `htmlTelop.template` picks the design: `banner` (slanted band, slides in), `bar` (flat band with a stripe on its left, wipes in) or `card` (rounded card, pops in); `htmlTelop.entrance_s` (default 0.3) is how long it takes to come in, `0` for none.

An opening title screen at the start of the captioned video: `"opening": { "title": "…", "subtitle": "…" }` (optional `duration_s` 3, `fade_s` 0.5, `background`, `image` as a `.png`/`.jpg`/`.jpeg` relative to the style file, `font`, `titleSize`, `subtitleSize`, `color`, `accent`). Only `<name>.captioned.mp4` gets it, and it becomes `duration_s - fade_s` longer; it needs the headless browser.

A font that is not installed: list its `.ttf` or `.otf` file under `fonts`, with the font's own family name, and use that name in any `font` field (the thumbnail style takes `fonts` too). The path is relative to the style file:

```json
{ "fonts": [{ "family": "Dela Gothic One", "file": "fonts/DelaGothicOne-Regular.ttf" }], "telop": { "font": "Dela Gothic One" } }
```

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
