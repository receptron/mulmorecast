# feat: keep captions inside the screen's safe zone

Closes #64.

## Why

Feedback: captions would be easier to use if they stayed inside the screen's safe zone.

- In the 16:9 captioned video a full caption line, and the topic label at the top left, came within about 40 px of the side edges. The usual title-safe area keeps text 5% in from each edge.
- In shorts a full caption line also came within about 40 px of the sides, so its right end ran under the like / comment / share buttons the players draw on the right.
- Every style used one fixed side margin (`ASS_SIDE_MARGIN`).

## Changes

- `safeArea_pct` (style JSON, default 5): the 16:9 safe area, in percent of the frame from each edge.
  - The side margins of every 16:9 style come from it.
  - Each style's top or bottom `margin` is raised to at least the safe area's top/bottom margin.
  - The HTML telop banner is no wider than the safe area.
- `shorts.sideMargin` (style JSON, default 140, in pixels of the 1080-wide short): the same margin on both sides, so text stays centred and clear of the button column on the right. Published figures for that column vary between sources (roughly 96 to 192 px), so the default is a starting point.
- Line lengths stay the same; the text is smaller so a full line fits:
  - `caption.size` default goes down so a full 16-character line fits inside the 16:9 safe area.
  - `shortCaptionSize` scales between the room inside the two safe areas, so a full short line fills its room as a full wide line fills its own.
- The HTML telop banner box is measured with its padding and border (`box-sizing:border-box`), and kept in by the reach of its slant (for two lines, the longest telop the text model writes) and of its corner label.
- In shorts a caption line holding emphasised words, drawn at `shorts.emphasisScale_pct`, is broken shorter until it fits the line length (`shortCaptionLines`).
- A telop in a short is broken at the title's line length (it takes the title's size); before, an 18-character telop ran past both edges of the 1080-wide frame.
- What is guaranteed: text up to the lengths the tool writes, at the default sizes. A larger size or a long hand telop can still reach past the safe area; nothing measures glyphs before drawing.
- `SHORT_WIDTH` / `SHORT_HEIGHT` move to `src/shorts/short_frame.ts` so the style parser can check `shorts.sideMargin` against the frame without an import cycle.
- Docs: configuration, how-it-works (English and Japanese), README, SPEC.ja.md, the style skill.

## Checked

- `test/test_caption_width.ts` renders through libass (macOS) and asserts every kind of text stays inside its safe area, and still fills most of the room.
- `test/test_caption_width.ts` also renders a short caption line with emphasised keywords.
- `test/test_render_pages.ts` measures the drawn HTML banner and its label in the browser for the longest telop the model writes.
- Pure tests for the safe-area numbers, the margin raise, emphasised line breaks, and the style parser's limits.
