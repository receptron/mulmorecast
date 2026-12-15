# fix: put the audio on the video's clock when the streams start after zero (#127)

## Problem

`buildAlignedAudioFilters` places the first audio sample on the first video frame. Every caller that reads the
recording's audio goes through it (transcription, loudness analysis, the edit render, the segment render, the reference
audio). It placed the first sample at the video's absolute start (`first_pts = videoStart_s × rate`), which assumes the
audio's timestamps arrive as they are in the file. They do not: ffmpeg moves them

1. back by the input's start (`-i`), so a recording whose streams share a start after zero (MPEG-TS, camera files)
   lost that much from the start of its audio (#127);
2. by a start it recomputes from the selected streams for MPEG-TS, so an audio-only read of a TS whose audio starts
   after its video lost the audio's delay;
3. across a 33-bit MPEG-TS wrap and over a timestamp discontinuity, which `-copyts` (the first attempt here) passed
   through as silence.

`first_pts` also counts in the input's sample rate, not the output's, so 48 kHz audio extracted at 16 kHz moved by a
third of the intended offset.

## Fix

Place the audio by where its first sample is, not by what its timestamps say:

- Both streams are anchored on their first decoded frames (`probeRecording`): the edit counts video frames from the
  first one that decodes, and the sound starts at its first decoded sample. A stream's reported start is an estimate
  that can differ from either: before codec delay, before packets that do not decode (a capture cut between
  keyframes), or zero where ffprobe's analysis did not reach the stream (Matroska audio delayed past 5 s). ffprobe reads
  the first 64 packets of each; audio then reads its whole track, video (too costly to decode whole) a reach of 2048
  packets. A stream with no decoded frame, or whose first decoded frame carries no time (B-frames in AVI), keeps its
  reported start. When the first decoded video frame is not the reported start, the reported duration is not used at
  all: the video runs from that frame to the end of its latest packet (every packet's time is read without decoding;
  each is unwrapped against the one before it, so a wrap is crossed and a recording longer than half a wrap keeps its
  length). Like the stream's estimates, this counts a timestamp jump and undecodable packets at the end as video:
  #133. Estimates from the stream's duration were wrong in both directions: ffprobe infers a delayed
  Matroska video's duration from the audio, longer or shorter than the video. A video whose first frame is where the
  stream said keeps main's duration rule. The segment render's trim uses the same video start.
- The audio's offset from the video is `timestampGap_s`; two times more than half a wrap apart are one 33-bit MPEG-TS
  wrap apart.
- The filter restarts the audio's timestamps at that offset, in whole ticks of its time base
  (`asetpts=PTS-STARTPTS+round((offset)/TB)`), and places the first sample at zero (`first_pts=0`, the same in any sample
  rate). ffmpeg's own handling of the input (`-i`, wrap and discontinuity correction) is left as it is.
- `RenderTimeline.audioStart_s` is optional: a plan saved before it was read places its audio as it did then.
- The segment render's video opens the file through `movie`, which keeps the original timestamps; it already trimmed by
  the video's absolute start and is unchanged. Its seek can land late on MPEG-TS; that predates this change (#131).

## Verification

- Real-ffmpeg tests (`test/test_render_segments_e2e.ts`), probing through `probeRecording`: the beep stays on its frame
  in the transcription audio for late video, late audio in MPEG-TS, MPEG-TS audio just under the wrap, MPEG-TS
  timestamps that jump ahead, and Matroska audio delayed past ffprobe's window; and through the segment render as well
  for a copy with both streams after zero and an MPEG-TS capture cut between keyframes. The segment render's video was not run on the jump fixture (`movie` keeps the
  jump; that predates this change).
- Each part goes red when removed: the offset, the restart at the first sample, the wrap fold, either stream's first
  decoded frame, and reading the audio's start at all. The `-copyts` version fails the wrap and jump cases.
- Byte comparison with main's commands, extracted at 16 kHz and aligned at 48 and 60 kHz: identical for stereo PCM and
  AAC at 44.1 and 48 kHz, 25 and 29.97 fps, late audio, late 44.1 kHz AAC at 29.97 fps, and Matroska audio delayed 6 s.
  An ordinary Opus Matroska file differs: its first sample decodes at 0 while the container starts at -0.007 s, so main
  put the audio 7 ms behind the first frame and this branch puts it on it.
