# Larger topic label

The user asked for a topic label about twice the size merged in #49, with telops kept at their size.

- `topic.size` and `topic.outline` grow; the telop default `margin` moves down below the label.
- At this size the longest label kept before (`maxLabelChars` × the old overrun) reached the frame edge, so `TOPIC_LABEL_OVERRUN` shrinks and a longer label is dropped.
- `test/test_caption_width.ts` renders the longest kept label and the longest telop through libass and checks both that they do not overlap and that the label stays inside the side margin.
