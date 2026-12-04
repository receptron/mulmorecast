# feat: larger captions and speaker colours (issue #19)

Captions were too small to read comfortably, and in an interview the viewer could not tell who was talking.

## What changes

1. Default caption and telop sizes go up (outlines with them), still two lines of `maxLineChars` across a 1080p frame.
2. Claude, which already rewrites each caption, also returns `speaker` for it: `guest` (the person interviewed, or the main speaker), `host` (interviewer) or `other`.
3. The ASS file has one caption style per speaker, differing only in colour. The guest uses `caption.color`; `host` and `other` use `speakerColors`. A caption with no usable speaker keeps the caption style. The SRT stays plain text.

## Decisions

- Roles, not numbers: captions are worded in batches, each a separate Claude call, and "speaker 1" could mean different people in different batches. A role means the same person in every batch.
- The speaker is taken even when the caption's text answer is unusable, so a caption left as transcribed is still coloured.
- The guest has no separate colour, so a style file that sets `caption.color` changes the main speaker's captions as before.
- Telling voices apart from the audio (diarization) is left to a later provider (issue #18).
