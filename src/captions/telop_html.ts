import { fontFaceCss } from "./font_files.js";
import type { FrameSize } from "./frame_size.js";
import { percentSafeArea, type SafeArea } from "./safe_area.js";
import type { CaptionStyle } from "./style.js";
import { templateCss } from "./telop_templates.js";

// Style sizes are in pixels of a 1920-wide frame, like the ASS captions; the page is zoomed to the real width.
const DESIGN_WIDTH_PX = 1920;
const DESIGN_HEIGHT_PX = 1080;
const LABEL_SIZE_RATIO = 0.4;
// The slant of a two-line banner (the longest telop the text model writes) and the corner label reach this far past its box, in its em.
const SLANT_AND_LABEL_EM = 0.22;

const HTML_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

export const escapeHtml = (text: string): string => text.replaceAll(/[&<>"']/gu, (character) => HTML_ESCAPES.get(character) ?? character);

export const pageHead = (size: FrameSize, css: string): string =>
  [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    `html,body{margin:0;background:transparent;width:${String(size.width)}px;height:${String(size.height)}px;overflow:hidden}`,
    `.frame{zoom:${String(size.width / DESIGN_WIDTH_PX)};width:${String(DESIGN_WIDTH_PX)}px;position:relative}`,
    css,
    "</style></head>",
  ].join("");

// The corner label sits up and to the left of the banner (its own top offset plus its tilt), this far in its em.
const LABEL_REACH_ABOVE_EM = 0.6;

// The banner's top: its margin, but low enough that the banner and any corner label stay below the safe area's top.
const bannerTop = (style: CaptionStyle, area: SafeArea, labelSize_px: number): number => {
  const labelReach_px = style.htmlTelop.label === "" ? 0 : Math.ceil(labelSize_px * LABEL_REACH_ABOVE_EM);
  return Math.max(style.telop.margin, area.vertical + labelReach_px);
};

const telopCss = (style: CaptionStyle, progress: number): string => {
  const { telop } = style;
  const labelSize_px = Math.round(telop.size * LABEL_SIZE_RATIO);
  const area = percentSafeArea(DESIGN_WIDTH_PX, DESIGN_HEIGHT_PX, style.safeArea_pct);
  return [
    fontFaceCss(style.fonts),
    `.wrap{position:absolute;top:${String(bannerTop(style, area, labelSize_px))}px;left:${String(area.side)}px;right:${String(area.side)}px;`,
    `padding:0 ${String(SLANT_AND_LABEL_EM)}em;font-size:${String(telop.size)}px;display:flex;justify-content:center}`,
    templateCss(style, labelSize_px, progress),
  ].join("");
};

// A full frame, transparent except for the telop, so it can be laid over the video as it is.
// progress below 1 draws a frame of the telop's entrance.
export const buildTelopPage = (text: string, style: CaptionStyle, size: FrameSize, progress = 1): string => {
  const label = style.htmlTelop.label === "" ? "" : `<div class="label">${escapeHtml(style.htmlTelop.label)}</div>`;
  return `${pageHead(size, telopCss(style, progress))}<body><div class="frame"><div class="wrap"><div class="band">${label}<span class="text">${escapeHtml(text)}</span></div></div></div></body></html>`;
};

export const buildBlankPage = (size: FrameSize): string => `${pageHead(size, "")}<body></body></html>`;
