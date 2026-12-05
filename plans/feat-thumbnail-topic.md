# feat: thumbnail --topic

Closes #67.

## Goal

- `thumbnail --topic "<words>"`: the catch line and the picture both come from where that topic is discussed. Without `--topic` nothing changes.

## Changes

- `cli_args.ts`: `thumbnail` takes `--topic` once. A second one is an error, since a thumbnail has one catch line. Whitespace is normalised as for `shorts --topic`, and an empty topic is an error.
- `thumbnail_prompt.ts`: with a topic, the prompt asks for the catch line and the moments from where it is discussed, and for no moments when there is none.
- `candidate_times.ts`: `evenCount: 0` now yields no frames spread over the whole video (it used to yield one, the midpoint). `TOPIC_CANDIDATE_OPTIONS` uses it, so a topic thumbnail takes its picture only from around the moments.
- `make_thumbnail.ts`: takes `{ style, topic }` instead of `style`. With a topic and no usable moment, it stops with an error naming the topic, before any frame is read.
- `cli.ts`: passes the topic and prints it with the result.
- Docs: README.md, README.ja.md, docs/ and docs/ja/ (configuration, how-it-works), SPEC.ja.md, the all and troubleshoot skills.

## Left out

- Several topics in one run, which would mean one thumbnail per topic.
