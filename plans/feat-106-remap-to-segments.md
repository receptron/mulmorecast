# feat: remap a transcript onto a renderSegments render (#106)

`renderSegments` (0.4.0) renders segments in any order, at any speed, repeats included; `remapTranscript` takes
frame ranges in source order at normal speed, so a host had no edited transcript, and so no captions, for such a render.

## What changes

- `remapTranscriptToSegments(transcript, segments: PlannedSegment[], frameRate)` (pure, `src/transcript/remap_segments.ts`),
  exported from the package entry.
  - Segments in play order; each starts where the one before ended (the sum of `outputFrames`).
  - A word belongs to a segment when its middle lies in the segment's source frames (remapTranscript's rule); its edges
    are clamped to the segment and scaled by `outputFrames / sourceFrames`, the render's own ratio, so frame rounding
    of a sped-up segment is followed (25 frames at 2x render as 13).
  - A part played twice yields its words twice. A transcript segment is one segment while its words go on forward
    (across a cut in source order); a jump back or a repeat starts a new one. A segment that lost words gets its text
    rebuilt with `joinWords`.
  - For segments in source order at normal speed the result equals `remapTranscript`'s (pinned over generated input).
- Docs: `docs/library.md`, `docs/ja/library.md`, both READMEs.

## Not changed

- `remapTranscript` itself, and `makeEditedVideo` / `renderFinalVersion`, which still render with `renderPlan`.
