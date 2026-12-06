import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildRetryPrompt } from "../src/publish/ask_with_retry.js";
import { charCount, tagListChars, YOUTUBE_DESCRIPTION_MAX_CHARS } from "../src/publish/publish_limits.js";
import { buildShortPostsPrompt, checkShortPosts, parseShortPostsReply, parseShortsList, renderShortPosts, type ShortPost } from "../src/publish/short_posts.js";
import { writePublishText } from "../src/publish/write_publish_text.js";
import {
  buildDescription,
  buildYouTubePrompt,
  checkYouTubePost,
  parseYouTubeReply,
  renderYouTubeText,
  shownChapters,
  type YouTubePost,
} from "../src/publish/youtube_post.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import type { CommandRunner } from "../src/run_command.js";
import type { Transcript } from "../src/transcript/transcript.js";

const segment = (start_s: number, text: string) => ({ start_s, end_s: start_s + 5, text, words: [] });

const transcript: Transcript = {
  language: "ja",
  segments: [
    segment(0, "今日は畑の話をします"),
    segment(70.4, "春の種まきについて"),
    segment(140.2, "水やりのこつ"),
    segment(150, ""),
    { ...segment(210.7, "収穫のあとで"), end_s: 300 },
  ],
};

const CHAPTERS = [
  { start: "0:00", title: "はじめに" },
  { start: "1:10", title: "種まき" },
  { start: "2:20", title: "水やり" },
  { start: "3:31", title: "収穫" },
];

const youtubeReply = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    titles: ["畑の一年", "種まきから収穫まで", "水やりのこつ"],
    summary: "畑の一年を話します。",
    chapters: CHAPTERS,
    tags: ["畑", "家庭菜園"],
    ...overrides,
  });

const post = (overrides: Partial<YouTubePost> = {}): YouTubePost => ({
  titles: ["一", "二", "三"],
  summary: "要約",
  chapters: [
    { start_s: 0, title: "a" },
    { start_s: 70, title: "b" },
    { start_s: 140, title: "c" },
  ],
  tags: ["t"],
  ...overrides,
});

describe("publish limits", () => {
  it("counts code points, not UTF-16 units", () => {
    expect(charCount("畑🌱")).toBe(2);
  });

  it("counts tags as YouTube does: commas between, quotes around a tag with a space", () => {
    expect(tagListChars([])).toBe(0);
    expect(tagListChars(["ab"])).toBe(2);
    expect(tagListChars(["ab", "c d"])).toBe(2 + 1 + 3 + 2);
  });
});

describe("buildYouTubePrompt", () => {
  it("asks for the JSON fields and includes the timed transcript", () => {
    const prompt = buildYouTubePrompt(transcript);
    ["titles", "summary", "chapters", "tags"].forEach((field) => {
      expect(prompt).toContain(`"${field}"`);
    });
    expect(prompt).toContain("[1:10] 春の種まきについて");
    expect(prompt).toContain("書き起こしにない事実");
  });
});

describe("parseYouTubeReply", () => {
  it("reads the fields and places the chapters on sentence starts", () => {
    const parsed = parseYouTubeReply(`前置き\n${youtubeReply()}\n以上`, transcript);
    expect(parsed.titles).toEqual(["畑の一年", "種まきから収穫まで", "水やりのこつ"]);
    expect(parsed.summary).toBe("畑の一年を話します。");
    expect(parsed.chapters).toEqual([
      { start_s: 0, title: "はじめに" },
      { start_s: 70.4, title: "種まき" },
      { start_s: 140.2, title: "水やり" },
      { start_s: 210.7, title: "収穫" },
    ]);
    expect(parsed.tags).toEqual(["畑", "家庭菜園"]);
  });

  it("drops blank and non-text entries and unreadable chapter times", () => {
    const parsed = parseYouTubeReply(
      youtubeReply({
        titles: [" 題 ", "", 3],
        tags: ["", "畑", null],
        chapters: [{ start: "0:00", title: "a" }, { start: "x", title: "b" }, { start: "1:10" }],
      }),
      transcript,
    );
    expect(parsed.titles).toEqual(["題"]);
    expect(parsed.tags).toEqual(["畑"]);
    expect(parsed.chapters).toEqual([{ start_s: 0, title: "a" }]);
  });

  it.each([
    ["no JSON", "タイトルは畑の一年です"],
    ["no titles", youtubeReply({ titles: [] })],
    ["no summary", youtubeReply({ summary: " " })],
  ])("refuses a reply with %s", (_name, reply) => {
    expect(() => parseYouTubeReply(reply, transcript)).toThrow(/no JSON with titles|no title or no summary/);
  });
});

describe("the description", () => {
  it("lists the chapters when there are at least three", () => {
    const description = buildDescription(post());
    expect(description).toBe(["要約", "", "チャプター", "0:00 a", "1:10 b", "2:20 c", "", "リンク", "（ここにリンクを入れてください）"].join("\n"));
  });

  it("leaves the chapter list out when YouTube would ignore it", () => {
    const short = post({
      chapters: [
        { start_s: 0, title: "a" },
        { start_s: 70, title: "b" },
      ],
    });
    expect(shownChapters(short)).toEqual([]);
    expect(buildDescription(short)).not.toContain("チャプター");
  });

  it("writes hour-long chapter times as h:mm:ss", () => {
    const long = post({
      chapters: [
        { start_s: 0, title: "a" },
        { start_s: 1800, title: "b" },
        { start_s: 3725, title: "c" },
      ],
    });
    expect(buildDescription(long)).toContain("1:02:05 c");
  });
});

describe("checkYouTubePost", () => {
  it("passes a post within every limit", () => {
    expect(checkYouTubePost(post())).toEqual([]);
  });

  it("allows a title of exactly the limit and refuses one over it", () => {
    expect(checkYouTubePost(post({ titles: ["一", "二", "あ".repeat(100)] }))).toEqual([]);
    expect(checkYouTubePost(post({ titles: ["一", "二", "あ".repeat(101)] }))).toEqual(["title 3 is 101 characters; the limit is 100"]);
  });

  it("asks for the full number of title candidates", () => {
    expect(checkYouTubePost(post({ titles: ["一"] }))).toEqual(["only 1 title candidates; 3 are wanted"]);
  });

  it("refuses < and > in titles and in the description", () => {
    expect(checkYouTubePost(post({ titles: ["一", "<二>", "三"], summary: "a > b" }))).toEqual([
      "title 2 contains < or >, which YouTube refuses",
      "the description contains < or >, which YouTube refuses",
    ]);
  });

  it("measures the whole description, chapters included", () => {
    const fixedPart = charCount(buildDescription(post({ summary: "" })));
    expect(checkYouTubePost(post({ summary: "あ".repeat(YOUTUBE_DESCRIPTION_MAX_CHARS - fixedPart) }))).toEqual([]);
    expect(checkYouTubePost(post({ summary: "あ".repeat(YOUTUBE_DESCRIPTION_MAX_CHARS - fixedPart + 1) }))).toEqual([
      "the description is 5001 characters; the limit is 5000",
    ]);
  });

  it("refuses a tag list over YouTube's limit", () => {
    expect(checkYouTubePost(post({ tags: ["あ".repeat(500)] }))).toEqual([]);
    expect(checkYouTubePost(post({ tags: ["あ".repeat(250), "い".repeat(250)] }))).toEqual(["the tags take 501 characters; the limit is 500"]);
  });
});

describe("renderYouTubeText", () => {
  it("writes numbered titles, the description and the tags", () => {
    const text = renderYouTubeText(post({ tags: ["畑", "種"] }));
    expect(text.startsWith("# タイトル案\n\n1. 一\n2. 二\n3. 三\n\n# 概要欄\n\n要約\n")).toBe(true);
    expect(text.endsWith("# タグ\n\n畑, 種\n")).toBe(true);
  });

  it("leaves out the tag section when there are no tags", () => {
    expect(renderYouTubeText(post({ tags: [] }))).not.toContain("# タグ");
  });
});

const shortsListJson = JSON.stringify({
  shorts: [
    { file: "talk.short-01.mp4", start_s: 69, end_s: 100, title: "種まき", hook: "春が来たら", keywords: [], reason: "" },
    { file: "talk.short-02.mp4", start_s: 139, end_s: 160, title: "水やり", hook: "", keywords: [], reason: "" },
  ],
});

describe("parseShortsList", () => {
  it("reads each short in list order", () => {
    expect(parseShortsList(shortsListJson, "x.shorts.json")).toEqual([
      { file: "talk.short-01.mp4", start_s: 69, end_s: 100, title: "種まき", hook: "春が来たら" },
      { file: "talk.short-02.mp4", start_s: 139, end_s: 160, title: "水やり", hook: "" },
    ]);
  });

  it.each([
    ["no shorts list", "{}", /has no "shorts" list/],
    ["an entry without a title", '{"shorts":[{"file":"a.mp4","start_s":0,"end_s":1}]}', /short 1 has no file, title or times/],
    ["an entry ending before it starts", '{"shorts":[{"file":"a.mp4","start_s":5,"end_s":1,"title":"t"}]}', /short 1/],
    ["an empty file name", '{"shorts":[{"file":" ","start_s":0,"end_s":1,"title":"t"}]}', /short 1/],
    ["an empty title", '{"shorts":[{"file":"a.mp4","start_s":0,"end_s":1,"title":""}]}', /short 1/],
    ["a negative start", '{"shorts":[{"file":"a.mp4","start_s":-1,"end_s":1,"title":"t"}]}', /short 1/],
  ])("refuses %s", (_name, json, message) => {
    expect(() => parseShortsList(json, "x.shorts.json")).toThrow(message);
  });
});

describe("buildShortPostsPrompt", () => {
  it("gives each short its title, hook and only the lines inside the clip", () => {
    const prompt = buildShortPostsPrompt(parseShortsList(shortsListJson, "x"), transcript);
    const [first = "", second = ""] = prompt.split("## ショート 2");
    expect(first).toContain("## ショート 1\n切り出したときのタイトル: 種まき\nつかみ: 春が来たら\n書き起こし:\n[1:10] 春の種まきについて");
    expect(first).not.toContain("水やりのこつ");
    expect(second).toContain("[2:20] 水やりのこつ");
    expect(second).not.toContain("つかみ:");
  });
});

const shortPost = (overrides: Partial<ShortPost> = {}): ShortPost => ({ title: "種まき", description: "春の種まきの話", hashtags: ["#畑"], ...overrides });

describe("parseShortPostsReply", () => {
  it("keys the posts by number and adds a missing #", () => {
    const posts = parseShortPostsReply(
      `答え: {"shorts": [{"number": 2, "title": " 水やり ", "description": "こつ", "hashtags": ["畑", "#水"]}, {"number": "x"}]}`,
    );
    expect([...posts.entries()]).toEqual([[2, { title: "水やり", description: "こつ", hashtags: ["#畑", "#水"] }]]);
  });

  it("refuses a reply with no shorts JSON", () => {
    expect(() => parseShortPostsReply("なし")).toThrow(/no JSON with shorts/);
  });
});

describe("checkShortPosts", () => {
  it("passes posts within every limit", () => {
    expect(checkShortPosts(new Map([[1, shortPost()]]), 1)).toEqual([]);
  });

  it("reports a missing short", () => {
    expect(checkShortPosts(new Map([[1, shortPost()]]), 2)).toEqual(["short 2 is missing"]);
  });

  it.each([
    ["a long title", { title: "あ".repeat(41) }, "short 1 title is 41 characters; the limit is 40"],
    ["a long description", { description: "あ".repeat(301) }, "short 1 description is 301 characters; the limit is 300"],
    ["no title", { title: "" }, "short 1 has no title or no description"],
    ["< in the title", { title: "<種>" }, "short 1 title contains < or >, which YouTube refuses"],
    ["no hashtags", { hashtags: [] }, "short 1 has 0 hashtags; 1 to 3 are wanted"],
    ["four hashtags", { hashtags: ["#a", "#b", "#c", "#d"] }, "short 1 has 4 hashtags; 1 to 3 are wanted"],
    ["a hashtag with a space", { hashtags: ["#家庭 菜園"] }, 'short 1 hashtag "#家庭 菜園" is not one word after #'],
    ["two hashtags run together", { hashtags: ["#畑#水"] }, 'short 1 hashtag "#畑#水" is not one word after #'],
  ])("reports %s", (_name, overrides, problem) => {
    expect(checkShortPosts(new Map([[1, shortPost(overrides)]]), 1)).toEqual([problem]);
  });

  it("allows a title and description of exactly the limit and three hashtags", () => {
    expect(checkShortPosts(new Map([[1, shortPost({ title: "あ".repeat(40), description: "い".repeat(300), hashtags: ["#a", "#b", "#c"] })]]), 1)).toEqual([]);
  });
});

describe("renderShortPosts", () => {
  it("writes one block per short in file order", () => {
    const shorts = parseShortsList(shortsListJson, "x");
    const text = renderShortPosts(
      shorts,
      new Map([
        [2, shortPost({ title: "水やり", description: "こつ", hashtags: ["#水", "#畑"] })],
        [1, shortPost()],
      ]),
    );
    expect(text).toBe(
      [
        "# 1. talk.short-01.mp4",
        "",
        "## タイトル",
        "",
        "種まき",
        "",
        "## 説明",
        "",
        "春の種まきの話",
        "",
        "#畑",
        "",
        "# 2. talk.short-02.mp4",
        "",
        "## タイトル",
        "",
        "水やり",
        "",
        "## 説明",
        "",
        "こつ",
        "",
        "#水 #畑",
        "",
      ].join("\n"),
    );
  });
});

describe("buildRetryPrompt", () => {
  it("repeats the prompt with the previous answer and its problems", () => {
    expect(buildRetryPrompt("頼み", "前", ["a", "b"])).toBe(
      ["頼み", "", "前の答え:", "前", "", "前の答えには次の問題がありました。直したうえで、同じ形の JSON だけで答え直してください。", "- a", "- b"].join("\n"),
    );
  });
});

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-publish-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

interface Call {
  command: string;
  input: string | undefined;
}

const fakeClaude = (replies: string[]): { run: CommandRunner; calls: Call[] } => {
  const calls: Call[] = [];
  const run: CommandRunner = (command, _args, input) => {
    calls.push({ command, input });
    const reply = replies.shift();
    return reply === undefined ? Promise.reject(new Error(`unexpected ${command} call`)) : Promise.resolve(reply);
  };
  return { run, calls };
};

const prepare = (name: string, shortsList?: string) => {
  const dir = path.join(testDir, name);
  mkdirSync(dir, { recursive: true });
  const paths = {
    transcriptPath: path.join(dir, "talk.transcript.json"),
    shortsListPath: path.join(dir, "talk.shorts.json"),
    youtubePath: path.join(dir, "out", "talk.youtube.md"),
    shortsTextPath: path.join(dir, "out", "talk.shorts.md"),
  };
  writeFileSync(paths.transcriptPath, JSON.stringify(transcript));
  if (shortsList !== undefined) {
    writeFileSync(paths.shortsListPath, shortsList);
  }
  return paths;
};

const SHORTS_REPLY = JSON.stringify({
  shorts: [
    { number: 1, title: "種まき", description: "春の種まきの話", hashtags: ["#畑"] },
    { number: 2, title: "水やり", description: "こつ", hashtags: ["#水"] },
  ],
});

describe("writePublishText", () => {
  it("writes the YouTube text and skips the shorts text when there is no shorts list", async () => {
    const paths = prepare("no-shorts");
    const fake = fakeClaude([youtubeReply()]);
    const result = await writePublishText(paths, builtinToolkit(fake.run));
    expect(result.shortCount).toBeUndefined();
    expect(fake.calls).toHaveLength(1);
    expect(readFileSync(paths.youtubePath, "utf8")).toContain("0:00 はじめに\n1:10 種まき\n2:20 水やり\n3:30 収穫");
    expect(existsSync(paths.shortsTextPath)).toBe(false);
  });

  it("writes one block per listed short", async () => {
    const paths = prepare("with-shorts", shortsListJson);
    const fake = fakeClaude([youtubeReply(), SHORTS_REPLY]);
    const result = await writePublishText(paths, builtinToolkit(fake.run));
    expect(result.shortCount).toBe(2);
    expect(fake.calls[1]?.input).toContain("## ショート 2");
    expect(readFileSync(paths.shortsTextPath, "utf8")).toContain("# 2. talk.short-02.mp4");
  });

  it("skips the shorts text when the shorts list is empty, removing one from an earlier run", async () => {
    const paths = prepare("empty-shorts", '{"shorts":[]}');
    mkdirSync(path.dirname(paths.shortsTextPath), { recursive: true });
    writeFileSync(paths.shortsTextPath, "earlier");
    const fake = fakeClaude([youtubeReply()]);
    const result = await writePublishText(paths, builtinToolkit(fake.run));
    expect(result.shortCount).toBeUndefined();
    expect(fake.calls).toHaveLength(1);
    expect(existsSync(paths.shortsTextPath)).toBe(false);
  });

  it("asks once more with the problems when an answer is over a limit", async () => {
    const paths = prepare("retry");
    const fake = fakeClaude([youtubeReply({ titles: ["一", "二", "あ".repeat(101)] }), youtubeReply()]);
    await writePublishText(paths, builtinToolkit(fake.run));
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]?.input).toContain("- title 3 is 101 characters; the limit is 100");
    expect(readFileSync(paths.youtubePath, "utf8")).toContain("1. 畑の一年");
  });

  it("fails, naming the problem, when the retry is still over a limit", async () => {
    const paths = prepare("retry-fails");
    const overLong = youtubeReply({ titles: ["一", "二", "あ".repeat(101)] });
    const fake = fakeClaude([overLong, overLong]);
    await expect(writePublishText(paths, builtinToolkit(fake.run))).rejects.toThrow(/after one retry: title 3 is 101 characters/);
    expect(existsSync(paths.youtubePath)).toBe(false);
  });

  it("writes neither file when the shorts text fails after the YouTube text passed", async () => {
    const paths = prepare("shorts-fail", shortsListJson);
    const fake = fakeClaude([youtubeReply(), "なし", "なし"]);
    await expect(writePublishText(paths, builtinToolkit(fake.run))).rejects.toThrow(/no JSON with shorts/);
    expect(existsSync(paths.youtubePath)).toBe(false);
    expect(existsSync(paths.shortsTextPath)).toBe(false);
  });

  it("refuses a malformed shorts list before asking the model", async () => {
    const paths = prepare("bad-list", "{");
    const fake = fakeClaude([]);
    await expect(writePublishText(paths, builtinToolkit(fake.run))).rejects.toThrow(/cannot read .*talk\.shorts\.json/);
    expect(fake.calls).toEqual([]);
  });

  it("refuses a transcript with no speech", async () => {
    const paths = prepare("silent");
    writeFileSync(paths.transcriptPath, '{"language":"ja","segments":[]}');
    await expect(writePublishText(paths, builtinToolkit(fakeClaude([]).run))).rejects.toThrow(/no speech/);
  });
});
