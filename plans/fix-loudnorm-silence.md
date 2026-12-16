# Fix: loudnorm on silent audio (#144)

## Problem

On a short input that is digital silence throughout (0.4–0.6 s here; 4 s and 15 s came out as zeros), `loudnorm` can
output NaN samples. The AAC encoder refuses NaN, so the render fails. `renderSegments` (review page, public API) reaches this when its joined audio is short and entirely silent.
`editVideo` runs the same filter, and the podcast mix had its own copy of it.

## Approach

- One builder, `buildLoudnormFilters` (`src/loudnorm_filter.ts`), writes `loudnorm` followed by an `aeval` that maps NaN
  and Inf samples to 0. The video render (`buildLoudnormFilter`) and the podcast mix both use it.
- Audio that is not silent is unchanged: on a tone the output is byte-identical with and without the `aeval`.

## Verification

- e2e: a segment of a recording whose audio track is digital silence renders, with its frames and an audio stream.
  Without the `aeval` the same test fails with the encoder's NaN error.
- Filter-string tests for the video and podcast paths include the `aeval`.
