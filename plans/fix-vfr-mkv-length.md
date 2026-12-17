# fix: measure a durationless video to its last timed picture (#150)

Folded into #160 with the frame grid (`plans/fix-vfr-edit-grid.md`): the two are right or wrong together.

## Problem

When the video stream reports no duration (Matroska, WebM), the probe measured the video as packet count × frame time.
A capture that dropped pictures (OBS writes the gaps as missing timestamps) has fewer packets than frame slots, so the
video was measured short: the tail looked missing, and `renderSegments` refused a range that holds the last picture
("holds no frame of a 58-frame video").

## Approach

- `withTimedVideoDuration` (`src/video/probe.ts`, pure): run the video to its latest packet time plus one frame, counted
  in whole frames from the video's start (`round(latest × rate) + 1`). A dropped picture keeps its slot; Matroska's
  millisecond times round to the nearest frame, so an unbroken stream measures exactly as its count did.
- `measureVideo` (`src/video/probe_video.ts`) reads the packet times (the listing `probeRecording` already shares with
  the anchor and the clock passes) and falls back to the packet count when no packet carries a time (a raw elementary
  stream) or when the latest time gives no slot after the start (`round(latest × rate) + 1` is not positive).
- Where timed, it is one demux of the video packets, as the count was; the listing it reads holds a line per packet
  where the count was one number. An untimed stream reads the listing and then counts.

## Not changed

- Streams that report their own duration (MP4, MOV, MPEG-TS, AVI) do not take this path.
- `withVideoSpan` (a first frame away from the reported start) keeps its own measure.

## Tests

- Unit (`test/test_probe.ts`): dropped slots, millisecond rounding at 30000/1001, a start offset with reordered
  packets, and no usable times.
- Unit (`test/test_probe_video.ts`): `probeVideo` reads the packet times, and counts packets when they carry none.
- e2e (`test/test_render_segments_e2e.ts`): an FFV1 Matroska with pictures 20 and 21 dropped renders picture 59 at
  2.36 s, and holds picture 19 across the gap.
- `test/test_transcribe.ts`, `test/test_make_thumbnail.ts`: their fake runners answer the packet times a Matroska now
  takes, instead of the count.
- Mutations (timed path off, floor instead of round, no added frame, non-positive slots accepted) each fail a test.
