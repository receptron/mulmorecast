// The page's editors for the thumbnail's catch line, the podcast's titles and the shorts' titles and hooks.
export const GENERATED_TEXT_SCRIPT = `// The thumbnail's catch line in one box; it has to fit on the picture, so the length is shown against the limit.
const catchInput = document.getElementById("catch-line");
const catchChanged = () => data.thumbnail !== undefined && catchInput.value !== data.thumbnail.catchLine;
// Counted as the server counts it: runs of spaces and line breaks are one space, and the ends are trimmed.
const oneLineLength = (text) => Array.from(text.replace(/\\s+/g, " ").trim()).length;
const catchLength = () => oneLineLength(catchInput.value);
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

// Each short's title and hook are burned into its clip, so each is held to the length the model is held to; a hook may be empty.
const shortInputs = (field) => wordingInputs("short-" + field);
const shortFits = (input) => {
  const length = oneLineLength(input.value);
  return input.dataset.list === "short-titles" ? length > 0 && length <= data.shorts.maxTitleChars : length <= data.shorts.maxHookChars;
};
const shortsChanged = () => data.shorts !== undefined && [...shortInputs("titles"), ...shortInputs("hooks")].some((input) => input.value !== input.dataset.saved);
const showShortsSave = () => {
  if (data.shorts === undefined) {
    return;
  }
  const inputs = [...shortInputs("titles"), ...shortInputs("hooks")];
  inputs.forEach((input) => {
    input.className = !shortFits(input) ? "removing" : input.value === input.dataset.saved ? "" : "changed";
  });
  document.getElementById("save-shorts").disabled = !shortsChanged() || !inputs.every(shortFits);
};
const shortInput = (text, list, index, placeholder) => {
  const input = element("input", { type: "text", value: text, placeholder, oninput: showShortsSave });
  input.dataset.list = list;
  input.dataset.index = String(index);
  input.dataset.saved = text;
  return input;
};
const shortRow = (short, index) =>
  element("li", {}, [
    element("span", { className: "time", textContent: format(short.start_s), title: format(short.start_s) + "-" + format(short.end_s), onclick: () => { video.currentTime = short.start_s; } }),
    shortInput(short.title, "short-titles", index, "題"),
    shortInput(short.hook, "short-hooks", index, "一言（なしでも可）"),
  ]);
const renderShorts = () => {
  if (data.shorts === undefined) {
    document.getElementById("shorts-note").textContent = "shorts を一度実行すると、ここで各ショートの題と冒頭の一言を直せます";
    document.getElementById("shorts-actions").style.display = "none";
    return;
  }
  document.getElementById("shorts-note").textContent =
    data.shorts.path + " を直します。題は " + data.shorts.maxTitleChars + " 文字まで（空にはできません）、一言は " + data.shorts.maxHookChars + " 文字まで（空なら出しません）。保存した文言は、次の shorts で文章モデルに聞き直さずに使われます（文字起こしや置き換え、--topic や長さを変えると選び直しになります）";
  document.getElementById("short-wording").replaceChildren(...data.shorts.shorts.map(shortRow));
  showShortsSave();
};

document.getElementById("save-shorts").onclick = async () => {
  const button = document.getElementById("save-shorts");
  if (button.disabled || !canEdit()) {
    return;
  }
  button.disabled = true;
  const hooks = shortInputs("hooks");
  const shorts = shortInputs("titles").map((input, index) => ({ title: input.value, hook: hooks[index]?.value ?? "" }));
  await postFix("/shorts", { madeFrom: data.shorts.madeFrom, shorts });
  showShortsSave();
};`;
