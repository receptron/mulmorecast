# mulmorecast をライブラリとして使う

[English](../library.md)

`import { … } from "mulmorecast"` で、コマンドと確認ページがすることを関数として呼べます。ホスト（編集ソフトや、チャットアプリのカードなど）はコマンドを起動する代わりにこれを呼び、動画の横に同じファイルを書きます。そのため、あとからコマンドや `review` を実行しても、続きから扱えます。

## コマンド

各コマンドは、結果を表示せずに値で返す関数です。入力の横に置くファイルの名前はコマンドと同じです。

- `transcribeVideo` と `checkVideoTranscript` は収録した動画を受け取ります。
- `makeEditedVideo` は収録した動画を受け取ります。
- `makeCaptionsFor`、`translateCaptionsFor`、`makeThumbnailFor`、`makeShortsFor`、`makePodcastFor`、`writeBlogFor`、`writePublishTextFor` は編集後の動画を受け取ります。

どれも `{ inputPath, outputDir, … }` を受け取り、`makeEditedVideo` 以外は道具一式も受け取ります。`loadToolkit()` はコマンドと同じく `mulmorecast.config.json` を読み、`builtinToolkit()` は Claude Code と whisper.cpp を使います。

`makeThumbnailFor` は、入れなくてもよい顔の検出のパッケージ（`@vladmandic/human` と三つの `@tensorflow/tfjs-*`）で話している人の顔を探します。それを入れないホストは `faces: "none"` を渡します。顔を探さずにコマを選び、キャッチコピーはコマ全体の下に置きます。このとき結果の `faceSearched` は `false` で、`faceFound` が `false` でも顔がなかったという意味にはなりません。

`planEdit(inputPath, cutOptions?, transcript?, handCuts?)` は書き出さずに編集を決め、`renderPlan(inputPath, outputPath, plan)` で後から書き出せます。編集ファイルと確認ページの書き起こしの行も出しています（`parseHandEdits`、`appendToEditsJson`、`removeFromEditsJson`、`buildRecordingLines`）。

`renderPlan` で書き出すホストは、編集後の書き起こしを自分で書きます。そうすると、編集後の動画を受け取る関数がそれを読めます。`remapTranscript(transcript, plan.frameRanges, plan.timeline.frameRate)` は、録画の書き起こしを `makeEditedVideo` と同じ決まりで編集後の動画の時刻に移します。保存先は `buildOutputPaths(editedVideoPath, outputDir).transcript`（`<name>.edited.transcript.json`）です。

## 区間の並びを書き出す

`renderSegments({ inputPath, outputPath, segments, signal?, onProgress? })` は、録画の一部を渡した順に書き出します。静かな部分を探す解析はしません。区間は動画の時刻での `{ start_s, end_s, speed }` です。前の部分より先に置いても、同じ部分を繰り返しても、速く（`speed` が 1 より大きい）または遅く再生してもかまいません。時刻はフレームの区切りにそろえ、区間の長さはフレーム数を速さで割って、一フレーム単位に丸めます。負の時刻、フレームを一つも含まない区間、0 より大きい数でない速さは、何番目の区間かを示して断ります。

- 音は速さに合わせ（`atempo`、音の高さは変わりません）、区間ごとにちょうどそのフレームの長さに切るので、つなぎ目ごとに映像とずれません。つなぎ目ではそれぞれ短く音を絞り、全体の音量は `renderPlan` と同じにそろえます。
- 音声トラックのない録画は、映像だけで書き出します。
- `onProgress` は `probe`、`audio`（音声トラックがなければ無し）、`video` の段階ごとに `{ step, state }` を受け取ります。`AbortSignal` で取り消すと、動いている ffprobe か ffmpeg を止めます。出力ファイルは書き出しが終わったときだけ置き換えるので、取り消しや失敗のときは前の出力が残り、そのために作ったフォルダーは消します。
- 返り値は、決めた区間（区間ごとの元のフレームと出力のフレーム数）、フレームレート、フレーム数、長さ、音があるかどうかです。
- 区間はそれぞれ、コマンドの引数ではなく ffmpeg のフィルターのファイルの中で録画を開くので、区間がいくつあっても収まります。区間の始まりまで飛び、時刻を見てその区間のフレームだけを残します。飛ぶ先はそれぞれ先に試します（`ffprobe` で 1 フレームだけ読みます）。MPEG-TS のように区間の最初のフレームより後に着いたり、飛ぶこと自体を断られたりしたら、1、2、4…秒ずつ手前から試し直し、最悪は録画の頭から読みます。映像がほかのトラック（音声や、ファイルの頭から始まる別のトラック）より後に始まる録画では、その分だけ ffmpeg の既定より先まで映像を探します。
- 最初の絵に時刻が無い AVI（たとえば B フレームを含むもの）は例外です。AVI が絵を 1 フレームに 1 枚ずつ順に流している場合、区間は時刻ではなくその順番で絵を数えます。書き出す前に映像全体をもう一度読み、そうなっているかを確かめます。どのパケットも頭から数えて自分のフレームの位置にあり、パケットの数も復号できる絵の数も映像の長さに入るフレーム数と同じであることです。そうでなければ（抜けた絵、遅れて始まる絵、復号できない絵、不規則な間隔、長さの食い違いがあれば）、先に変換するよう促すエラーで書き出しを断ります。このような AVI の区間は飛ばずに録画の頭から読むため、区間が後ろにあるほど書き出しに時間がかかります。
- ffmpeg が時刻を動かして読む MPEG-TS（録画の一時停止をまたいで時刻が飛ぶもの、時刻が巻き戻るもの）も、`transcribe` や `video` が測るのと同じく、絵が復号される順番で数えます。編集と同じく、中で同じ絵が続く部分や映像だけが抜けた部分は 1 フレームに縮み、音声は縮まないので、その後の絵は音より先に進みます。区間の時刻はこの時刻、つまり書き起こしと同じ飛びを除いた時刻で指定し、ファイルに書かれた生の時刻ではありません。n 番目の絵は ffmpeg のフィルタが読み取るコマ速度で n コマ目に置かれるので、音声よりずっと後に始まる映像でその速度が本来の 2 倍に読まれると、絵が音からずれていきます。その区間も録画の頭から読みます。例外は、音声よりずっと後に始まり、ffmpeg がコマ速度を読み取れない映像です。これは `transcribe` や `video` と同じく、ファイルに書かれた生の時刻のままです。つないだ録画は絵の大きさがそろっている必要があります。途中で大きさが変わると、それ以降の絵は最初の大きさに切り取られます。
- コマ速度が変わる録画（画面収録や、同じ絵の続くコマを間引いた書き出し）には制限があります。同じ絵が続いている途中から始まる区間では、その絵が失われ、次の絵から始まります。区間がまるごと同じ絵の続く中にあると、映像のない出力になります。`renderPlan`（`video` コマンド）は表示どおりに絵を保ちます。このような録画を `renderSegments` で切るときは、先に一定のコマ速度へ変換してください（`ffmpeg -i <input> -fps_mode cfr -c:v libx264 -c:a copy <output>.mp4`）。
- 編集後の書き起こしは書きません。`remapTranscriptToSegments(transcript, result.segments, result.frameRate)` が、録画の書き起こしを書き出した動画の時刻に移します。これで、編集後の動画を受け取る関数（まず字幕）がそれを読めます。区間は再生する順に並び、二度流れる部分の言葉は二度出ます。言葉の時刻は書き出しが実際に作ったフレームに合わせるので、速い部分の言葉は短くなります。元の順に前へ進む区間の続きは `remapTranscript` と同じ決まりでまとめて移すので、元の順に並んだ区間なら、どの速さでも言葉と文は `remapTranscript` と同じになり、等速なら時刻も同じです。前に戻る区間や繰り返しはそこから数え直すので、途中を通る書き起こしの区切りはそこで分け、それぞれの言葉から文を作り直します。保存先は `buildOutputPaths(outputPath, outputDir).transcript` です。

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
await saveCaptionsFix(target, { madeFrom, cueStarts_s, cues: ["…", "…"], telops: ["…"], topics: ["…"] }); // topics がなければ話題ラベルはそのまま
await saveCatchLineFix(target, { madeFrom, catchLine: "…" });
await savePodcastFix(target, { madeFrom, title: "…", chapters: ["…", "…"] });
await saveShortsFix(target, { madeFrom, shorts: [{ title: "…", hook: "" }] }); // 一言が空なら出しません
```

種類ごとの決まりは確認ページと同じです。

- **字幕とテロップ**: 空にした字幕やテロップの行は消えます。
- **字幕の開始時刻**: `cueStarts_s` は、読んだときの各字幕の開始時刻です（`captions.cues.map((cue) => cue.start_s)`）。渡すと、ファイルの開始時刻と食い違う保存は断ります。作り直した字幕は、別の言葉から同じ数の行になることがあるからです。相槌を外す `phrase` の決まりでは必須です。
- **話題ラベル**: 空にした話題ラベルの間は、一つ前のラベルを次のラベルまで出します。
- **題**: 題は空にできません。
- **長さ**: キャッチコピー、ショートの題と一言は上限を超えられません。
- **どの文言も**: 改行や続いた空白は一つの空白にします。ただし字幕、テロップ、話題ラベルで、空白のほかはファイルのとおりに送られたものは、保存されていた文言をそのまま残します。
- **変えないもの**: 時刻と、ファイルのそれ以外の内容は変えません。項目が減るのは、字幕、テロップ、話題ラベルを空にしたときだけです。ポッドキャストの章とショートの数は変わりません。

直しは `"handFixed": true` を付けて、途中の状態が見えない書き方で保存し、`{ path, saved }` を返します。その種類のコマンドの次の実行は、元にしたものが変わるまで、文章モデルに聞かずに直した言葉を使います（ファイルごとの条件は[出力ファイル](outputs.md)の形式を参照）。

保存できないときは、ファイルを変えずに `TextFixError` を投げます。`reason` は次のどれかです。

- `malformed`: 直しそのものが誤っています（題が空、文言が上限を超えているなど）。
- `missing`: コマンドがまだファイルを書いていません。メッセージにファイル名が入ります。
- `stale`: 読んだ後にファイルが作り直された（`madeFrom` が違う）、項目の数が違う、字幕の開始時刻（`cueStarts_s`）がファイルと違うか、決まりが求めるのに無い（`phrase`）、またはファイルが読めなくなっています。読み直してから直してください。
- `rendering`: この編集後の動画の `renderFinalVersion` が同じプロセスで実行中です。終わってから保存し直してください。

一つのファイルへの保存を重ねないでください。それぞれが前の保存の結果を読むからです。そのファイルを書き直す書き出し（`video` のあと `captions`）の最中にも保存しないでください。保存が断るのは、同じプロセスで始めた書き出しだけです。

## 最後の書き出し

`renderFinalVersion(request, tools)` は、`review` の書き出しと同じく最後の版を作ります。まず編集後の動画（`makeEditedVideo`）、次にその動画に字幕を焼き込みます（編集後の動画に対する `makeCaptionsFor`）。二つの段階の結果を `{ video, captions }` で返します。

```ts
const controller = new AbortController();
const { video, captions } = await renderFinalVersion(
  {
    inputPath: "talk.mp4", // 収録した動画
    outputDir: "output",
    signal: controller.signal, // 省略可
    onProgress: ({ step, state }) => showStatus(`${step} ${state}`), // "video" | "captions"、"started" | "done"
  },
  await loadToolkit(),
);
```

ほかに、`makeEditedVideo` と同じ `cutOptions`、`makeCaptionsFor` と同じ `stylePath` と `rules` も受け取ります。`review` と違い、字幕の決まりを既存の `<name>.edited.captions.json` から読みません。前の `captions` と同じ `rules` と `stylePath` を渡してください。渡さないと、`phrase`、`film`、`compact` で手直しした字幕を `youtube` で作り直し、手直しは脇に取り置きます。

- **進み具合**: `onProgress` は各段階の始まりと終わりに呼ばれます。失敗した段階には `done` を知らせません。
- **取り消し**: 各段階の前に `signal` を確かめます。`onProgress` が段階の始まりを知らせた直後にも確かめます。取り消されると、その時に動いているコマンド（ffmpeg、ffprobe、組み込みの実行で動かす文章モデル）を止め、`signal` の理由で失敗します。道具一式にホスト独自の `run` を渡した場合、そのコマンドは止めません。取り消しが届いても段階の仕事が終わった場合（最後のコマンドがもう終わっていた、またはホスト独自の `run` が止まらなかった）は、作ったものを残します。動画の段階なら字幕の前で止まり、字幕の段階なら最後の版を返します。
- **取り消した後のファイル**: 動画を書き出している最中の取り消しでは、編集の対応表は残りません（動画を書き出す前に消すため）。そのため `review` や次の実行は、書き出しが終わらなかったことが分かります。動画の段階が終わった後なら、編集後の動画とその対応表は残ります。字幕を作っている最中の取り消しでは、字幕は途中までのものが残ります。最後の版を作るには、もう一度書き出してください。
- **書き出し中の保存の禁止**: 書き出しは、その編集後の動画への文章の直しで保存中のものを待ってから始めるので、直した言葉を読みます。実行中は、その編集後の動画への文章の直しの保存が `TextFixError`（`reason` は `rendering`）を投げ、同じ出力への二つ目の `renderFinalVersion` もすぐ失敗します。`isFinalRenderRunning({ editedVideoPath, outputDir })` で実行中かどうか分かるので、ホストは自分の編集（`<name>.edits.json` への書き込みを含む）を控えられます。この禁止は同じプロセスの中だけで効きます。

## コマンドや `review` と共有するファイル

次のファイルは、ホストと `review` のどちらも書き、コマンドが読みます。項目は[出力ファイル](outputs.md)と、編集ファイルについては[設定](configuration.md)にあります。

- `<name>.edits.json`: 手でのカット、テロップ、置き換え（収録の時刻）
- `<name>.edited.captions.json`、`<name>.edited.thumbnail.json`、`<name>.edited.podcast.json`、`<name>.edited.shorts.json`: 生成した文章（`madeFrom` と `handFixed` 付き）
- 上の直しの形

これらの形はパッケージの約束の一部です。古いホストや古いファイルが読めなくなる変更は互換性のない変更として扱い、版の番号でそれを示します。
