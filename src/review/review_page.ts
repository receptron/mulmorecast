import type { Cue } from "../captions/cues.js";
import type { Telop } from "../captions/subtitle_files.js";
import type { TopicLabel } from "../captions/topic_labels.js";
import type { Chapter } from "../podcast/chapters.js";
import type { Correction } from "../transcript/corrections.js";
import type { TimeRange } from "../video/plan_cuts.js";
import type { RecordingLine } from "./recording_lines.js";

// The lines show the recording's transcript with the corrections applied. The lines and hand cuts are on the recording's clock, with each line's place in the edited video; telops and
// what the page saves are on the edited video's clock, moved back to the recording's by the server.
export interface ReviewData {
  title: string;
  lines: readonly RecordingLine[];
  // The edits file's cuts, in its order.
  handCuts: readonly TimeRange[];
  // The edits file's corrections, in its order.
  corrections: readonly Correction[];
  telops: readonly Telop[];
  // The worded captions, telops and topic labels on the edited video's clock, their file and what they were made from; absent before captions ran.
  captions?: { cues: readonly Cue[]; telops: readonly Telop[]; topics: readonly TopicLabel[]; madeFrom: string; path: string } | undefined;
  // The thumbnail's catch line, its file, what it was chosen from and how long it may be; absent before thumbnail ran.
  thumbnail?: { catchLine: string; madeFrom: string; path: string; maxChars: number } | undefined;
  // The podcast's title and chapters (on the edited video's clock), its file and what it was made from; absent before podcast ran.
  podcast?: { title: string; chapters: readonly Chapter[]; madeFrom: string; path: string } | undefined;
  editsPath: string;
  // Why there is nothing to review, such as a render that failed before writing the edit map.
  problem?: string | undefined;
  // Which render the page shows; a save carries it back, so a page from before the last render is refused.
  renderCount: number;
}

// JSON inside a <script> element ends at "</script>", so "<" is written as its escape.
const embedJson = (data: unknown): string => JSON.stringify(data).replaceAll("<", "\\u003c");

const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; font-family: "Hiragino Sans", sans-serif; background: #111; color: #eee; display: grid; grid-template-columns: minmax(0, 3fr) minmax(320px, 2fr); height: 100vh; }
main { padding: 16px; overflow: auto; }
aside { border-left: 1px solid #333; overflow: auto; }
h1 { font-size: 16px; margin: 0 0 8px; color: #aaa; }
video { width: 100%; background: #000; border-radius: 6px; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; align-items: center; }
button { background: #2a2a2a; color: #eee; border: 1px solid #555; border-radius: 6px; padding: 6px 12px; cursor: pointer; font: inherit; }
button:hover { background: #3a3a3a; }
button.primary { background: #e8175d; border-color: #e8175d; color: #fff; }
input[type=text] { flex: 1; min-width: 200px; padding: 6px 10px; border-radius: 6px; border: 1px solid #555; background: #1c1c1c; color: #eee; font: inherit; }
.now { font-variant-numeric: tabular-nums; color: #ffe600; min-width: 80px; }
ul { list-style: none; margin: 0; padding: 0; }
.pending li, .existing li { display: flex; gap: 8px; align-items: center; padding: 4px 0; }
.pending .kind { color: #e8175d; font-weight: bold; }
.existing { color: #999; }
.segment { display: grid; grid-template-columns: 64px 1fr auto; gap: 6px; padding: 6px 10px; border-bottom: 1px solid #222; cursor: pointer; }
.segment:hover { background: #1c1c1c; }
.segment.gone { cursor: default; }
.segment.current { background: #2b2410; }
.segment.cut .text { text-decoration: line-through; color: #777; }
.run.cut-auto { text-decoration: line-through; color: #666; }
.run.cut-hand { text-decoration: line-through; color: #d77; }
.segment.undone .run.cut-hand { text-decoration: none; color: #8fd8ff; }
#render-log { white-space: pre-wrap; color: #aaa; font-size: 12px; max-height: 200px; overflow: auto; background: #161616; padding: 8px; border-radius: 6px; margin: 0; }
#render-log:empty { display: none; }
.legend { padding: 8px 10px; border-bottom: 1px solid #333; color: #999; font-size: 13px; }
.legend .run { margin-right: 12px; }
.segment .time { color: #8fd8ff; font-variant-numeric: tabular-nums; }
.segment button { padding: 0 6px; }
.corrections li { display: flex; gap: 8px; align-items: center; padding: 4px 0; }
.corrections li.removing .fix { text-decoration: line-through; color: #777; }
.fix-count { color: #999; min-width: 64px; }
.wording li { display: grid; grid-template-columns: 64px 1fr; gap: 6px; align-items: center; padding: 2px 0; }
.wording .time { color: #8fd8ff; font-variant-numeric: tabular-nums; cursor: pointer; }
.wording input.changed { border-color: #ffe600; }
.wording input.removing { border-color: #e8175d; text-decoration: line-through; }
#catch-line, #podcast-title { flex: 1; }
#catch-line.changed, #podcast-title.changed { border-color: #ffe600; }
#podcast-title.removing { border-color: #e8175d; }
#catch-count { color: #999; font-size: 13px; }
#catch-count.over { color: #ff8080; }
.status { color: #b9f5a0; min-height: 1.4em; }
.status.error { color: #ff8080; }
`;

const SCRIPT = `
const data = JSON.parse(document.getElementById("review-data").textContent);
const video = document.getElementById("video");
const pending = { cuts: [], telops: [], corrections: [], removeCuts: [], removeCorrections: [] };
let cutStart = undefined;
let renderBusy = false;

const pad = (value) => String(value).padStart(2, "0");
const format = (time) => {
  const whole = Math.max(0, time);
  return Math.floor(whole / 60) + ":" + pad(Math.floor(whole % 60)) + "." + pad(Math.floor((whole % 1) * 100));
};
const element = (tag, props, children) => {
  const node = Object.assign(document.createElement(tag), props);
  (children || []).forEach((child) => node.append(child));
  return node;
};
const status = (text, isError) => {
  const node = document.getElementById("status");
  node.textContent = text;
  node.className = isError ? "status error" : "status";
};

// A render reloads the page when it ends, so a change made while it runs would be lost unsaved.
const canEdit = () => {
  if (renderBusy) {
    status("書き出し中は変更できません。終わってから指定してください", true);
  }
  return !renderBusy;
};

const isPendingCut = (line) => line.edited !== undefined && pending.cuts.some((cut) => line.edited.start_s < cut.end_s && line.edited.end_s > cut.start_s);
const isRemovingCorrection = (index) => pending.removeCorrections.some((removal) => removal.index === index);
const lineText = (line) => line.runs.map((run) => run.text).join("");
const countPlaces = (from) => (from === "" ? 0 : data.lines.reduce((count, line) => count + lineText(line).split(from).length - 1, 0));
const fixText = (correction) => "「" + correction.from + "」→「" + correction.to + "」";
const isRemoving = (index) => pending.removeCuts.some((removal) => removal.index === index);
const runClass = (run) => (run.cut === undefined ? "run" : "run cut-" + run.cut);

const cutButton = (line) => element("button", { title: "この行をカット", textContent: "✂", onclick: (event) => {
  event.stopPropagation();
  if (!canEdit()) {
    return;
  }
  pending.cuts.push({ start_s: line.edited.start_s, end_s: line.edited.end_s });
  render();
} });

const undoButton = (line) => element("button", { title: "この行にかかる手でのカットを戻す", textContent: "戻す", onclick: (event) => {
  event.stopPropagation();
  if (!canEdit()) {
    return;
  }
  line.handCuts.filter((index) => !isRemoving(index)).forEach((index) => {
    pending.removeCuts.push({ index, start_s: data.handCuts[index].start_s, end_s: data.handCuts[index].end_s });
  });
  render();
} });

const lineButtons = (line) => [
  ...(line.edited === undefined ? [] : [cutButton(line)]),
  ...(line.handCuts.some((index) => !isRemoving(index)) ? [undoButton(line)] : []),
];

const lineClass = (line) => "segment" + (isPendingCut(line) ? " cut" : "") + (line.edited === undefined ? " gone" : "") + (line.handCuts.some(isRemoving) ? " undone" : "");

const renderSegments = () => {
  const list = document.getElementById("segments");
  list.replaceChildren(...data.lines.map((line, index) => {
    const row = element("li", { className: lineClass(line), title: "録画 " + format(line.start_s), onclick: () => {
      if (line.edited !== undefined) {
        video.currentTime = line.edited.start_s;
      }
    } }, [
      element("span", { className: "time", textContent: line.edited === undefined ? "" : format(line.edited.start_s) }),
      element("span", { className: "text" }, line.runs.map((run) => element("span", { className: runClass(run), textContent: run.text }))),
      element("span", {}, lineButtons(line)),
    ]);
    row.dataset.index = String(index);
    return row;
  }));
};

const renderPending = () => {
  const items = [
    ...pending.cuts.map((cut, index) => ({ kind: "カット", text: format(cut.start_s) + " – " + format(cut.end_s), at: cut.start_s, remove: () => pending.cuts.splice(index, 1) })),
    ...pending.telops.map((telop, index) => ({ kind: "テロップ", text: format(telop.at_s) + " " + telop.text, at: telop.at_s, remove: () => pending.telops.splice(index, 1) })),
  ].sort((left, right) => left.at - right.at);
  const unplaced = [
    ...pending.removeCuts.map((removal, index) => ({ kind: "カットを戻す", text: "録画 " + format(removal.start_s) + " – " + format(removal.end_s), remove: () => pending.removeCuts.splice(index, 1) })),
    ...pending.corrections.map((correction, index) => ({ kind: "置き換え", text: fixText(correction) + "（" + countPlaces(correction.from) + " か所）", remove: () => pending.corrections.splice(index, 1) })),
    ...pending.removeCorrections.map((removal, index) => ({ kind: "置き換えを消す", text: fixText(removal), remove: () => pending.removeCorrections.splice(index, 1) })),
  ];
  document.getElementById("pending").replaceChildren(...[...items, ...unplaced].map((item) => element("li", {}, [
    element("span", { className: "kind", textContent: item.kind }),
    element("span", { textContent: item.text, onclick: () => { if (item.at !== undefined) { video.currentTime = item.at; } } }),
    element("button", { textContent: "取り消し", onclick: () => { if (canEdit()) { item.remove(); render(); } } }),
  ])));
  document.getElementById("save").disabled = items.length + unplaced.length === 0;
  document.getElementById("cut-start-label").textContent = cutStart === undefined ? "" : "開始 " + format(cutStart);
};

const removeCorrectionButton = (correction, index) => element("button", { textContent: "消す", onclick: () => {
  if (!canEdit()) {
    return;
  }
  pending.removeCorrections.push({ index, from: correction.from, to: correction.to });
  render();
} });

const renderCorrections = () => {
  document.getElementById("corrections").replaceChildren(...data.corrections.map((correction, index) => element("li", { className: isRemovingCorrection(index) ? "removing" : "" }, [
    element("span", { className: "fix", textContent: fixText(correction) }),
    ...(isRemovingCorrection(index) ? [] : [removeCorrectionButton(correction, index)]),
  ])));
};

const showPlaces = () => {
  const from = document.getElementById("fix-from").value;
  document.getElementById("fix-count").textContent = from.trim() === "" ? "" : countPlaces(from) + " か所";
};

// Each caption line, telop and topic label as an input; a changed one is marked, a blank one is removed on save.
const wordingRow = (item, list, index, onChange = showWordingSave) => {
  const text = item.text ?? item.title;
  const input = element("input", { type: "text", value: text, oninput: () => {
    input.className = input.value.trim() === "" ? "removing" : input.value === text ? "" : "changed";
    onChange();
  } });
  input.dataset.list = list;
  input.dataset.index = String(index);
  return element("li", {}, [element("span", { className: "time", textContent: format(item.start_s), onclick: () => { video.currentTime = item.start_s; } }), input]);
};
const WORDING_LISTS = ["cues", "telops", "topics"];
const wordingInputs = (list) => [...document.querySelectorAll('.wording input[data-list="' + list + '"]')];
const wordingChanged = () => data.captions !== undefined && WORDING_LISTS.flatMap(wordingInputs).some((input) => input.className !== "");
const showWordingSave = () => {
  document.getElementById("save-wording").disabled = !wordingChanged();
};
const renderWording = () => {
  document.getElementById("topic-heading").style.display = (data.captions?.topics.length ?? 0) === 0 ? "none" : "";
  if (data.captions === undefined) {
    document.getElementById("wording-note").textContent = "captions を一度実行すると、ここで字幕、テロップ、話題ラベルの文言を直せます";
    document.getElementById("wording-actions").style.display = "none";
    return;
  }
  document.getElementById("wording-note").textContent = data.captions.path + " を直します。空にした行は消えます。保存した文言は、次の captions で文章モデルに聞き直さずに使われます（カットや置き換えを変えると作り直しになります）";
  document.getElementById("caption-wording").replaceChildren(...data.captions.cues.map((cue, index) => wordingRow(cue, "cues", index)));
  document.getElementById("telop-wording").replaceChildren(...data.captions.telops.map((telop, index) => wordingRow(telop, "telops", index)));
  document.getElementById("topic-wording").replaceChildren(...data.captions.topics.map((topic, index) => wordingRow(topic, "topics", index)));
  showWordingSave();
};

const render = () => {
  renderSegments();
  renderPending();
  renderCorrections();
};

document.getElementById("existing").replaceChildren(...data.telops.map((telop) => element("li", { onclick: () => { video.currentTime = telop.start_s; } }, [
  element("span", { textContent: format(telop.start_s) + " " + telop.text }),
])));

document.getElementById("cut-start").onclick = () => {
  if (!canEdit()) {
    return;
  }
  cutStart = video.currentTime;
  render();
};
document.getElementById("cut-end").onclick = () => {
  if (!canEdit()) {
    return;
  }
  if (cutStart === undefined || video.currentTime <= cutStart) {
    status("先に「カット開始」を押して、それより後で「カット終了」を押してください", true);
    return;
  }
  pending.cuts.push({ start_s: cutStart, end_s: video.currentTime });
  cutStart = undefined;
  render();
};
document.getElementById("add-telop").onclick = () => {
  const input = document.getElementById("telop-text");
  if (!canEdit()) {
    return;
  }
  if (input.value.trim() === "") {
    status("テロップの文字を入れてください", true);
    return;
  }
  pending.telops.push({ at_s: video.currentTime, text: input.value.trim() });
  input.value = "";
  render();
};
document.getElementById("fix-from").addEventListener("input", showPlaces);
document.getElementById("segments").addEventListener("mouseup", () => {
  const selected = window.getSelection().toString().trim();
  if (selected !== "") {
    document.getElementById("fix-from").value = selected;
    showPlaces();
  }
});
document.getElementById("add-fix").onclick = () => {
  if (!canEdit()) {
    return;
  }
  const from = document.getElementById("fix-from");
  const to = document.getElementById("fix-to");
  if (from.value.trim() === "") {
    status("直したい文字（誤）を入れるか、右の書き起こしで選んでください", true);
    return;
  }
  pending.corrections.push({ from: from.value, to: to.value });
  status("", false);
  from.value = "";
  to.value = "";
  showPlaces();
  render();
};
document.getElementById("save").onclick = async () => {
  const button = document.getElementById("save");
  if (button.disabled || !canEdit()) {
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch("/edits", { method: "POST", headers: { "Content-Type": "application/json", "X-Review-Render": String(data.renderCount) }, body: JSON.stringify(pending) });
    const result = await response.json();
    if (!response.ok) {
      status(result.error || "保存できませんでした", true);
      return;
    }
    sessionStorage.setItem("review-status", result.message);
    location.reload();
  } catch (error) {
    status("保存できませんでした: " + error, true);
  } finally {
    renderPending();
  }
};

// Every fix is saved the same way: the server checks it against its file, and the reload shows what was written.
const postFix = async (url, body) => {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Review-Render": String(data.renderCount) }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) {
      status(result.error || "保存できませんでした", true);
      return;
    }
    sessionStorage.setItem("review-status", result.message);
    location.reload();
  } catch (error) {
    status("保存できませんでした: " + error, true);
  }
};

document.getElementById("save-wording").onclick = async () => {
  const button = document.getElementById("save-wording");
  if (button.disabled || !canEdit()) {
    return;
  }
  button.disabled = true;
  const texts = (list) => wordingInputs(list).map((input) => input.value);
  await postFix("/captions", { madeFrom: data.captions.madeFrom, cues: texts("cues"), telops: texts("telops"), topics: texts("topics") });
  showWordingSave();
};

// The thumbnail's catch line in one box; it has to fit on the picture, so the length is shown against the limit.
const catchInput = document.getElementById("catch-line");
const catchChanged = () => data.thumbnail !== undefined && catchInput.value !== data.thumbnail.catchLine;
const catchLength = () => Array.from(catchInput.value.replace(/\\s+/g, " ").trim()).length;
const showCatchSave = () => {
  if (data.thumbnail === undefined) {
    return;
  }
  const length = catchLength();
  const fits = length > 0 && length <= data.thumbnail.maxChars;
  const count = document.getElementById("catch-count");
  count.textContent = length + " / " + data.thumbnail.maxChars + " 文字";
  count.className = fits ? "" : "over";
  catchInput.className = catchChanged() ? "changed" : "";
  document.getElementById("save-catch").disabled = !catchChanged() || !fits;
};
const renderCatch = () => {
  if (data.thumbnail === undefined) {
    document.getElementById("catch-note").textContent = "thumbnail を一度実行すると、ここでサムネイルの見出しを直せます";
    document.getElementById("catch-actions").style.display = "none";
    return;
  }
  document.getElementById("catch-note").textContent = data.thumbnail.path + " を直します。保存した見出しは、次の thumbnail で文章モデルに聞き直さずに使われます（文字起こしや置き換え、--topic を変えると選び直しになります）";
  catchInput.value = data.thumbnail.catchLine;
  catchInput.oninput = showCatchSave;
  showCatchSave();
};

document.getElementById("save-catch").onclick = async () => {
  const button = document.getElementById("save-catch");
  if (button.disabled || !canEdit()) {
    return;
  }
  button.disabled = true;
  await postFix("/thumbnail", { madeFrom: data.thumbnail.madeFrom, catchLine: catchInput.value });
  showCatchSave();
};

// The podcast's title and chapter titles: only the words change, so none may be left blank.
const podcastTitle = document.getElementById("podcast-title");
const chapterInputs = () => wordingInputs("chapters");
const podcastChanged = () =>
  data.podcast !== undefined && (podcastTitle.value !== data.podcast.title || chapterInputs().some((input) => input.className !== ""));
const showPodcastSave = () => {
  if (data.podcast === undefined) {
    return;
  }
  const blank = [podcastTitle, ...chapterInputs()].some((input) => input.value.trim() === "");
  podcastTitle.className = podcastTitle.value.trim() === "" ? "removing" : podcastTitle.value === data.podcast.title ? "" : "changed";
  document.getElementById("save-podcast").disabled = !podcastChanged() || blank;
};
const renderPodcast = () => {
  if (data.podcast === undefined) {
    document.getElementById("podcast-note").textContent = "podcast を一度実行すると、ここで番組の題と章の題を直せます";
    document.getElementById("podcast-actions").style.display = "none";
    return;
  }
  document.getElementById("podcast-note").textContent = data.podcast.path + " を直します。空にはできません。保存した題は、次の podcast で文章モデルに聞き直さずに使われます（文字起こしや置き換えを変えると作り直しになります）";
  podcastTitle.value = data.podcast.title;
  podcastTitle.oninput = showPodcastSave;
  document.getElementById("chapter-wording").replaceChildren(...data.podcast.chapters.map((chapter, index) => wordingRow(chapter, "chapters", index, showPodcastSave)));
  showPodcastSave();
};

document.getElementById("save-podcast").onclick = async () => {
  const button = document.getElementById("save-podcast");
  if (button.disabled || !canEdit()) {
    return;
  }
  button.disabled = true;
  await postFix("/podcast", { madeFrom: data.podcast.madeFrom, title: podcastTitle.value, chapters: chapterInputs().map((input) => input.value) });
  showPodcastSave();
};

video.addEventListener("timeupdate", () => {
  document.getElementById("now").textContent = format(video.currentTime);
  const index = data.lines.findIndex((line) => line.edited !== undefined && video.currentTime >= line.edited.start_s && video.currentTime < line.edited.end_s);
  document.querySelectorAll(".segment.current").forEach((row) => row.classList.remove("current"));
  const row = document.querySelector('.segment[data-index="' + index + '"]');
  if (row) {
    row.classList.add("current");
  }
});

// The file keeps its name across renders, so the address changes to make the browser fetch the new one.
video.src = "/video?t=" + Date.now();

const RENDER_POLL_MS = 2000;
let sawRendering = false;

// What is typed while a render runs would be dropped by the reload at its end, so nothing can be typed then.
const EDIT_CONTROLS = "#cut-start, #cut-end, #add-telop, #add-fix, #telop-text, #fix-from, #fix-to, .wording input, #catch-line, #podcast-title";

const setRenderBusy = (busy) => {
  renderBusy = busy;
  document.querySelectorAll(EDIT_CONTROLS).forEach((control) => {
    control.disabled = busy;
  });
  document.getElementById("render").disabled = busy;
  document.getElementById("render-captions").disabled = busy || data.captions === undefined;
};

const showRender = (state) => {
  const labels = { idle: "", running: "書き出し中: " + (state.step || ""), done: "書き出しが終わりました", failed: "書き出せませんでした: " + (state.error || "") };
  const node = document.getElementById("render-status");
  node.textContent = labels[state.state] || "";
  node.className = state.state === "failed" ? "status error" : "status";
  document.getElementById("render-log").textContent = state.log.join("\\n");
  setRenderBusy(state.state === "running");
};

// Only a render this page watched reloads it, so opening the page after one finished does not reload in a loop.
const pollRender = async () => {
  try {
    const state = await (await fetch("/render")).json();
    showRender(state);
    if (state.state === "running") {
      sawRendering = true;
      setTimeout(pollRender, RENDER_POLL_MS);
      return;
    }
    // A failed render may still have replaced the video and its map, so the page reloads after either end.
    if (sawRendering) {
      const message = state.state === "done" ? "書き出しが終わりました。新しい動画と一覧を読み込みました。" : "書き出せませんでした。今の動画と一覧を読み込み直しました。";
      sessionStorage.setItem("review-status", message);
      location.reload();
    }
  } catch (error) {
    status("書き出しの様子を読めませんでした: " + error, true);
    // One missed answer must not leave a watched render without its reload.
    if (sawRendering) {
      setTimeout(pollRender, RENDER_POLL_MS);
    }
  }
};

const RENDER_RUNNING = 409;

// {} renders the video and then its captions; {"only": "captions"} burns the captions again on the same video.
const startRender = async (request, question) => {
  if (renderBusy) {
    return;
  }
  if (Object.values(pending).some((list) => list.length > 0)) {
    status("保存前の変更があります。先に「edits.json に保存」を押してください", true);
    return;
  }
  if (wordingChanged()) {
    status("保存前の文言の直しがあります。先に「文言を保存」を押してください", true);
    return;
  }
  if (catchChanged()) {
    status("保存前の見出しの直しがあります。先に「見出しを保存」を押してください", true);
    return;
  }
  if (podcastChanged()) {
    status("保存前の題の直しがあります。先に「題と章を保存」を押してください", true);
    return;
  }
  if (!confirm(question)) {
    return;
  }
  setRenderBusy(true);
  try {
    const response = await fetch("/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
    const result = await response.json();
    if (!response.ok) {
      status(result.error || "書き出しを始められませんでした", true);
      // A render started elsewhere replaces the files too, so this page watches it and reloads after it.
      sawRendering = response.status === RENDER_RUNNING;
      setRenderBusy(sawRendering);
      if (sawRendering) {
        setTimeout(pollRender, RENDER_POLL_MS);
      }
      return;
    }
    sawRendering = true;
    showRender(result);
    setTimeout(pollRender, RENDER_POLL_MS);
  } catch (error) {
    setRenderBusy(false);
    status("書き出しを始められませんでした: " + error, true);
  }
};

document.getElementById("render").onclick = () => startRender({}, "edits.json のとおりに動画と字幕を書き出します。長い動画では数十分かかります。始めますか？");
document.getElementById("render-captions").onclick = () => startRender({ only: "captions" }, "いまの動画に字幕とテロップを焼き直します。始めますか？");

const saved = sessionStorage.getItem("review-status");
if (saved !== null) {
  sessionStorage.removeItem("review-status");
  status(saved, false);
}
if (data.problem) {
  status(data.problem, true);
}
render();
renderWording();
renderCatch();
renderPodcast();
setRenderBusy(false);
pollRender();
`;

const BODY = `
<main>
  <h1 id="title"></h1>
  <video id="video" src="/video" controls preload="metadata"></video>
  <div class="controls">
    <span class="now" id="now">0:00.00</span>
    <button id="cut-start">カット開始</button>
    <button id="cut-end">カット終了</button>
    <span id="cut-start-label"></span>
  </div>
  <div class="controls">
    <input type="text" id="telop-text" placeholder="テロップの文字（いまの位置に出ます）">
    <button id="add-telop">テロップを追加</button>
  </div>
  <div class="controls">
    <input type="text" id="fix-from" placeholder="誤（右の書き起こしで選ぶと入ります）">
    <span>→</span>
    <input type="text" id="fix-to" placeholder="正（空なら消します）">
    <span class="fix-count" id="fix-count"></span>
    <button id="add-fix">置き換えを追加</button>
  </div>
  <h1>保存前の変更</h1>
  <ul class="pending" id="pending"></ul>
  <div class="controls">
    <button class="primary" id="save" disabled>edits.json に保存</button>
  </div>
  <div class="status" id="status"></div>
  <h1>いまの置き換え（書き起こしは反映済み）</h1>
  <ul class="corrections" id="corrections"></ul>
  <h1>書き出し</h1>
  <div class="controls">
    <button id="render">書き出す（動画→字幕）</button>
    <button id="render-captions">字幕だけ書き出す</button>
    <span class="status" id="render-status"></span>
  </div>
  <pre id="render-log"></pre>
  <h1>いまのテロップ（手動）</h1>
  <ul class="existing" id="existing"></ul>
  <h1>字幕、テロップ、話題ラベルの文言</h1>
  <p class="legend" id="wording-note"></p>
  <div class="controls" id="wording-actions">
    <button class="primary" id="save-wording" disabled>文言を保存</button>
  </div>
  <h1>字幕</h1>
  <ul class="wording" id="caption-wording"></ul>
  <h1>テロップ</h1>
  <ul class="wording" id="telop-wording"></ul>
  <h1 id="topic-heading">話題ラベル</h1>
  <ul class="wording" id="topic-wording"></ul>
  <h1>サムネイルの見出し</h1>
  <p class="legend" id="catch-note"></p>
  <div class="controls" id="catch-actions">
    <input type="text" id="catch-line">
    <span id="catch-count"></span>
    <button class="primary" id="save-catch" disabled>見出しを保存</button>
  </div>
  <h1>ポッドキャストの題と章</h1>
  <p class="legend" id="podcast-note"></p>
  <div class="controls" id="podcast-actions">
    <input type="text" id="podcast-title">
    <button class="primary" id="save-podcast" disabled>題と章を保存</button>
  </div>
  <ul class="wording" id="chapter-wording"></ul>
</main>
<aside>
  <div class="legend"><span class="run cut-hand">手でカット</span><span class="run cut-auto">自動でカット</span>（取り消し線は書き出しで消える部分）</div>
  <ul id="segments"></ul>
</aside>
`;

export const buildReviewPage = (data: ReviewData): string =>
  [
    '<!doctype html><html lang="ja"><head><meta charset="utf-8">',
    "<title>mulmorecast review</title>",
    `<style>${STYLE}</style></head><body>`,
    BODY,
    `<script id="review-data" type="application/json">${embedJson(data)}</script>`,
    `<script>document.getElementById("title").textContent = JSON.parse(document.getElementById("review-data").textContent).title;</script>`,
    `<script>${SCRIPT}</script>`,
    "</body></html>",
  ].join("\n");
