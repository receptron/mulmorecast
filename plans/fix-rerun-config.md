# fix: name --config in the manual captions rerun advice (#129)

The saved caption wording is reused only while the inputs it was made under stay the same, and the reference
transcription, which a config turns on, is one of them (`CaptionsInputs.reference`). The advice for re-running
`captions` by hand named `--caption-rules` and `--style` but not `--config`, so following it after a run with a custom
config set the hand fixes aside.

Every place that gives that advice now names `--config` too: the three `captions` next steps in
`src/review/review_session.ts`, the page's wording note, the review skill (both places), and `docs/how-it-works.md` /
`docs/ja/how-it-works.md`. No change to hashing or to how the config is found.

Test: `test/test_review_next_steps.ts` checks that every next step that runs `captions` names `--caption-rules`,
`--style` and `--config` (`nextStepsFor` is exported for it).
