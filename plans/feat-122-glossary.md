# Glossary of names and terms (#122)

Viewer feedback: transcription errors are frequent. Names and terms are the cheapest part to fix: the speaker names and the products are known before the video is transcribed.

## Design

- `<name>.glossary.txt`, one term a line (LF, CRLF or CR; `#` notes and blank lines skipped, repeats dropped), found the way `<name>.edits.json` is: beside the transcript, then for an edited transcript beside the recording's. `glossaryPathsForTranscript` shares the lookup with `editsPathsForTranscript`.
- **Whisper**: `transcribe` and `check --fill` pass the terms as `vocabulary` on `AudioToTranscribe` (optional, so plugins keep working). The built-in transcribers add them after the style prompt (`withVocabulary`), within 120 characters, because Whisper keeps only the end of a long prompt; the cap counts characters, not tokens, so it makes losing the filler style at the start less likely rather than impossible. A transcriber gets `vocabulary` only when there are terms, so without a glossary its input keys are what they were. A prompt ending in a letter or digit with combining marks still gets a space. A style prompt ending in a letter or digit gets a space before the first term; `""` (filler style off) still gets the terms. openai-whisper takes a prompt starting with `-` as `--initial_prompt=…`, since argparse would read it as an option. This applies to a custom prompt starting with `-` too, with or without a glossary: argparse reads both forms the same (`-1` either way), and the attached form also accepts values main's form was refused (`-san`, `--x`). A plain `check` (no `--fill`) does not read the glossary.
- **Captions**: the prompt lists the glossary and asks for its spellings; the rule sits right after the length rule in `instructions`. The glossary joins the hand-fix source only when it is not empty, so existing `madeFrom` hashes still match.
- Pure parts (`parseGlossary`, `termsWithin`, `promptWithGlossary`, `withVocabulary`) live in `src/transcript/glossary.ts`.

## Verification

- `test/test_glossary.ts`: parsing (including a lone CR), the Whisper prompt (its limit, the space after a letter, an empty style prompt, a leading hyphen), the caption prompt with and without a glossary, and the file lookup.
- Through the commands: `test_transcribe_gaps.ts` checks the terms reach openai-whisper on the first run and each gap, reach a plugin transcriber with `transcribe` and `check --fill`, and that a plain `check` ignores an unreadable glossary; `test_whisper_cpp.ts` checks whisper.cpp's `--prompt`; `test_caption_fixes.ts` checks the caption prompt, hand-fix reuse while the glossary is the same, re-wording when it changes, a notes-only glossary keeping old fixes, and the no-glossary hash against the value main writes.
- Without a glossary, the old code (main) and the new were run side by side over the panel transcript: caption prompts for every batch, whisper.cpp and openai-whisper arguments, the edits-file lookup, and the captions source hash. Every result was equal.

## Out of scope

- The reference transcription (#121) will take the same list as `keywords`.
- `blog`, `podcast` and other outputs read the corrected transcript and do not see the glossary.
