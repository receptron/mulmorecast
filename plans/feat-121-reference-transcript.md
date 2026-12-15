# feat: a reference transcription from OpenAI for the caption wording (#121)

Viewer feedback: the captions of a panel video had many mis-transcriptions; use a good AI transcription with an AI double check. Cost is acceptable. The user allowed sending the AUDIO (never the picture) to OpenAI, only when asked for.

## Design

- Off by default. `mulmorecast.config.json` gains `"reference": {"provider": "openai", "options": {...}}`; `openai` is the only provider. Options: `model` (`gpt-transcribe`), `language` (`ja`), `baseUrl` (`https://api.openai.com/v1`), `apiKeyEnv` (`OPENAI_API_KEY`), `timeout_ms` (300000). Unknown options are an error; the key is read only when audio is sent.
- `captions` plans pieces of about two minutes at the silences between Whisper's segments (`planReferenceChunks`, pure; neighbouring pieces meet halfway through the silence, so every spoken second is in exactly one piece). Each piece is cut by ffmpeg to mono 16 kHz FLAC (no video stream) and posted one at a time to `/audio/transcriptions` with an `AbortController` timeout.
- `gpt-transcribe` gets the glossary as `keywords[]` (terms with `<`, `>`, CR or LF are left out, since the API refuses them) and the language as `languages[]`; other models get `language` and the glossary as `prompt`.
- The result is kept in `<name>.reference.json` with `madeFrom` = hash of the segment times, model and glossary; while it matches, no audio is sent.
- The caption prompt gains "別の音声認識の書き起こし" (the reference cut to the batch's time span) and a rule to prefer it where the two disagree on a word or a name, keeping the captions' times and cuts. Without a reference the prompt is byte-for-byte what it was.
- The hand-fix source gains `reference` (the reference's `madeFrom`) only when a reference transcriber is configured; it is computed without sending audio, so a run that reuses hand fixes sends nothing.
- CLAUDE.md's privacy rule names this opt-in as the one exception.

## Tests

`test/test_reference_transcript.ts`, with `fetch` and the transcriber mocked: chunk planning (grouping, halfway meeting, long segments, coverage of every segment exactly once, bad lengths), settings defaults and refusals, request fields for both model families, config parsing, the HTTP client (key header, multipart fields, missing key sends nothing, HTTP error and malformed reply without leaking the key, timeout), the cache (asks once per piece, reuses, asks again when the glossary changes), the prompt with and without a reference, the hand-fix source, and `makeCaptions` end to end with a fake reference transcriber.
