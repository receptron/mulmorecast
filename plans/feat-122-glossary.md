# Glossary of names and terms (#122)

Viewer feedback: transcription errors are frequent. Names and terms are the cheapest part to fix: the speaker names and the products are known before the video is transcribed.

## Design

- `<name>.glossary.txt`, one term a line (`#` notes and blank lines skipped, repeats dropped), found the way `<name>.edits.json` is: beside the transcript, then for an edited transcript beside the recording's. `glossaryPathsForTranscript` shares the lookup with `editsPathsForTranscript`.
- **Whisper**: `transcribe` and `check --fill` pass the terms as `vocabulary` on `AudioToTranscribe` (optional, so plugins keep working). The built-in transcribers add them after the style prompt (`withVocabulary`), within 120 characters, because Whisper keeps only the end of a long prompt and the filler style at its start must survive.
- **Captions**: the prompt lists the glossary and asks for its spellings. The glossary joins the hand-fix source only when it is not empty, so existing `madeFrom` hashes still match.
- Pure parts (`parseGlossary`, `termsWithin`, `promptWithGlossary`, `withVocabulary`) live in `src/transcript/glossary.ts`.

## Verification

- `test/test_glossary.ts`: parsing, the Whisper prompt and its limit, whisper.cpp's `--prompt`, the caption prompt with and without a glossary, and the file lookup.
- Without a glossary, the old code (main) and the new were run side by side over the panel transcript: caption prompts for every batch, whisper.cpp and openai-whisper arguments, the edits-file lookup, and the captions source hash. Every result was equal.

## Out of scope

- The reference transcription (#121) will take the same list as `keywords`.
- `blog`, `podcast` and other outputs read the corrected transcript and do not see the glossary.
