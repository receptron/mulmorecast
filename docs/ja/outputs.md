# 出力ファイル

[English](../outputs.md) · [README](../../README.ja.md)

すべてのファイルは `[output-dir]`（既定は `./output`）に入り、入力した動画の名前 `<name>` に接尾辞を付けた名前になります。そのため、編集後の動画 `talk.edited.mp4` を渡したコマンドは `talk.edited.*` を書きます。

収録が `talk.mp4` のとき:

| ファイル                                                       | 書くコマンド                                                | 読むコマンド                                                                                             |
| -------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `talk.transcript.json`                                         | `transcribe`。`check --fill` が直します                     | `video`（言いよどみのカット）、`check`、`review`（動画の横の一覧）。`talk.mp4` を渡したコマンド          |
| `talk.glossary.txt`                                            | 自分                                                        | `transcribe`、`check --fill`（Whisper の指示文）。`captions`（文言）                                     |
| `talk.edits.json`                                              | 自分、または `review`（追記。戻したカットと置き換えの削除） | `video`（カット、テロップ）。`captions`、`thumbnail`、`podcast`、`blog`、`publish`、`shorts`（置き換え） |
| `talk.edited.mp4`                                              | `video`                                                     | `review`、およびこれを渡したすべてのコマンド                                                             |
| `talk.edited.transcript.json`                                  | `video`（文字起こしがあるとき）                             | 編集後の動画を渡した `captions`、`thumbnail`、`podcast`、`blog`、`publish`、`shorts`                     |
| `talk.edited.telops.json`                                      | `video`（必ず書きます。手のテロップがなければ空）           | `captions`、`review`                                                                                     |
| `talk.edited.map.json`                                         | `video`（書き出しが成功した後）                             | `review`                                                                                                 |
| `talk.edited.srt`                                              | `captions`                                                  | YouTube の字幕として登録します                                                                           |
| `talk.edited.captioned.mp4`                                    | `captions`（スタイルに `opening` があれば頭にタイトル画面） | —                                                                                                        |
| `talk.edited.captions.json`                                    | `captions`、`review`（文言の直し）                          | `shorts`、`captions --translate`、次の `captions`（手で直した文言をそのまま使います）、`review`          |
| `talk.edited.reference.json`                                   | `captions`（設定に `reference` があるときだけ）             | 次の `captions`（合っている間は送り直しません）                                                          |
| `talk.edited.captions.old.json`、`.old-2.json` など            | `captions`（手で直した文言を作り直すとき）                  | あなた（よけておいた直し）                                                                               |
| `talk.edited.en.srt`、`.en.captions.json`、`.en.captioned.mp4` | `captions --translate en`（どの言語タグでも）               | SRT を YouTube に別の字幕として登録します                                                                |
| `talk.edited.short-01.mp4` など                                | `shorts`                                                    | —                                                                                                        |
| `talk.edited.shorts.json`                                      | `shorts`、`review`（題と一言の直し）                        | 次の `shorts`（載っている動画を消し、手で直した題と一言をそのまま使います）、`publish`、`review`         |
| `talk.edited.shorts.old.json`、`.old-2.json` など              | `shorts`（手で直した題と一言を選び直すとき）                | あなた（よけておいた直し）                                                                               |
| `talk.edited.thumbnail.jpg`                                    | `thumbnail`                                                 | —                                                                                                        |
| `talk.edited.thumbnail.json`                                   | `thumbnail`、`review`（キャッチコピーの直し）               | 次の `thumbnail`（手で直したキャッチコピーをそのまま使います）、`review`                                 |
| `talk.edited.thumbnail.old.json`、`.old-2.json` など           | `thumbnail`（手で直したキャッチコピーを選び直すとき）       | あなた（よけておいた直し）                                                                               |
| `talk.edited.podcast.mp3`                                      | `podcast`                                                   | —                                                                                                        |
| `talk.edited.podcast.json`                                     | `podcast`、`review`（題と章の題の直し）                     | 次の `podcast`（手で直した題をそのまま使います）、`review`                                               |
| `talk.edited.podcast.old.json`、`.old-2.json` など             | `podcast`（手で直した題を選び直すとき）                     | あなた（よけておいた直し）                                                                               |
| `talk.edited.blog.md`                                          | `blog`                                                      | —                                                                                                        |
| `talk.edited.youtube.md`                                       | `publish`                                                   | YouTube のタイトル、概要欄、タグの欄に貼り付けます                                                       |
| `talk.edited.shorts.md`                                        | `publish`（`talk.edited.shorts.json` にショートがあるとき） | ショートごとのタイトルと説明の欄に貼り付けます（ハッシュタグも含みます）                                 |

どのコマンドも、渡された動画の `<name>.transcript.json` を読みます。編集後の動画なら、`video` が書いた、すでに編集後の時刻になっているものです。

## 形式

**別の書き起こし**（`*.reference.json`）: `{ "madeFrom", "model", "chunks": [{ "start_s", "end_s", "text" }] }`。音声の区切りごとに OpenAI が聞き取った文です。音声そのものは残しません。`madeFrom` は送る区切り、`captions` に渡した動画の大きさ（バイト数）、用語集、モデル・言語・送り先から計算した値で、これが合う間は `captions` は音声を送らずにこのファイルを使います。

**文字起こし**（`*.transcript.json`）: 区切りと単語、時刻は秒。

```json
{ "language": "ja", "segments": [{ "start_s": 0, "end_s": 4.04, "text": "…", "words": [{ "start_s": 0, "end_s": 0.12, "text": "…", "probability": 0.95 }] }] }
```

**テロップ**（`*.edited.telops.json`）: 編集後の時刻での手のテロップ。`{ "start_s", "text" }` の一覧です。表示する長さは字幕の見た目の `telopDuration_s` です。

**対応表**（`*.edited.map.json`）: `{ "frameRate": { "numerator", "denominator" }, "frameRanges": [{ "first", "last" }, …] }`。編集後の動画が持つ収録のコマを順に並べたものです。`review` はこれを使って、編集後の動画の瞬間を収録の時刻に戻します。

**整えた字幕**（`*.captions.json`）: `{ "cues": [{ "start_s", "end_s", "text", "speaker" }], "telops": [{ "start_s", "text" }], "topics": [{ "start_s", "text" }], "rules": "youtube" }`。焼き込んだとおりの字幕、テロップ、話題ラベルで、`speaker` は `guest`、`host`、`other` のどれか（ないこともあります）です。話題ラベルは次のラベルが始まるまで出ます。`rules` は字幕を作ったときの決まりのひな形で、翻訳もこれに従います。`telops` や `topics` のないファイルは、それがないものとして読み、`rules` のないファイルは `youtube` として読みます。`captions` は `madeFrom`（字幕を作ったもと、つまり文字起こし、字幕の決まり、手で書いたテロップ、話題ラベルを出すかどうか、一度に頼む字幕の数、あれば用語集と別の書き起こしから計算した値）も書きます。レビューページの文言の直しを保存すると `"handFixed": true` が付きます。`captions` は `handTelops`（`telops` に合わせた手のテロップ。`{ "start_s", "text" }` の一覧で、なければ空）も書き、レビューページはそれを書き換えられないように示します。これのないファイルは `*.edited.telops.json` と照らし合わせます。`handFixed` があり `madeFrom` が今の実行に合う間は、次の `captions` は文章モデルに聞かずにこの文言を焼き込みます。手で直したファイルの `madeFrom` が合わなくなったら（`--regenerate` のときも）そのファイルを `*.captions.old.json`（すでにあれば空いている `*.captions.old-2.json`、`-3` など。前の写しは上書きしません）に写して知らせ、字幕を作り直します。`handFixed` のないファイルはそのまま上書きします。

**サムネイルの選択**（`*.thumbnail.json`）: `{ "catchLine", "moments_s": [秒], "madeFrom" }`。文章モデルが選んだキャッチコピーと、コマを探す瞬間です。時刻は `thumbnail` に渡した動画の時刻です。`madeFrom` は置き換えを反映した文字起こしの時刻付きの行（文章モデルが読むもの）と `--topic` から計算した値です。確認ページで保存すると `catchLine` を置き換え、`"handFixed": true` が付きます。`handFixed` があり `madeFrom` が合う間は、次の `thumbnail` は文章モデルに聞かずにこのキャッチコピーと瞬間を使います。手で直したファイルの `madeFrom` が合わなくなったら（`--regenerate` のときも）そのファイルを `*.thumbnail.old.json`（すでにあれば空いている `-2`、`-3` など）に写して知らせ、聞き直します。`handFixed` のないファイルはそのまま上書きします。

**ポッドキャストの構成**（`*.podcast.json`）: `{ "title", "chapters": [{ "start_s", "title" }], "madeFrom" }`。文章モデルが選んだ題名とチャプターです。始まりの時刻は `podcast` に渡した動画の時刻です。チャプターは 0 から始まり、それぞれ一つ前より後に始まります。そうでないファイルは読み込みを断ります。`madeFrom` は置き換えを反映した文字起こしの時刻付きの行（文章モデルが読むもの）、発話の正確な始まり、話の終わり、チャプターの最短の長さから計算した値です。確認ページで保存すると題を置き換え（始まりは変えません）、`"handFixed": true` が付きます。使い回しの決まりはサムネイルの選択と同じで、よけておくファイルは `*.podcast.old.json` です。

**ショート動画の一覧**（`*.shorts.json`）: `{ "shorts": [{ "file", "start_s", "end_s", "title", "hook", "keywords", "topic", "reason" }], "madeFrom" }`。時刻は切り出し元の動画の時刻です。`hook` は最初の一言（なければ空）、`keywords` は目立たせた言葉、`topic` はその場面が答えた `--topic`（付けなかったときは項目ごとありません）、`reason` は単独で成り立つ理由です。`madeFrom` は、置き換えを反映した文字起こしの時刻付きの行、発話の正確な端と単語の時刻、長さと文字数の上限、`--topic` から作った値です。確認ページから保存すると、題と一言だけを置き換えて `"handFixed": true` を付けます。使い回しの決まりはサムネイルの選択と同じで、よけておくファイルは `*.shorts.old.json` です。

**手での編集**（`*.edits.json`）: [設定](configuration.md#手での編集-nameeditsjson)を参照してください。
