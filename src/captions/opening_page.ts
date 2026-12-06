import { fontFaceCss, type FontFile } from "./font_files.js";
import type { FrameSize } from "./frame_size.js";
import type { OpeningStyle } from "./style.js";
import { escapeHtml, pageHead } from "./telop_html.js";

const DESIGN_HEIGHT_PX = 1080;
// Darkens a picture behind the title so the text reads on any picture.
const IMAGE_SHADE = "rgba(0,0,0,.45)";

const backgroundCss = (opening: OpeningStyle, imageUrl: string | undefined): string =>
  imageUrl === undefined
    ? `background:${opening.background}`
    : `background:linear-gradient(${IMAGE_SHADE},${IMAGE_SHADE}),url("${imageUrl}") center/cover no-repeat,${opening.background}`;

const openingCss = (opening: OpeningStyle, fonts: readonly FontFile[], imageUrl: string | undefined): string =>
  [
    fontFaceCss(fonts),
    `.frame{height:${String(DESIGN_HEIGHT_PX)}px;${backgroundCss(opening, imageUrl)};display:flex;flex-direction:column;align-items:center;justify-content:center;`,
    `font-family:"${opening.font}",sans-serif;color:${opening.color};text-align:center;padding:0 160px;box-sizing:border-box}`,
    `.title{font-size:${String(opening.titleSize)}px;font-weight:900;line-height:1.2;text-shadow:0 0.04em 0.12em rgba(0,0,0,.6)}`,
    `.accent{width:240px;height:10px;margin:0.6em 0;background:${opening.accent};border-radius:5px;font-size:${String(opening.subtitleSize)}px}`,
    `.subtitle{font-size:${String(opening.subtitleSize)}px;font-weight:500;line-height:1.3;text-shadow:0 0.04em 0.12em rgba(0,0,0,.6)}`,
  ].join("");

const lines = (text: string): string => text.split("\n").map(escapeHtml).join("<br>");

// The whole frame, opaque. imageUrl is the picture as the browser can load it (a data: URL); undefined for the colour alone.
export const buildOpeningPage = (opening: OpeningStyle, fonts: readonly FontFile[], size: FrameSize, imageUrl: string | undefined): string => {
  const subtitle = opening.subtitle === "" ? "" : `<div class="accent"></div><div class="subtitle">${lines(opening.subtitle)}</div>`;
  return `${pageHead(size, openingCss(opening, fonts, imageUrl))}<body><div class="frame"><div class="title">${lines(opening.title)}</div>${subtitle}</div></body></html>`;
};

const IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
]);

export const imageDataUrl = (fileName: string, bytes: Uint8Array): string => {
  const extension = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  return `data:${IMAGE_TYPES.get(extension) ?? "image/png"};base64,${Buffer.from(bytes).toString("base64")}`;
};
