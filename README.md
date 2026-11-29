# mulmorecast

Upload one video, get four outputs:

| Output    | What it becomes                                      |
| --------- | ---------------------------------------------------- |
| video     | the video, auto-edited (silences and filler removed) |
| podcast   | audio only, with pauses and sound effects            |
| thumbnail | a thumbnail image                                    |
| blog      | a blog post written from the transcript              |

Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

> Status: project base only. The CLI prints where each output will be written; the pipeline is not implemented yet.

## Usage

```bash
yarn install
yarn build
node lib/cli.js <input-video> [output-dir]   # output-dir defaults to ./output
```

## Development

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

Lint violations are held to a ceiling that can only fall (ever-better); see `QUALITY.md`.
