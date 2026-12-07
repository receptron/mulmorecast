# feat: remap a transcript onto a renderSegments render (#106)

`renderSegments` (0.4.0) renders segments in any order, at any speed, repeats included; `remapTranscript` takes
frame ranges in source order at normal speed, so a host had no edited transcript, and so no captions, for such a render.

## What changes

- `remapTranscriptToSegments(transcript, segments: PlannedSegment[], frameRate)` (pure, `src/transcript/remap_segments.ts`),
  exported from the package entry.
  - Segments in play order; each starts where the one before ended (the sum of `outputFrames`).
  - The segments are taken in forward runs: each segment of a run starts at or after the one before ends in the
    source. A jump back, a repeat or an overlap starts the next run.
  - Within a run, remapTranscript's rule: a word stays when its middle lies in a segment's source frames; its edges are
    clamped to that segment and scaled by `outputFrames / sourceFrames`, the render's own ratio, so frame rounding of a
    sped-up segment is followed (25 frames at 2x render as 13). Words keep the transcript's order, so a word stamped
    out of order is left for `dropStrayWords`, which the caption step runs. A segment that lost words gets its text
    rebuilt with `joinWords`.
  - The runs follow each other in play order, so a part played twice yields its words twice.
  - For segments in source order the words and text equal `remapTranscript`'s at any speed, and the times too at normal
    speed, over generated transcripts with overlapping segments, out-of-order and zero-length words.
- Docs: `docs/library.md`, `docs/ja/library.md`, both READMEs.

## Not changed

- `remapTranscript` itself, and `makeEditedVideo` / `renderFinalVersion`, which still render with `renderPlan`.
