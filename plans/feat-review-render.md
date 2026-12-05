# feat: render the final version from the review page (#59)

## Change

- `src/review/render_status.ts` (pure): the steps (`video` on the recording, then `captions` on the edited video, into the same output directory, with the same `--config` if `review` was given one) and the status the page shows: state, current step, the last lines of output, the error.
- `src/review/render_job.ts`: runs the steps in order through an injected runner, one render at a time; after the steps, reads back what they rewrote (the edit map) before reporting done. A failed step stops the render, but the map is still read back before it reports failed, since `video` may have replaced it before `captions` failed; when a failed `video` left no map, the session drops the old one, the page says so and lists nothing, and saves are refused until a render succeeds. Output is split into lines across chunks; a last line without a line break is still shown.
- `src/review/spawn_step.ts`: the runner used by `review`, which runs each step as this same CLI (`process.execPath` and the CLI's script) in a child process and passes its stdout and stderr to the log.
- Server: `GET /render` returns the status; `POST /render` (own Origin, JSON) starts a render behind any queued save, 409 when one is running, 404 when the session has no runner. Saves are refused while a render runs. `/video` is served with `Cache-Control: no-store`.
- Session: the edit map is read again after a render; `session.map` is a getter, so saves and page loads use the new one.
- Page: a 「書き出す（動画→字幕）」 button (refused while there are unsaved changes, and after a confirmation), a status line and a log, polling while running; it reloads when a render it watched ends, done or failed, so a failed render never leaves the page placing marks by the old map. A missed poll answer is retried while it watches. Each save carries the number of the render the page shows (`X-Review-Render`); a page loaded before the last render, such as an idle tab that never saw it, is refused and told to reload. From the moment it asks for a render until the render ends, the page takes no new marks and ignores another press of the button, since the reload would drop them; a page told a render is already running (409) watches that one and reloads after it. The video's address carries a timestamp so the browser fetches the new file.

## Not in scope

Thumbnail, podcast, blog and shorts.

## Verification

- Pure tests for the steps and status; job tests with a scripted runner (order, failure, restart, read-back failure); spawner tests with a small script; server tests (start, 409s, guards, no-store); a session test where the fake `video` step rewrites the map; a browser test of the button, progress, the unsaved-changes refusal and the reload.
