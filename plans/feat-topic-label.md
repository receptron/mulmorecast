# Topic label at the top of the captioned video (#48)

## Goal

A viewer who joins midway should see what is being talked about. `captions` shows a short topic label at the top left all the time, changing where the topic changes.

## Design

- **Labels from the text model.** One more request over the whole edited transcript asks for `{"topics": [{"start", "label"}]}`: a noun phrase of up to `DEFAULT_TOPIC_LIMITS.maxLabelChars` characters wherever the topic changes, each topic at least `minTopic_s` long, the first at 0:00. A label well past the limit (`TOPIC_LABEL_OVERRUN`) is a sentence and is dropped; blank labels, bad times and missing fields are dropped one by one.
- **Placement shared with podcast chapters.** Snapping to the nearest sentence start, sorting, opening at 0:00, spacing and dropping a too-short last section move from `src/podcast/chapters.ts` into `placeSections` in `src/transcript/sections.ts`; chapters and topic labels both call it. The move was checked by running the old `parseOutlineReply` beside the new one over generated replies and transcripts; the generator and the properties stay as a test in `test/test_topic_labels.ts`.
- **Optional.** An unusable reply (or a failed request) prints `no topic labels: …` and the captions go ahead without labels. `"showTopics": false` in the style skips the request and the drawing.
- **Storage.** `<name>.captions.json` gains `topics: [{start_s, text}]`; a file without it reads as having none.
- **Drawing.** An ASS `Topic` style (`topic` in the style, top left, alignment 7) with a short fade-in. Each label lasts until the next one; the last until the final caption ends.
- **Telop margin.** Rendered through libass, the longest telop at the old top margin overlapped the longest label. The telop default margin moves down so they stay clear; a libass test pins it (macOS, Hiragino Sans).
- **Translation.** `--translate` sends the labels with the first batch as extra telops and hands them back apart, so the translated video gets translated labels.
- **Shorts** draw no label: they have their own title.

## Out of scope

- Editing labels by hand in the review page.
- Labels in shorts.
