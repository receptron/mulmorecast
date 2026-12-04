import type { Telop } from "../captions/subtitle_files.js";

interface ReviewSegment {
  start_s: number;
  end_s: number;
  text: string;
}

// Everything on the edited video's clock; the server moves what is saved back to the recording's clock.
export interface ReviewData {
  title: string;
  segments: readonly ReviewSegment[];
  telops: readonly Telop[];
  editsPath: string;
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
.segment { display: grid; grid-template-columns: 64px 1fr 32px; gap: 6px; padding: 6px 10px; border-bottom: 1px solid #222; cursor: pointer; }
.segment:hover { background: #1c1c1c; }
.segment.current { background: #2b2410; }
.segment.cut .text { text-decoration: line-through; color: #777; }
.segment .time { color: #8fd8ff; font-variant-numeric: tabular-nums; }
.segment button { padding: 0 6px; }
.status { color: #b9f5a0; min-height: 1.4em; }
.status.error { color: #ff8080; }
`;

const SCRIPT = `
const data = JSON.parse(document.getElementById("review-data").textContent);
const video = document.getElementById("video");
const pending = { cuts: [], telops: [] };
let cutStart = undefined;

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

const isCut = (segment) => pending.cuts.some((cut) => segment.start_s < cut.end_s && segment.end_s > cut.start_s);

const renderSegments = () => {
  const list = document.getElementById("segments");
  list.replaceChildren(...data.segments.map((segment, index) => {
    const row = element("li", { className: "segment" + (isCut(segment) ? " cut" : ""), onclick: () => { video.currentTime = segment.start_s; } }, [
      element("span", { className: "time", textContent: format(segment.start_s) }),
      element("span", { className: "text", textContent: segment.text }),
      element("button", { title: "この行をカット", textContent: "✂", onclick: (event) => {
        event.stopPropagation();
        pending.cuts.push({ start_s: segment.start_s, end_s: segment.end_s });
        render();
      } }),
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
  document.getElementById("pending").replaceChildren(...items.map((item) => element("li", {}, [
    element("span", { className: "kind", textContent: item.kind }),
    element("span", { textContent: item.text, onclick: () => { video.currentTime = item.at; } }),
    element("button", { textContent: "取り消し", onclick: () => { item.remove(); render(); } }),
  ])));
  document.getElementById("save").disabled = items.length === 0;
  document.getElementById("cut-start-label").textContent = cutStart === undefined ? "" : "開始 " + format(cutStart);
};

const render = () => {
  renderSegments();
  renderPending();
};

document.getElementById("existing").replaceChildren(...data.telops.map((telop) => element("li", { onclick: () => { video.currentTime = telop.start_s; } }, [
  element("span", { textContent: format(telop.start_s) + " " + telop.text }),
])));

document.getElementById("cut-start").onclick = () => {
  cutStart = video.currentTime;
  render();
};
document.getElementById("cut-end").onclick = () => {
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
  if (input.value.trim() === "") {
    status("テロップの文字を入れてください", true);
    return;
  }
  pending.telops.push({ at_s: video.currentTime, text: input.value.trim() });
  input.value = "";
  render();
};
document.getElementById("save").onclick = async () => {
  const button = document.getElementById("save");
  if (button.disabled) {
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch("/edits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending) });
    const result = await response.json();
    if (!response.ok) {
      status(result.error || "保存できませんでした", true);
      return;
    }
    pending.cuts.length = 0;
    pending.telops.length = 0;
    render();
    status(result.message, false);
  } catch (error) {
    status("保存できませんでした: " + error, true);
  } finally {
    renderPending();
  }
};

video.addEventListener("timeupdate", () => {
  document.getElementById("now").textContent = format(video.currentTime);
  const index = data.segments.findIndex((segment) => video.currentTime >= segment.start_s && video.currentTime < segment.end_s);
  document.querySelectorAll(".segment.current").forEach((row) => row.classList.remove("current"));
  const row = document.querySelector('.segment[data-index="' + index + '"]');
  if (row) {
    row.classList.add("current");
  }
});

render();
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
  <h1>保存前の変更</h1>
  <ul class="pending" id="pending"></ul>
  <div class="controls">
    <button class="primary" id="save" disabled>edits.json に保存</button>
  </div>
  <div class="status" id="status"></div>
  <h1>いまのテロップ（手動）</h1>
  <ul class="existing" id="existing"></ul>
</main>
<aside><ul id="segments"></ul></aside>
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
