# feat: a translucent box behind caption text

Closes #69.

## Goal

- Captions stay readable over slides and other text in the picture: any text style can ask for a translucent box behind it (`boxColor`, `boxOpacity`). The default is no box, so nothing changes unless set.

## Changes

- `style.ts`: `TextStyle` gains `boxColor` (default `#000000`) and `boxOpacity` (0 to 1, default 0). `readFraction` moves here from the thumbnail style so both read 0-to-1 values the same way.
- `ass.ts`: with `boxOpacity` above 0 the style line uses libass's BorderStyle 4 (one box behind all lines of an event, in BackColour, keeping the outline) and writes the colour with its alpha (`assColorWithOpacity`). Without a box the line is exactly as before.
- `safe_area.ts`: libass pads the box by the outline width, so a boxed style keeps its margin that much further in and the box stays inside the safe area.
- Tests: the style line with and without a box, parsing and bounds, alpha, the margin raise, and a libass render (macOS) showing the box beyond the text and inside the safe area.
- Docs: README.md, README.ja.md, docs/ and docs/ja/ configuration, SPEC.ja.md, the style skill.

## Left out

- The HTML telop banner has its own background and ignores the box fields.
- The box's padding is libass's (the outline width); no separate padding field.
