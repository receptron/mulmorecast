# fix: bigger captions that span the frame, and line breaks that keep words together

Closes #46.

## Why

- With the default style, a full caption line covered well under half of the 1920-wide frame. libass's font size is the line height, and a Japanese character is narrower than that. The captions were too small on a phone.
- Line breaks split units:
  - a name from its number ("Windows / 95");
  - a Latin word ("Wi / ndows");
  - a decimal number ("3 / .1");
  - a compound ("書き / 換え", "言い / 方").

  A particle could also start a line ("95 / が").

## Changes

- `caption.size` default is 160: a full 16-character line spans about nine tenths of the frame width. `test/test_caption_width.ts` renders lines through libass and measures them (macOS only, where the default font is installed).
- Shorts scale the caption size so a full short line fills their narrower frame in the same proportion (`shortCaptionSize`).
- Latin lines hold one and a half letters per Japanese character, not two and a half; translation caption limits are derived from that and the line length.
- Line-break costs:
  - never break inside a word the segmenter sees, a Latin word, or a decimal number, or after a small tsu;
  - a space joining two Latin/number tokens is not free;
  - a break before a particle costs more than a break between words, and less than one inside a word.
- Docs: configuration, how-it-works (English and Japanese), SPEC.ja.md.

## Checked

- Old and new line breaks compared over every long caption of the private full video: splits of Latin words and particle-first lines dropped, and each changed break was read by hand.
