# feat: blog writes an edited transcript

Issue: https://github.com/receptron/mulmorecast/issues/111

`blog` wrote a summarized article from the transcript. It now writes the interview itself: a dialog by speaker, cleaned up (整文), in sections, with short editorial notes allowed between exchanges.

## Decisions (from the user)

- Cleanup level: 整文. Fillers, restarts and mishearings fixed, word order and repetition lightly smoothed; nothing added, nothing dropped.
- Speakers: named dialog (`聞き手：…` / `中島：…`).
- Replaces the summarized article; no option to keep it.
- Notes between exchanges are allowed.

## Design

1. Outline (one request, whole transcript): title, lead, speaker names by role, sections (start time and heading). Sections go through `placeSections` like podcast chapters (sentence starts, 0:00 first, at least a minute apart).
2. Body (one request per batch): each section's segments, split into batches so a reply stays within what the model writes in one go. The model returns JSON turns `{speaker: host|guest|other|note, text}`; roles rather than names keep speakers consistent across batches (the captions approach).
3. Markdown is assembled in code: `# title`, lead, `## heading` per section, `名前：text` per turn, notes as plain paragraphs, then `## チャプター` (`m:ss heading`). Consecutive turns by the same speaker across a batch boundary are joined.
4. chaff checks the whole article; if it finds something, only the title and lead are rewritten (the dialog must stay what was said), then chaff runs again.

Pure parts live in their own files (`blog_outline.ts`, `blog_batches.ts`, `dialog.ts`) and are tested without a model.

## Open

- Notes may only say what the transcript supports; outside facts about people or terms are not added, to avoid invented facts.
- chaff findings in the dialog are reported, not fixed.
