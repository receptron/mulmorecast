# mulmorecast

[English](README.md)

収録したトークやインタビューの動画を一本渡すと、次のものを作ります。

| 出力           | できるもの                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------ |
| 動画           | 無音、聞き取れないほど小さい部分、言いよどみ、手で指定した部分を切った動画                 |
| 字幕           | SRT の字幕ファイルと、字幕、テロップ、話題ラベルを焼き込んだ動画                           |
| ポッドキャスト | 音声だけの番組。チャプター、ジングル、音量の調整つき                                       |
| サムネイル     | 話し手がよく写ったコマにキャッチコピーを載せた画像                                         |
| ショート動画   | 単独で成り立つ場面を切り出した縦長の短い動画。字幕と見出しつき                             |
| ブログ         | 話し手ごとのやりとりに整えた書き起こしの記事。YouTube のチャプター一覧つき                 |
| 公開用の文章   | YouTube のタイトル案、チャプターつきの概要欄、タグと、ショートごとのタイトルとハッシュタグ |

文字起こし（手元の Whisper）、カット、顔の検出、書き出しはすべてこのマシンの上で動きます。文章を作るモデル（既定は Claude Code）に送るのは文字起こしと、書いていれば用語集だけで、映像のコマは外に出ません。例外は自分で有効にしたときだけで、`mulmorecast.config.json` に `reference` を書くと、`captions` が渡された動画（ふつうは編集後の動画）の音声（映像のコマは送りません）と、手がかりとして用語集の語を OpenAI（または設定した `baseUrl`）に送って別に書き起こします。

設計メモ: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

## ドキュメント

- [仕組み](docs/ja/how-it-works.md): 各工程が何をしているか、なぜそうしているか
- [設定](docs/ja/configuration.md): すべての JSON ファイル（手での編集、字幕とサムネイルの見た目、モデルの選択）の項目と既定値
- [出力ファイル](docs/ja/outputs.md): 各コマンドが書くファイルと、それを読むコマンド
- [ライブラリとして使う](docs/ja/library.md): ホストが呼ぶ関数、生成した文章の直し、最後の書き出し、コマンドと共有するファイル

## Claude Code と使う

このリポジトリを Claude Code で開き、使い方を聞くか、動画から出力をつくるよう頼んでください。[CLAUDE.md](CLAUDE.md) に従って、まず何をしたいかを聞き、[.claude/skills/](.claude/skills/) の手順（準備の確認、全部の出力、手直し、ショート動画、見た目、翻訳、困ったとき）で一歩ずつ案内します。動画は手元の機械から出ません。できることの一覧は分野別に [SPEC.ja.md](SPEC.ja.md) にまとめてあります。

## 必要なもの

- Node.js 24 以上
- ffmpeg / ffprobe **7.0 以上**が `PATH` にあること。libass 入りでビルドされたもの（`captions`、`thumbnail`、`shorts` が `ass` フィルタを使います）
- `blog`、`podcast`、`publish`、`captions`、`thumbnail`、`shorts` を既定の文章モデルで使うとき: Claude Code（`claude` が `PATH` にあり、ログイン済み）
- `transcribe` と `check --fill` を既定の文字起こしで使うとき: [whisper.cpp](https://github.com/ggml-org/whisper.cpp) の `whisper-cli` が `PATH` にあること（Mac では `brew install whisper-cpp`、Windows では公開されている `whisper-cli.exe`）と、そのモデル。標準のモデルは `~/mulmoclaude/models/ggml-large-v3-turbo.bin`（約 1.6 GB。MulmoClaude と MulmoTerminal の音声入力と同じ置き場所）です。モデルが無いときは、取得するコマンドを示して止まります。openai-whisper を使う場合は[設定](docs/configuration.md#providers-and-plugins-mulmorecastconfigjson)を見てください
- `captions` で `"telopRenderer": "html"` を使うとき: Playwright の画面なし Chromium（`npx playwright-core install chromium-headless-shell`）
- リポジトリを複製せず npm から入れたとき: 顔の検出（`thumbnail`、`shorts`）、HTML テロップ、ブログの点検に使うパッケージは任意の依存なので、mulmorecast と一緒には入りません。入れた場所に足してください: `npm install @vladmandic/human @tensorflow/tfjs-core @tensorflow/tfjs-backend-wasm @tensorflow/tfjs-converter`、HTML テロップには `npm install playwright-core`、`blog` には `npm install chaffjs`。足りないまま使うと、コマンドはこの入れ方を示して止まります

## すぐに使う

```bash
yarn install
yarn build

node lib/cli.js transcribe talk.mp4                 # output/talk.transcript.json
node lib/cli.js video talk.mp4                      # output/talk.edited.mp4（とその文字起こし、テロップ、対応表）
node lib/cli.js captions output/talk.edited.mp4     # output/talk.edited.srt と talk.edited.captioned.mp4
node lib/cli.js thumbnail output/talk.edited.mp4    # output/talk.edited.thumbnail.jpg
node lib/cli.js shorts output/talk.edited.mp4       # output/talk.edited.short-01.mp4 など と talk.edited.shorts.json
node lib/cli.js podcast output/talk.edited.mp4      # output/talk.edited.podcast.mp3
node lib/cli.js blog output/talk.edited.mp4         # output/talk.edited.blog.md
node lib/cli.js publish output/talk.edited.mp4      # output/talk.edited.youtube.md（shorts の後なら talk.edited.shorts.md も）
```

`transcribe` と `video` は元の収録に対して実行し、ほかのコマンドには**編集後の**動画を渡してください。そうすると時刻が編集後の動画と合います。

編集を手で直すときは、確認ページを開いて、見ながらカットとテロップを指定し（手で切ったものを戻すこともできます）、もう一度書き出します。

```bash
node lib/cli.js review talk.mp4                     # http://127.0.0.1:4321/ 保存先は output/talk.edits.json
node lib/cli.js video talk.mp4
node lib/cli.js captions output/talk.edited.mp4
```

どのコマンドも、入力の後ろに `[output-dir]`（既定は `./output`）と `--config <file>` を取れます（[モデルとプラグイン](docs/ja/configuration.md#モデルとプラグイン-mulmorecastconfigjson)を参照）。

## コマンド

### transcribe

```bash
node lib/cli.js transcribe <input-video> [output-dir] [--model turbo] [--language ja] [--initial-prompt <text>]
```

このマシンの上で単語ごとの時刻つきで文字起こしし、`<name>.transcript.json` に書きます。Whisper が飛ばした部分は音量から見つけて、もう一度文字起こしします。日本語では、既定の指示文のおかげで言いよどみが文字起こしに残り、`video` がそれを切れます。`--initial-prompt ""` でこれを止められます。`<name>.glossary.txt` に 1 行 1 語で名前や用語を書いておくと、Whisper がその表記で書き起こすよう指示文に加え、字幕を整える文章モデルにも渡します。[用語集](docs/ja/configuration.md#用語集-nameglossarytxt)を参照してください。

### check

```bash
node lib/cli.js check <input-video> [output-dir] [--fill] [transcribe のオプション]
```

文字起こしから抜けている発話を報告し、残っている間は終了コード 1 を返します。`--fill` を付けると、抜けた部分だけを文字起こしして書き戻します。

### video

```bash
node lib/cli.js video <input-video> [output-dir] [--margin-db <dB>] [--min-cut <seconds>]
```

`<name>.edited.mp4` を書きます。無音と小さすぎる部分を切り、文字起こしがあれば言いよどみを切り、`<name>.edits.json` があればそのカットとテロップを反映し、音量をそろえます。いくつ切っても口の動きと声はずれません。同じファイルの `corrections`（文字起こしの誤りの置き換え）は、出力のコマンドが文字起こしを読むときに反映します。[設定](docs/ja/configuration.md#手での編集-nameeditsjson)を参照してください。

| オプション    | 既定値 | 意味                                                                           |
| ------------- | ------ | ------------------------------------------------------------------------------ |
| `--margin-db` | 25     | 話し声の大きさから何 dB 下を「小さすぎる」とみなすか。上げると切る量が減ります |
| `--min-cut`   | 0.4    | 切る対象にする静かな部分の最短の長さ（秒）                                     |

手での編集は**元の収録の時刻**で書きます。自動のカットが変わっても位置がずれません（詳しくは[手での編集](docs/ja/configuration.md#手での編集-nameeditsjson)）。

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "あいさつの前" }],
  "telops": [{ "at": "5:10", "text": "ゲスト登場" }]
}
```

### review

```bash
node lib/cli.js review <input-video> [output-dir] [--port <port>]
```

`video` と同じ入力を渡します。このマシンからだけ開けるページ（既定のポートは 4321）で、編集後の動画を、収録の文字起こし全体と並べて再生します。編集で消える部分は取り消し線で示し、手で切ったものは赤、自動で切ったものは灰色です。✂ でその行を切る、ある位置から別の位置までを切る、再生位置にテロップを足す、「戻す」で手で切ったものを元に戻す、文字起こしの誤りを直す（書き起こしで選んで正しい文字を入れ「置き換えを追加」。今ある置き換えは「消す」で外せます）、ができます。保存すると `<name>.edits.json` に書き込みます。ページの書き起こしは保存済みの置き換えを反映して出します。反映するには、ページの「書き出す（動画→字幕）」を押します。`video`、続いて `captions` を実行し、進み具合をページに出して、終わるとページを読み込み直します（失敗したときはエラーをページに残します）。二つのコマンドを自分で実行してもかまいません。置き換えだけなら `video` は要らず、`captions` とほかの出力をもう一度実行すれば足ります。`captions` を一度実行した後は、ページに字幕の各行、テロップ、話題ラベルの文言も並び、その場で直せます（手で書いたテロップは書き換えられないように示します。`<name>.edits.json` で直し、「書き出す（動画→字幕）」で反映します）。「文言を保存」で `<name>.edited.captions.json` に書き戻し、「字幕だけ書き出す」（または `captions`）で、文字起こし、字幕の決まり、手で書いたテロップ、話題ラベルを出すかどうか、用語集、別の書き起こしが変わっていない限り文章モデルに聞き直さずにその文言を焼き込みます。`thumbnail` を一度実行した後は、サムネイルのキャッチコピーも同じように直せ（「見出しを保存」）、次の `thumbnail` がそれを載せます。`podcast` を一度実行した後は、番組の題と章の題も同じように直せ（「題と章を保存」）、次の `podcast` がそれを使います。`shorts` を一度実行した後は、各ショートの題と最初の一言も同じように直せ（「ショートの文言を保存」）、次の `shorts` がそれを焼き込みます（[仕組み](docs/ja/how-it-works.md#review)）。

### captions

```bash
node lib/cli.js captions <edited-video> [output-dir] [--style <style.json>] [--caption-rules youtube|film|compact|phrase] [--translate <言語>] [--regenerate]
```

`<name>.srt`、`<name>.captioned.mp4`、`<name>.captions.json`（整えた字幕。`shorts` が使い回します）を書きます。文章モデルが字幕を整え、誰が話しているかを判定し（字幕は話し手ごとに色が変わります）、テロップを選び、話のまとまりごとに話題を名付けます。話題は左上に常に出すので、途中から見た人にも何の話かわかります。手で書いたテロップも加わります。既定の大きさなら、文字は画面の端から 5% の安全域（`safeArea_pct`）の内側に収まります。`--style` でフォント（入っているものか、スタイルに並べたフォントファイル）、文字の大きさ、色、テロップの見た目を変えられます。スライドの映る動画では、文字の後ろに半透明の箱を敷けます（`"boxOpacity"`）。テレビ番組風の HTML のテロップ（`"telopRenderer": "html"`）も選べます。デザインは三つあり、どれも動きを付けて出てきます。字幕つき動画の頭にタイトル画面を付けることもできます（`"opening"`）。[字幕の見た目](docs/ja/configuration.md#字幕の見た目-captions---style)を参照してください。`mulmorecast.config.json` に `"reference"` を書くと、音声（映像は送りません）を OpenAI の音声認識にも送り、文章モデルがその書き起こしと照らして字幕を直します。[別の書き起こし](docs/ja/configuration.md#別の書き起こし-reference)を参照してください。`--caption-rules` で字幕の決まりを選べます。`youtube`（既定。1 行 16 文字・2 行）、`film`（1 行 13 文字・2 行。1 秒 4 文字で読めるよう字幕ごとに要約）、`compact`（1 行 20 文字・2 行。文字は小さめ）、`phrase`（1 行 18 文字・1 行。小さく飾らない文字を文節の切れ目で区切り、相槌は出さず、自動で選ぶテロップと話題も出しません。話をすべて字幕にするとき向け）です。[字幕の決まり](docs/ja/configuration.md#字幕の決まり-captions---caption-rules)を参照してください。

**手で直した文言。** `<name>.captions.json` にレビューページで直した文言があり、文字起こし、字幕の決まり、手で書いたテロップ、話題ラベルを出すかどうか、用語集、別の書き起こしが作ったときと同じなら、`captions` はそれをそのまま焼き込み、文章モデルには何も聞きません。`--regenerate` を付けると、それでも作り直し、直したファイルは `<name>.captions.old.json` に残します（すでにあれば `.old-2.json` と番号を進め、前の直しを上書きしません）。

**ほかの言語。** 普通に一度実行した後、`captions <edited-video> --translate en` で、その整えた字幕、テロップ、話題ラベルを翻訳します（言語は `en`、`zh-TW`、`zh-Hant-TW` などの言語タグ。`EN` は `en` のように標準の書き方に直してファイル名に使います）。`<name>.en.srt`（YouTube に別の字幕として登録します）、`<name>.en.captions.json`、`<name>.en.captioned.mp4` を書き、日本語の字幕を作ったときと同じ決まりで折り返します。日本語のファイルはそのまま残します。

### thumbnail

```bash
node lib/cli.js thumbnail <edited-video> [output-dir] [--style <style.json>] [--topic <話題>] [--regenerate]
```

1280x720 の `<name>.thumbnail.jpg` を書きます。文章モデルがキャッチコピーとそれが話された時刻を選び、その付近のコマをこのマシンの上で、話し手の顔、くっきりさ、動きの少なさで採点します。`--topic "ビル・ゲイツとの話"`（一度だけ）を付けると、キャッチコピーと絵をその話題を話しているところから選びます。文章モデルが選んだものは `<name>.thumbnail.json` に残します。確認ページでキャッチコピーを直すと、次の `thumbnail` は、文字起こしと `--topic` が変わっていない限り文章モデルに聞かずにそれを使います（`--regenerate` で聞き直し、直したファイルは `<name>.thumbnail.old.json`、すでにあれば `.old-2.json` などに残します）。[サムネイルの見た目](docs/ja/configuration.md#サムネイルの見た目-thumbnail---style)を参照してください。

### shorts

```bash
node lib/cli.js shorts <edited-video> [output-dir] [--style <style.json>] [--min-length <秒>] [--max-length <秒>] [--topic <話題>]… [--regenerate]
```

`<name>.short-01.mp4`、`<name>.short-02.mp4`、… と一覧の `<name>.shorts.json` を書きます。文章モデルが、前後を見なくても意味が通る場面を選び（数は決めず、長さは既定で 30〜90 秒の範囲）、一つずつを縦長 1080x1920 の動画にします。画面はこのマシンの上で見つけた話し手の顔に合わせて切り抜き、字幕と上部の見出しを載せます。どのショート動画も、最初の数秒に大きな一言（問いかけか、いちばん強い主張。話し手の言葉の範囲で）を出し、字幕の中の大事な言葉を大きく色を変えて見せ、場面の中にあるテロップを飛び出すように出します。`--topic "ビル・ゲイツとの話"` を付けると（何度でも付けられます）、その話題を話している場所を探し、それぞれの周りで一番よい区間を切り出します。先に `captions` を実行しておくと、整えた字幕が使われます。`--style` は `captions` と同じファイルです。確認ページで題と一言を直すと、次の `shorts` は、文字起こし、長さ、話題が変わっていない限り、文章モデルに聞かずに同じ場面をその文言で作ります（`--regenerate` を付けると聞き直し、直した一覧は `<name>.shorts.old.json`、すでにあれば `.old-2.json` などに残します）。[仕組み](docs/ja/how-it-works.md#shorts)を参照してください。

### podcast

```bash
node lib/cli.js podcast <edited-video> [output-dir] [--regenerate]
```

`<name>.podcast.mp3` を書きます。文章モデルが選んだ題名とチャプター、`assets/podcast/` の譜面から [jinglescript](https://www.npmjs.com/package/jinglescript) が作るオープニング、チャプターの合図音、エンディング、それに ID3 のチャプター情報が入ります。題名とチャプターは `<name>.podcast.json` に残します。確認ページで直すと、次の `podcast` は、文字起こしが変わっていない限り文章モデルに聞かずにそれを使います（`--regenerate` で聞き直し、直したファイルは `<name>.podcast.old.json`、すでにあれば `.old-2.json` などに残します）。

### blog

```bash
node lib/cli.js blog <edited-video> [output-dir]
```

`<name>.blog.md` を書きます。インタビューを書き起こしとして載せる記事です。題名と短い導入の後、節ごとに、誰の発言かを示して（`増田：…`、`中島：…`）やりとりを並べます。話し手は何人でもよく、文字起こしから分かれば名前で示します。話した言葉はできる限りそのまま残し、消すのは言いよどみと言い直しだけ、直すのは明らかな聞き間違いだけです。言い換え、語順の入れ替え、要約はせず、話した内容を足したり削ったりしません。相手が話している途中の相づちだけの発言（はい、うん）は載せません。やりとりの間に短い説明が入ることがあります。聞き直しても話した量よりずっと短い節は、そのまま使ったうえで警告に名前を出すので、要約になっていないか読んで確かめてください。最後に YouTube がチャプターとして読める `## チャプター` の一覧を付けます。[chaff](https://www.npmjs.com/package/chaffjs) が点検し、指摘があれば題名と導入だけを一度書き直します（やりとりは話したとおりに残すため）。

### publish

```bash
node lib/cli.js publish <edited-video> [output-dir]
```

動画を公開するときに貼り付ける文章を、文字起こしから書きます（文字起こしにないことは書きません）。

- `<name>.youtube.md`: タイトル案、概要欄（要約、YouTube がチャプターとして読める `m:ss 見出し` の形のチャプター一覧、リンクを入れる場所）、タグ。チャプターはポッドキャストと同じ決め方で選び、YouTube が必要とする 3 つに満たないときは一覧を載せません。
- `<name>.shorts.md`: `<name>.shorts.json` にショートが載っているとき（先に `shorts` を実行）、ショートごとのタイトル、短い説明、ハッシュタグ。

YouTube の上限（タイトル、概要欄、タグの文字数、`<` と `>` を使わないこと）とショートのタイトルの長さはコードで確かめます。超えた答えは一度だけ聞き直し、それでも超えていれば、超えたところを示して止まります。

## ライブラリとして使う

`import { … } from "mulmorecast"` で、各コマンドを関数として呼べます。結果は表示せずに値で返し、入力の横に置くファイルの名前はコマンドと同じです: `transcribeVideo`、`checkVideoTranscript`、`makeEditedVideo`、`makeCaptionsFor`、`translateCaptionsFor`、`makeThumbnailFor`、`makeShortsFor`、`makePodcastFor`、`writeBlogFor`、`writePublishTextFor`。どれも `{ inputPath, outputDir, … }` を受け取り、`makeEditedVideo` 以外は道具一式も受け取ります（`loadToolkit()` はコマンドと同じく `mulmorecast.config.json` を読みます）。`makeThumbnailFor` に `faces: "none"` を渡すと、入れなくてもよい顔の検出のパッケージがなくても動きます。このとき結果の `faceSearched` は `false` です（[docs/ja/library.md](docs/ja/library.md#コマンド)）。

`planEdit(inputPath, cutOptions?, transcript?, handCuts?)` は、書き出さずに編集を決めます。残すフレームの範囲と、切る静かな部分・言いよどみを返すので、ホストは計画を見せてから、後で `renderPlan(inputPath, outputPath, plan)` で書き出せます。編集ファイルとレビューの書き起こしの行も出しています（`parseHandEdits`、`appendToEditsJson`、`removeFromEditsJson`、`buildRecordingLines`）。`renderSegments` は、渡した区間の並びを、どの順でもどの速さでも、静かな部分の解析なしに書き出します。`remapTranscriptToSegments` は書き起こしをその時刻に移します（[docs/ja/library.md](docs/ja/library.md#区間の並びを書き出す)）。

確認ページでする生成した文章の直しも関数で呼べます: `readCaptionsToFix` / `saveCaptionsFix`、`readCatchLineToFix` / `saveCatchLineFix`、`readPodcastToFix` / `savePodcastFix`、`readShortsToFix` / `saveShortsFix`。同じファイルに書くので、次のコマンドが直した言葉を使います。`renderFinalVersion` は最後の書き出し（編集後の動画、続いてその字幕）を一度の呼び出しでします。段階ごとに進み具合を知らせ、`AbortSignal` で取り消せ、実行中は文章の直しを受け付けません。[ライブラリとして使う](docs/ja/library.md)を参照してください。

## 開発

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

リントの違反数は減る方向にしか動かない上限で管理しています（ever-better）。`QUALITY.md` を参照してください。これらの文書を最新に保つ決まりは `CLAUDE.md` にあります。
