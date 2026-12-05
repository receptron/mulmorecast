# feat: thumbnail catch lines up to 20 characters

Closes #71.

## Goal

- The text model may answer with a catch line of up to 20 characters (was 16), so two short phrases fit without being cut down.

## Changes

- `thumbnail_prompt.ts`: `MAX_CATCH_CHARS` 16 → 20. The prompt, the length check and the retry message all read it.
- `thumbnail_style.ts`: default `maxLineChars` 9 → 10, so the longest catch line takes two lines, not three.
- Tests: the longest length is accepted and one more is rejected; the longest line breaks into two lines; a libass render (macOS, Hiragino Sans) keeps it inside the frame margins and inside the dark band, with the text at the top and at the bottom. Tests that hard-coded 16 or 17 now read the constant.
- Docs: how-it-works (en/ja), SPEC.ja.md, the `maxLineChars` default in configuration (en/ja).

## Left out

- The shorts hook keeps its own 16-character limit; it is a separate setting.
- The text size stays at the default; a ten-character line already sits well inside the frame.
