# feat: the review page lists the whole recording, cut words struck through, hand cuts undoable (#57)

## Now

The list beside the video is the edited transcript: only what was kept. Nothing shows what the edit removed, and a hand cut can only be undone by editing `<name>.edits.json` by hand.

## Change

- `remap.ts` exports the per-word rule the edited transcript already uses (a word stays when its middle was kept), so the list and the edited transcript cannot disagree.
- New pure `src/review/recording_lines.ts`: from the recording's transcript, the edit map and the hand cuts, one line per segment. Each line holds runs of words marked kept, cut by hand (its middle inside a cut from the edits file) or cut automatically; the edited-video span of its kept words, if any; and the hand cuts it touches.
- The page lists those lines: cut runs struck through and dimmed, with two colours for hand and automatic. Clicking a line with kept words seeks the edited video; ✂ cuts its kept words as before. A line touching a hand cut gets a "戻す" button, which queues that cut's removal.
- Saving sends the removals with the cut's recording times. The server removes an entry only if the entry at that position still has those times, so an edits file changed elsewhere is refused instead of losing the wrong entry. Then the new cuts and telops are appended as before.
- The page data is read again on every load, so after a save the list shows the edits file as it now is.

## Limits

- The video on the page is the last render. Until `video` runs again, a newly added hand cut shows over words that are still in the video, and the words of an undone hand cut still show as cut, marked as automatic.
- Automatic cuts cannot be undone here.

## Verification

- Pure tests for `recording_lines.ts` (kept, hand, automatic, wordless segments, Latin spacing between runs, edited spans) and for the removal (matching, refused when changed, notes kept).
- The remap export compared against `remapTranscript` over generated transcripts and maps.
- The browser test drives the page: struck-through runs, seek, ✂, 戻す, save.
