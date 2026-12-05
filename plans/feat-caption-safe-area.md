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
- `SHORT_WIDTH` / `SHORT_HEIGHT` move to `src/shorts/short_frame.ts` so the style parser can check `shorts.sideMargin` against the frame without an import cycle.
- Docs: configuration, how-it-works (English and Japanese), README, SPEC.ja.md, the style skill.

## Checked

- `test/test_caption_width.ts` renders through libass (macOS) and asserts every kind of text stays inside its safe area, and still fills most of the room.
- Pure tests for the safe-area numbers, the margin raise, and the style parser's limits.
