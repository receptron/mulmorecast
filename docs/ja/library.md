# mulmorecast をライブラリとして使う

[English](../library.md)

`import { … } from "mulmorecast"` で、コマンドと確認ページがすることを関数として呼べます。ホスト（編集ソフトや、チャットアプリのカードなど）はコマンドを起動する代わりにこれを呼び、動画の横に同じファイルを書きます。そのため、あとからコマンドや `review` を実行しても、続きから扱えます。

## コマンド

各コマンドは、結果を表示せずに値で返す関数です。入力の横に置くファイルの名前はコマンドと同じです。

- `transcribeVideo` と `checkVideoTranscript` は収録した動画を受け取ります。
- `makeEditedVideo` は収録した動画を受け取ります。
- `makeCaptionsFor`、`translateCaptionsFor`、`makeThumbnailFor`、`makeShortsFor`、`makePodcastFor`、`writeBlogFor`、`writePublishTextFor` は編集後の動画を受け取ります。

どれも `{ inputPath, outputDir, … }` を受け取り、`makeEditedVideo` 以外は道具一式も受け取ります。`loadToolkit()` はコマンドと同じく `mulmorecast.config.json` を読み、`builtinToolkit()` は Claude Code と whisper.cpp を使います。

`planEdit(inputPath, cutOptions?, transcript?, handCuts?)` は書き出さずに編集を決め、`renderPlan(inputPath, outputPath, plan)` で後から書き出せます。編集ファイルと確認ページの書き起こしの行も出しています（`parseHandEdits`、`appendToEditsJson`、`removeFromEditsJson`、`buildRecordingLines`）。

## 生成した文章を直す

確認ページでは、文章モデルが書いた言葉を人が直せます。次の関数で同じ直しができます。種類ごとに、いまの文章を読む関数と、直しを保存する関数があります。どちらも `{ editedVideoPath, outputDir }`（出力の元にした編集後の動画と、出力のフォルダー）を受け取ります。

| 種類                             | 読む                 | 保存する           | ファイル                | 使う次のコマンド |
| -------------------------------- | -------------------- | ------------------ | ----------------------- | ---------------- |
| 字幕の各行、テロップ、話題ラベル | `readCaptionsToFix`  | `saveCaptionsFix`  | `<name>.captions.json`  | `captions`       |
| サムネイルのキャッチコピー       | `readCatchLineToFix` | `saveCatchLineFix` | `<name>.thumbnail.json` | `thumbnail`      |
| ポッドキャストの題と章の題       | `readPodcastToFix`   | `savePodcastFix`   | `<name>.podcast.json`   | `podcast`        |
| 各ショートの題と最初の一言       | `readShortsToFix`    | `saveShortsFix`    | `<name>.shorts.json`    | `shorts`         |

読む関数は、言葉（キャッチコピー以外は、編集後の動画での時刻付き）、`madeFrom`、ファイルの `path`、上限があればその上限（キャッチコピーは `maxChars`、ショートは `maxTitleChars` と `maxHookChars`）を返します。コマンドを実行する前と、コマンドが `madeFrom` を記録する前の版で書いたファイルには `undefined` を返します。後者は直しと突き合わせられないからです。

保存する関数には、読んだときの `madeFrom` と、その種類の文言をファイルの順にすべて渡します。

```ts
await saveCaptionsFix(target, { madeFrom, cues: ["…", "…"], telops: ["…"], topics: ["…"] }); // topics がなければ話題ラベルはそのまま
await saveCatchLineFix(target, { madeFrom, catchLine: "…" });
await savePodcastFix(target, { madeFrom, title: "…", chapters: ["…", "…"] });
await saveShortsFix(target, { madeFrom, shorts: [{ title: "…", hook: "" }] }); // 一言が空なら出しません
```

種類ごとの決まりは確認ページと同じです。

- **字幕とテロップ**: 空にした字幕やテロップの行は消えます。
- **話題ラベル**: 空にした話題ラベルの間は、一つ前のラベルを次のラベルまで出します。
- **題**: 題は空にできません。
- **長さ**: キャッチコピー、ショートの題と一言は上限を超えられません。
- **どの文言も**: 改行や続いた空白は一つの空白にします。
- **変えないもの**: 時刻と、ファイルのそれ以外の内容は変えません。項目が減るのは、字幕、テロップ、話題ラベルを空にしたときだけです。ポッドキャストの章とショートの数は変わりません。

直しは `"handFixed": true` を付けて、途中の状態が見えない書き方で保存し、`{ path, saved }` を返します。その種類のコマンドの次の実行は、元にしたものが変わるまで、文章モデルに聞かずに直した言葉を使います（ファイルごとの条件は[出力ファイル](outputs.md)の形式を参照）。

保存できないときは、ファイルを変えずに `TextFixError` を投げます。`reason` は次のどれかです。

- `malformed`: 直しそのものが誤っています（題が空、文言が上限を超えているなど）。
- `missing`: コマンドがまだファイルを書いていません。メッセージにファイル名が入ります。
- `stale`: 読んだ後にファイルが作り直された（`madeFrom` が違う）、項目の数が違う、またはファイルが読めなくなっています。読み直してから直してください。

一つのファイルへの保存を重ねないでください。それぞれが前の保存の結果を読むからです。そのファイルを書き直す書き出し（`video` のあと `captions`）の最中にも保存しないでください。

## コマンドや `review` と共有するファイル

次のファイルは、ホストと `review` のどちらも書き、コマンドが読みます。項目は[出力ファイル](outputs.md)と、編集ファイルについては[設定](configuration.md)にあります。

- `<name>.edits.json`: 手でのカット、テロップ、置き換え（収録の時刻）
- `<name>.edited.captions.json`、`<name>.edited.thumbnail.json`、`<name>.edited.podcast.json`、`<name>.edited.shorts.json`: 生成した文章（`madeFrom` と `handFixed` 付き）
- 上の直しの形

これらの形はパッケージの約束の一部です。古いホストや古いファイルが読めなくなる変更は互換性のない変更として扱い、版の番号でそれを示します。
