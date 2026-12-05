# chaffjs as an optional peer (#84)

`chaffjs` checks the article `blog` writes, and brings `openai` and `@anthropic-ai/sdk` with it. A host that only plans edits (MulmoTerminal's editVideo) should not install them.

- `chaffjs` moves from `dependencies` to an optional peer, kept as a devDependency here, like face detection and HTML telops (`plans/feat-library-entry.md`).
- `writeBlog` checks it with `requireOptionalPackages` before asking the model, so a missing package stops `blog` with the install command and spends no model call.
- The package smoke test installs the packed package and checks `chaffjs` is absent and that `writeBlogFor` names it.
