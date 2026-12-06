# Fix the shorts' titles and hooks on the review page (part of #35)

## Goal

Each short's title and hook (the opening line shown big), which are burned into the clip, can be corrected on the
review page, and the next `shorts` run renders the clips with them instead of asking the text model again.

## Decisions

- `<name>.shorts.json` already lists every short (times, title, hook, keywords, topic, reason, file). It now also
  records `madeFrom`, a hash of what the clips depend on: the timed lines the model reads, the spoken lines' edges the
  picks are snapped to, the length and text limits, and the `--topic`s. Word timings count here (unlike the podcast),
  since clip edges are cut on them. The prompt's instructions are left out, as for the other hand fixes.
- Same reuse rule as captions, thumbnail and podcast: while a hand-fixed list's `madeFrom` matches, the next `shorts`
  renders the saved clips (times, title, hook, keywords, topic) without the text model; otherwise, or with
  `shorts --regenerate`, the list is copied to the first free `<name>.shorts.old.json` / `.old-2.json` / … with a
  warning and the model is asked again. The caption style and worded captions are read fresh either way, so fixed
  captions show in reused shorts.
- The page lists each short with its time range (seeks the video), its title and its hook. A title may not be blank or
  longer than the title limit; a hook may be blank (no hook) but not longer than the hook limit. Shorts are neither
  added nor removed nor moved. The page does not render: the saved message says to run `shorts` again (with the same
  `--topic`s).
- `publish` keeps reading the list as before; the new fields are ignored there, and fixed titles reach it.

## Out of scope

The YouTube text (`<name>.youtube.md`) stays a file to edit by hand; after this, #35 is closed.
