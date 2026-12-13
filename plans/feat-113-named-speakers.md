# feat: blog names any number of speakers (#113)

## Problem

`blog` tells speakers apart by three roles (`host`, `guest`, `other`) and passes only the host and guest names to each batch. In a panel with two guests, the second guest's speech comes out under the host's name.

## Decisions

- Option A from the issue: the outline lists the speakers by name, any number of them; each batch picks a speaker by id from that list.
- `blog` only. Captions keep their roles (`src/captions/speaker.ts` is unchanged).
- A speaker whose name the transcript does not give is called by a role name (`司会`, `話し手1`). Audience members who ask a question and give no name may be one speaker, `会場`.

## Changes

- `src/blog/blog_outline.ts`: the outline reply carries `speakers: [{ "name", "role" }]`. Code gives them ids `s1`, `s2`, … in order, drops blank and repeated names, and falls back to a default host and guest when none are usable.
- `src/blog/dialog.ts`: the batch prompt lists every speaker as `id: name（role）` and asks for the id. A turn's `kind` is a speaker id or `note`. A reply naming an id not in the list is a problem, asked again once like dropped lines. `renderTurn` looks the name up by id.
- `write_blog.ts` passes the speaker ids to the check.
- Docs: `docs/how-it-works.md`, `docs/ja/how-it-works.md` (blog step), and the outputs/README pages if they describe the speakers.

## Tests

- Outline: speakers read in order with ids; blank, non-string and repeated names dropped; none usable gives the defaults; names flattened to one line.
- Dialog: an unknown speaker id is a problem; a known one is not; rendering looks names up by id; the prompt lists every speaker.
- `test_write_blog.ts`: a three-speaker outline renders each speaker's name.
- Run `blog` on the panel recording again and check that the second panelist's speech is not under the host's name.
