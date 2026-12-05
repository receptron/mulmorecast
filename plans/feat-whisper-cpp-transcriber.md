# Transcribe with whisper.cpp by default (#80)

## Why

openai-whisper (the `whisper-cli` provider) needs Python and PyTorch and runs on the CPU on a Mac. MulmoTerminal, which uses mulmorecast as a library, already uses whisper.cpp and its ggml models for voice input. Measured on 10 minutes of a real recording (#80): whisper.cpp with DTW was far faster, placed fewer word starts inside silence, and did not skip the stretches openai-whisper skipped.

## What changes

- `src/transcript/whisper_cpp.ts` (pure): model resolution (name in `modelDir`, `turbo` alias, a `.bin` path; the `--dtw` preset from the name, quantized files included), the `whisper-cli` arguments (`-ojf -nfa --dtw`, the carried prompt), and the reader of its full JSON into the transcript.
- Provider `whisper-cpp` in `src/providers/builtin.ts`, checking the model exists first and naming the download command.
- `readWhisperCppOptions`: `model`, `modelDir` (default `~/mulmoclaude/models`), `dtw`, `language`, `initialPrompt`.
- The default transcriber becomes `whisper-cpp`. `whisper-cli` (openai-whisper) stays, by name in the config.
- `builtinToolkit(run, options, transcriberProvider)`: a host can pick a built-in transcriber without a config file.

## Decisions

- `t_dtw` is when a token ENDS (it matched openai-whisper's word ends on the real run). A word starts where the previous one ended, or its own length back from its end after a pause, so the pause is not counted as the word; `t_dtw_start`, which newer whisper.cpp writes, wins when present.
- Punctuation tokens are joined to the previous word, as openai-whisper writes them; the filler cut reads punctuation as a pause either way.
- In a language written with spaces, a token without a leading space continues the previous word (` photos` + `ynthesis`), ending where its last piece ends; in zh/ja/th/lo/my/yue every token is a word (openai-whisper's own split).
- `modelDir` defaults to the MulmoClaude models folder so one download serves voice input and transcription.

## Verification

- Unit tests over a cut-down real `-ojf` JSON, the arguments, the options and the provider with a fake runner; each mutation of the parser and arguments goes red.
- `transcribe` then `video` on the 10-minute excerpt with the real whisper.cpp; filler cuts compared with the openai-whisper transcript of the same audio.
