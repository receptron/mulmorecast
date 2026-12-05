# 設定

[English](../configuration.md) · [README](../../README.ja.md)

設定はすべて JSON ファイルです。特に書いていない限りどの項目も省略でき、省いた項目は既定値のままです。知らない項目を誤りとして扱う場所では、書き間違いが黙って無視されずに報告されます。

## 手での編集: `<name>.edits.json`

`video` が `<output-dir>/<name>.edits.json` から読みます。`<name>` は元の収録の名前です。自分で書くか、`review` が書き込みます（追記と、ページで戻した手のカットや消した置き換えの削除）。

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "あいさつの前" }],
  "telops": [{ "at": "5:10", "text": "ゲスト登場" }],
  "corrections": [{ "from": "誤変換", "to": "正しい語", "note": "聞き違い" }]
}
```

| 項目                 | 型     | 意味                                           |
| -------------------- | ------ | ---------------------------------------------- |
| `cuts[].start`       | 時刻   | 必須。カットの始まり                           |
| `cuts[].end`         | 時刻   | 必須。カットの終わり。`start` より後であること |
| `cuts[].note`        | 文字列 | 省略可。自分用のメモで、処理には使いません     |
| `telops[].at`        | 時刻   | 必須。テロップが出る時刻                       |
| `telops[].text`      | 文字列 | 必須。空白だけは不可。前後の空白は取り除きます |
| `telops[].note`      | 文字列 | 省略可                                         |
| `corrections[].from` | 文字列 | 必須。空白だけは不可。文字起こしでの書き方     |
| `corrections[].to`   | 文字列 | 必須（空でもよい）。正しい書き方               |
| `corrections[].note` | 文字列 | 省略可                                         |

- **時刻は元の収録の時刻です。** 自動のカットが変わっても位置がずれません。書き方は `m:ss`、`h:mm:ss`（どちらも `.小数` を付けられます）、または秒数です。
- どの一覧も省略できます。それ以外の項目は、一番外側でも各項目の中でも誤りになります。
- **置き換え**（`corrections`）は、文字起こしの誤りを直します。`captions`、`thumbnail`、`podcast`、`blog`、`shorts` が文字起こし（収録のものでも編集後のものでも）を読むたびに、書いた順に、それぞれ一度ずつすべての出現を置き換えます。編集ファイルは文字起こしと同じフォルダで探し、まず `<name>.transcript.json` の横の `<name>.edits.json`、`<name>.edited.transcript.json` ならその次に収録の `<name>.edits.json` を見ます。探すのは文字起こしの単語を字幕と同じつなぎ方でつないだ文で、単語をまたいで見つかったときはそれらをまとめて一つの単語にし、時刻はまとめた範囲にします。見つかった区切りの文は単語から作り直します。ディスク上の文字起こしは書き換えません。置き換えを変えても `video` の書き出し直しは要らず、出力のコマンドをもう一度実行すれば反映します。`transcribe` と `check` は文字起こしをそのまま読みます。
- その瞬間が切られたテロップは報告して外します。
- `review` は既存の項目の後ろに `"note": "review"` を付けて追記し、もとの項目は書かれたまま残します。ページの「戻す」で戻したカットと「消す」で外した置き換えは消します。

カットやテロップを編集したら、`video`、続いて `captions` をもう一度実行します。置き換えだけを編集したときは、まず `captions`、続いてほかに作り直したい出力をもう一度実行します（`shorts` の字幕の文は `captions` が書く `<name>.captions.json` から取ります）。

## 字幕の見た目: `captions --style`

```bash
node lib/cli.js captions output/talk.edited.mp4 --style style.json
```

大きさ、縁取り、余白は 1920x1080 の画面での画素数で、動画の大きさに合わせて拡大縮小します。色は `#RRGGBB` で書きます。

```json
{
  "caption": { "font": "Hiragino Sans", "size": 160, "color": "#FFFFFF", "outlineColor": "#000000", "outline": 5, "bold": true, "margin": 50 },
  "speakerColors": { "host": "#8FD8FF", "other": "#B9F5A0" },
  "telop": { "font": "Hiragino Sans", "size": 92, "color": "#FFE600", "outlineColor": "#1A1A1A", "outline": 7, "bold": true, "margin": 200 },
  "telopDuration_s": 4,
  "telopRenderer": "ass",
  "htmlTelop": { "band": "#E8175D", "bandShade": "#7A002C", "border": "#FFFFFF", "label": "" },
  "topic": { "font": "Hiragino Sans", "size": 144, "color": "#FFFFFF", "outlineColor": "#000000", "outline": 7, "bold": true, "margin": 36 },
  "showTopics": true
}
```

上の内容がそのまま既定値です。`captions --translate` も、訳した字幕の動画に同じファイルを使います。

### `caption`、`telop`、`topic`（文字の見た目）

| 項目           | 既定値（caption / telop / topic） | 意味                                                                                             |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `font`         | `Hiragino Sans`                   | フォント名。カンマ、改行、`" ' < > \ ; { }` は使えません                                         |
| `size`         | `160` / `92` / `144`              | 文字の大きさ。`160` だと字幕の一行いっぱいが画面の幅の九割ほどになり、スマートフォンでも読めます |
| `color`        | `#FFFFFF` / `#FFE600` / `#FFFFFF` | 文字の色。字幕ではゲストの色                                                                     |
| `outlineColor` | `#000000` / `#1A1A1A` / `#000000` | 縁取りの色                                                                                       |
| `outline`      | `5` / `7` / `7`                   | 縁取りの太さ                                                                                     |
| `bold`         | `true` / `true` / `true`          | 太字にするか                                                                                     |
| `margin`       | `50` / `200` / `36`               | 画面の端からの距離。字幕は下端から、テロップと話題ラベルは上端から                               |

`topic` は左上の話題ラベルです。いま何の話をしているかを短く常に出し、途中から見た人にも話の文脈がわかるようにします。テロップの既定の `margin` はこのラベルの下に来るよう取ってあり、一番長いテロップと一番長いラベルでも重なりません。

### その他の項目

| 項目                  | 既定値    | 意味                                                                              |
| --------------------- | --------- | --------------------------------------------------------------------------------- |
| `speakerColors.host`  | `#8FD8FF` | 聞き手の字幕の色                                                                  |
| `speakerColors.other` | `#B9F5A0` | それ以外の人の字幕の色。ゲストは `caption.color` を使います（ほかの項目名は誤り） |
| `telopDuration_s`     | `4`       | テロップを表示する秒数                                                            |
| `telopRenderer`       | `ass`     | `ass`: 字幕と同じ縁取り文字、`html`: デザインした帯（画面なし Chromium が必要）   |
| `htmlTelop.band`      | `#E8175D` | 帯の色                                                                            |
| `htmlTelop.bandShade` | `#7A002C` | 帯の下の影の色                                                                    |
| `htmlTelop.border`    | `#FFFFFF` | 帯の縁取りの色                                                                    |
| `htmlTelop.label`     | `""`      | 角に付ける小さな札（例: `POINT`）。空なら付けません                               |
| `showTopics`          | `true`    | `false` にすると話題ラベルを出さず、文章モデルにも頼みません                      |

`"telopRenderer": "html"` のときも、テロップの文字は `telop` の `font`、`size`、`color`、`outlineColor` を使います。`htmlTelop` にほかの項目を書くと誤りになります。

### ショート動画

`shorts --style` も同じファイルを使います。字幕は `caption` と `speakerColors` を、上部の見出しは `telop` のフォント、大きさ、色、縁取りを使います。字幕の大きさは、一行いっぱいが横長の画面を埋めるのと同じ割合で細い画面を埋めるよう縮め、余白（`margin`）は縦長の配置のものに置き換わります（字幕は再生画面のボタンより上、見出しは上端から少し下）。場面の中のテロップは `telop` と `telopDuration_s` を使います。`telopRenderer` と `htmlTelop` は使いません（いつも縁取りの文字で描きます）。ショート動画には見出しがあるので、話題ラベルは描きません。ショート動画だけが描くものは `shorts` にまとめます。

| 項目                       | 既定                                                                                                                                  | 意味                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `shorts.hook`              | `{ "font": "Hiragino Sans", "size": 120, "color": "#FFFFFF", "outlineColor": "#E8175D", "outline": 10, "bold": true, "margin": 560 }` | 最初の一言。`margin` は上端からの距離で、一言が消えた後は場面のテロップが同じ場所に出ます |
| `shorts.hookDuration_s`    | `2.5`                                                                                                                                 | 最初の一言を出しておく秒数                                                                |
| `shorts.emphasisColor`     | `"#FFE600"`                                                                                                                           | 字幕の中で目立たせる言葉の色                                                              |
| `shorts.emphasisScale_pct` | `120`                                                                                                                                 | その大きさ（字幕の大きさに対する百分率）                                                  |

`shorts` の中にほかの項目があるとエラーにします。残りはコマンドで指定します。

| 指定           | 既定 | 意味                                                                             |
| -------------- | ---- | -------------------------------------------------------------------------------- |
| `--min-length` | `30` | 一番短いショート動画の秒数                                                       |
| `--max-length` | `90` | 一番長いショート動画の秒数                                                       |
| `--topic`      | なし | ショート動画にする話題。何度でも付けられます（なしなら単独で成り立つ場面すべて） |

## 字幕の決まり: `captions --caption-rules`

字幕の 1 行の文字数、行数、読む速さです。どれも句読点は使わず、間は空白にします。

| ひな形    | 1 行の文字数 | 行数 | 字幕の大きさ（`caption.size` に対して） | 言葉                                                       |
| --------- | ------------ | ---- | --------------------------------------- | ---------------------------------------------------------- |
| `youtube` | 16           | 2    | 100%                                    | 話したまま整える（既定）                                   |
| `film`    | 13           | 2    | 100%                                    | 出ている間に 1 秒 4 文字で読める長さへ、字幕ごとに要約する |
| `compact` | 20           | 2    | 80%                                     | 話したまま整える                                           |

`film` では、文章モデルに字幕ごとの上限（4 文字以上、2 行まで）を渡します。上限は努力目標で、答えが上限より長い字幕は書き起こしの言葉のままにし、そのまま残した数に数えます。選んだひな形は `<name>.captions.json` の `rules` に残し、`--translate` はそれに従って折り返します（`film` では訳した字幕にも字幕ごとの同じ上限を、訳す言語の文字数に直して渡します。`--translate` と `--caption-rules` は一緒に使えません）。ショート動画は、どのひな形でも縦長用の決まりのままです。

## サムネイルの見た目: `thumbnail --style`

大きさは 1280x720 のサムネイルでの画素数です。既定値はこのとおりです。

```json
{
  "text": { "font": "Hiragino Sans", "size": 118, "color": "#FFE600", "outlineColor": "#000000", "outline": 9, "bold": true, "margin": 36 },
  "maxLineChars": 9,
  "bandOpacity": 0.45,
  "bandHeight": 300,
  "maxZoom": 1.3
}
```

| 項目           | 既定値 | 意味                                                      |
| -------------- | ------ | --------------------------------------------------------- |
| `text`         | 上記   | キャッチコピーの文字の見た目。項目は上の `caption` と同じ |
| `maxLineChars` | `9`    | キャッチコピーを改行するまでの文字数。1 以上の整数        |
| `bandOpacity`  | `0.45` | 文字の後ろの帯の暗さ。0（なし）から 1（黒）まで           |
| `bandHeight`   | `300`  | その帯の高さ                                              |
| `maxZoom`      | `1.3`  | 顔に向けて拡大してよい倍率。`1` なら画面全体を残します    |

## モデルとプラグイン: `mulmorecast.config.json`

作業中のディレクトリから読みます。`--config <file>` で別のファイルを指定することもできます（どのコマンドでも、コマンド名の前でも後でも使えます）。

```json
{
  "plugins": ["./examples/plugins/openai_compatible.ts"],
  "text": { "provider": "openai-compatible", "options": { "baseUrl": "http://localhost:11434/v1", "model": "llama3.1" } },
  "transcriber": { "provider": "whisper-cli", "options": { "model": "turbo", "language": "ja" } }
}
```

| 項目                   | 既定値        | 意味                                                                                                               |
| ---------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------ |
| `plugins`              | `[]`          | 読み込むモジュール。パスは設定ファイルのディレクトリから解決し、それ以外はそこに入れたパッケージとして読み込みます |
| `text.provider`        | `claude-code` | 文章モデル。ブログ、ポッドキャストのチャプター、字幕の言い回しと話し手、サムネイルのキャッチコピー                 |
| `text.options`         | `{}`          | そのモデルに渡す設定                                                                                               |
| `transcriber.provider` | `whisper-cli` | 文字起こし。`transcribe`、`check --fill`                                                                           |
| `transcriber.options`  | `{}`          | その文字起こしに渡す設定                                                                                           |

一番外側や `text` / `transcriber` の中にほかの項目を書くと誤りになります。

### `whisper-cli` の設定

| 設定            | 既定値                                      | 意味                                                        |
| --------------- | ------------------------------------------- | ----------------------------------------------------------- |
| `model`         | `turbo`                                     | Whisper のモデル                                            |
| `language`      | `ja`                                        | 話されている言語                                            |
| `initialPrompt` | `ja` なら言いよどみを並べた一行、ほかはなし | Whisper が最初に読んでまねる文。`""` で既定のものを止めます |

知らない設定は誤りになります。コマンドラインの `--model`、`--language`、`--initial-prompt` はファイルより優先されます。

### プラグインの書き方

プラグインは `providers` を書き出すモジュールです。`providers` は `{ kind: "text" | "transcriber", name, create(options, context) }` の一覧です。`create` は、文章モデルなら `{ name, ask(prompt) }`、文字起こしなら `{ name, transcribe({ wavPath, source }) }` を返します。文字起こしの時刻は WAV の時刻でなければなりません（型は `src/providers/types.ts`）。同じ名前を二度使うと誤りになり、知らない名前を指定すると使える名前の一覧を表示します。プラグインは実行されるコードなので、信頼できるモジュールだけを読み込んでください。

`examples/plugins/openai_compatible.ts` は、OpenAI 互換の対話 API で使える文章モデルです（`model` は必須、`baseUrl`、`apiKeyEnv`（既定は `OPENAI_API_KEY`）、`timeout_ms` は省略可）。Node 24 以降は `.ts` のプラグインをそのまま読み込めます。

## ポッドキャストの音: `assets/podcast/*.json`

`intro.json`、`stinger.json`、`outro.json` は [jinglescript](https://www.npmjs.com/package/jinglescript) の譜面です。編集すると番組の音が変わります。同じ譜面からは毎回同じ音ができます。
