# fix: phrase caption follow-ups (#135)

Follow-ups left by the review of #132.

## Names between Latin words

A space between two Latin words is a "space" boundary, and every such space cost the same. Avoiding a short caption
could then win by parting a name with no pause (`I live in New / York and work`). A space between two Latin words that
both start with a capital letter is now a "name" boundary, priced above a plain Latin space (`nameSpace` against
`latinSpace` in `PHRASE_COSTS`), so the search prefers to keep a name together; overflowing the line, running
past the longest display time, or a silence can still part it. The pronoun "I"
is capitalised anywhere, so it marks no name. Title-case text (Getting Started With Claude) reads as one long name and
is cut less readily at its spaces; that is accepted, as such text is rare in speech transcripts. A pause between two
Latin words still counts for nothing, so a name boundary is never cheapened by a hesitation.

Tests: the boundary sequence `Windows 95 と Claude Code uses New York I Like`; `I live in New York / and work /
internationally` at half a second a word; the price of a name ending. Breaking each (pricing a name like a space,
never producing "name", letting "I" count) turns them red.

## Wording

- `docs/configuration.md` / `docs/ja/configuration.md`: a pause makes a boundary as free as a phrase end; it does not
  force a cut.
- `plans/feat-phrase-dp.md`: the speed target also names the preset timings.

## Left as it is

Particle prices stay additive: enough extra word gaps or short captions can still outweigh keeping a particle with its
word at a heard pause. A preference, as settled in #132.
