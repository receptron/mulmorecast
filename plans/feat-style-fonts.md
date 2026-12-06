# feat: font files named in the style JSON (part of #34)

## Goal

A style file can name font files that are not installed, and every font field (`caption`, `telop`, `topic`, `shorts.hook`, the thumbnail's `text`) can then use them by family name:

```json
{
  "fonts": [{ "family": "Dela Gothic One", "file": "fonts/DelaGothicOne-Regular.ttf" }],
  "telop": { "font": "Dela Gothic One" }
}
```

## Decisions

- One list at the top of the style file, used by both style files (captions/shorts and thumbnail). `file` is relative to the style file's folder (or absolute); `family` is the name the `font` fields use, and must be the font's own family name, because libass matches the name stored in the file.
- Only `.ttf` and `.otf`: both libass and the browser read them.
- Each run copies the listed files into its work folder under fixed names (`fonts/font-<index><ext>`), so two files with the same name in different folders do not collide and the browser and libass read the same copies.
- libass: the `ass` filter gets `fontsdir` pointing at that folder, only when the list is not empty (the filter graph is unchanged otherwise).
- HTML telops: the page gets one `@font-face` per listed font, at a fixed made-up origin that the browser page serves from the work folder (`page.route`), so no network and no `file://` font loading (which the browser refuses for fonts).
- A listed file that cannot be read fails the command naming it.

## Tests

- Parsing: relative and absolute paths, missing or wrong fields, an extension other than `.ttf`/`.otf`, unknown keys; the thumbnail style too.
- The `ass` filter with and without a fonts folder; the captions, overlay, shorts and thumbnail graphs carry it.
- Copying into the work folder, and the error for a missing file.
- The telop page's `@font-face` rules; the browser rendering a listed font (skipped without the browser).

## Docs

`README.md`, `README.ja.md`, `docs/configuration.md`, `docs/ja/configuration.md`, `SPEC.ja.md`, the `mulmorecast-style` skill.
