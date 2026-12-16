# fix: measure MPEG-TS recordings on ffmpeg's clock (#133, timestamp jumps)

## Problem

A recording whose timestamps jump (an MPEG-TS capture across a recorder's pause) gets the wrong video length, and,
when the jump falls between the first audio sample and the first video frame, the wrong audio offset (a silent WAV and
"nothing audible"). Reproduced on 859e0c2 with the issue's files: `j3.ts` (uncut) comes out as 18 s for 150 decoded
frames, `cut3.ts` as 17 s for 125, and `cut0.6.ts` gets a 12.72 s audio offset where ffmpeg reads 0.72 s.

## Cause

The render reads the recording through the ffmpeg command line. For MPEG-TS, ffmpeg removes a timestamp jump larger
than its `-dts_delta_threshold` as one shift across every stream. The probe measures raw timestamps through ffprobe,
which keeps the jump. Video frames are selected by index, so the length and the audio offset must be on ffmpeg's clock.

## Approach

- For MPEG-TS inputs only (the probe's `format_name`), compare ffmpeg's clock with ffprobe's: one stream copy
  (`-map 0:v:0 -map 0:a:0? -c copy -copyinkf -f framecrc -`, nothing decoded) gives the time ffmpeg reads for every
  packet, and ffprobe's packet listings the raw times. When every packet of both streams is moved by the same shift
  (the input's start), ffmpeg reads the recording as ffprobe does, and the probe keeps today's measurement.
- Otherwise ffmpeg corrected something (a jump forward, a reset back, a gap between streams that do not overlap), and
  the recording is measured by what ffmpeg decodes (`-fps_mode passthrough -enc_time_base:v demux -c:v wrapped_avframe
-c:a pcm_s16le -f framecrc -`; decoded, nothing encoded): the video is its decoded frames, and the audio's start is
  moved so its distance from the first decoded frame is the one ffmpeg decodes. Both passes read media time from the earlier stream's first frame to past the later one's, the two compared across
  the 33-bit wrap (`analyzeWindow_us`), with
  no byte limit before it: an ordinary recording is not read far past its start. A stream can sit further into
  the file than its first frame's time says (after a reset), so a copy that fails is retried with the window widened
  by four, three times, then with no limit; the window that worked is used for the decode. The cadence is
  read with the render's own default limits, never the widened window (which can find a different rate). A cancelled
  run, or the last window's failure, is thrown. The decoded
  frames, and the edit's frame grid, run at the cadence the render's filters run the video at: one frame, read as the
  render reads the file, is encoded with ffmpeg's default time base, which is exactly one frame at that rate (60000/1001
  stays 60000/1001). ffprobe's rate fields are not used, because a timestamp grid (200 or 375 fps on a 25 fps capture)
  is not the cadence. Where that time base is the 90 kHz clock (a video that starts late, for which ffmpeg found no
  rate, #142), main's measurement is kept.
- Why a decode rather than counting packets: earlier versions derived the frames from packets, and each round found
  another way packets and decoded frames differ (B-frames keeping a jump in presentation times, reordering across a
  gap, open-GOP leading pictures that do not decode). The decode measures the frames the ffmpeg command line reads, so there is nothing
  left to approximate in the count.
- The video keeps its raw start. The segment render (`renderSegments`) seeks and trims on raw timestamps through its
  `movie` source, so it asks `probeRecording` for the raw clock and keeps main's measurement.
- No ffmpeg pass when either stream the probe found has no decoded first frame (ffmpeg could not open it).
  A failed ffmpeg pass is an error, as a failed ffprobe is.
- The parser, the comparison and the correction (`src/video/ffmpeg_clock.ts`) are pure, tested both ways.
- Cost, MPEG-TS only: one more `ffprobe` audio packet listing, the video listing (shared with the anchor, which on main
  lists only when the first frame is not the reported start) and one stream copy, none decoding. Only where ffmpeg moves
  timestamps: one full decode of video and audio. Every other container runs no extra command.

## Left out

- A damaged tail (packets that do not decode at the end) on a recording whose timestamps ffmpeg does not move:
  finding it needs a decode, which runs only where they move. The issue stays open for it.
- Jumps ffmpeg keeps (smaller than its threshold, or containers it does not correct): the audio keeps the gap there
  while the video frames do not. Reproduced: a 1.5 s gap cut from the video alone keeps the measured length at 6 s
  where ffmpeg decodes 112 frames, because ffmpeg moves no timestamp and no decode runs.
- The segment render on ffmpeg's clock: it keeps main's raw measurement until its seek and trim move with it.
- A video whose format changes mid-file (a capture joined to one at a larger size): the decode counts every frame, but
  the render's filter graph reinitialises at the change, and an edit selecting frames past it comes out audio-only.
  main does the same with the same cuts; the measurement assumes one video format throughout.

## Verification

- e2e (`test/test_probe_ts_jumps_e2e.ts`): captures built in the test and probed: jumps after and between the starts,
  resets, late and non-overlapping streams, B-frames, an open-GOP cut, a sparse video, streams found only after a reset,
  a 33-bit wrap, fine timestamp grids, an untimed first picture, late videos at 50 fps and at the 90 kHz fallback, and
  59.94 fps; three are also edited and their frames counted. Each capture in the parameterized test is measured by the frames
  ffmpeg decodes, the audio's lead equals the one ffmpeg's decode gives, and the WAV extracted for transcription is
  audible where the tone is.
- Probe-level tests: no decode when ffmpeg agrees with ffprobe, a decode when it does not, and no ffmpeg pass when the
  audio has no decoded frame.
- Mutations, each red: ffmpeg always taken to agree, always decode, the audio's shift ignored, audio start set to the
  video's, no audio-decodes gate.
