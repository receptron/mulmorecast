import type { CaptionStyle, TelopTemplate } from "./style.js";

const STROKE_PER_OUTLINE = 2;

// The entrance is drawn as still frames at this rate, the last one being the telop at rest.
export const ENTRANCE_FPS = 25;

// How far through its entrance each frame is drawn, from just after the start to 1 (at rest).
export const entranceProgress = (entrance_s: number): number[] => {
  const frameCount = Math.max(1, Math.round(entrance_s * ENTRANCE_FPS));
  return Array.from({ length: frameCount }, (_unused, index) => (index + 1) / frameCount);
};

const easeOutCubic = (progress: number): number => 1 - (1 - progress) ** 3;

// Goes a little past 1 before settling, so a card seems to pop.
const BACK_OVERSHOOT = 1.70158;
const easeOutBack = (progress: number): number => 1 + (BACK_OVERSHOOT + 1) * (progress - 1) ** 3 + BACK_OVERSHOOT * (progress - 1) ** 2;

const BANNER_SLIDE_EM = 3;
const CARD_START_SCALE = 0.6;
const PRECISION = 4;

const fixed = (value: number): string => value.toFixed(PRECISION);

const textCss = (style: CaptionStyle, extra: string): string => {
  const { telop } = style;
  return [
    `.text{display:block;font-family:"${telop.font}",sans-serif;font-weight:${telop.bold ? "900" : "500"};line-height:1.15;`,
    `color:${telop.color};-webkit-text-stroke:${String(telop.outline * STROKE_PER_OUTLINE)}px ${telop.outlineColor};paint-order:stroke fill;${extra}}`,
  ].join("");
};

// How far above the band the label's box starts, in its em: a label that is only rotated sits lower than the
// banner's counter-slanted one, as its corner rises higher, so both stay within the reach the page leaves above the band.
const BANNER_LABEL_TOP_EM = 0.45;
const ROTATED_LABEL_TOP_EM = 0.3;

const labelCss = (style: CaptionStyle, labelSize_px: number, transform: string, top_em: number): string =>
  [
    `.label{position:absolute;left:-0.3em;top:-${String(top_em)}em;transform:${transform};font-size:${String(labelSize_px)}px;`,
    `font-family:"${style.telop.font}",sans-serif;font-weight:900;background:#FFE600;color:#1A1A1A;padding:0.1em 0.5em;border:0.1em solid #1A1A1A;border-radius:0.2em}`,
  ].join("");

const shadow = (style: CaptionStyle): string => `box-shadow:0 0.11em 0 ${style.htmlTelop.bandShade},0 0.2em 0.34em rgba(0,0,0,.45)`;

interface Template {
  css: (style: CaptionStyle, labelSize_px: number) => string;
  // Extra rules for a frame part-way through the entrance; nothing at rest.
  entranceCss: (progress: number) => string;
}

const banner: Template = {
  css: (style, labelSize_px) =>
    [
      `.band{position:relative;box-sizing:border-box;max-width:100%;padding:0.2em 0.6em 0.25em;transform:skewX(-8deg);font-size:${String(style.telop.size)}px;`,
      `background:linear-gradient(180deg,${style.htmlTelop.band} 0%,color-mix(in srgb,${style.htmlTelop.band} 78%,#000) 100%);`,
      `border:0.07em solid ${style.htmlTelop.border};border-radius:0.16em;${shadow(style)}}`,
      textCss(style, "transform:skewX(8deg);text-align:center"),
      labelCss(style, labelSize_px, "skewX(8deg) rotate(-6deg)", BANNER_LABEL_TOP_EM),
    ].join(""),
  entranceCss: (progress) => {
    const eased = easeOutCubic(progress);
    return `.wrap{transform:translateX(${fixed(-(1 - eased) * BANNER_SLIDE_EM)}em);opacity:${fixed(eased)}}`;
  },
};

const bar: Template = {
  css: (style, labelSize_px) =>
    [
      ".wrap{justify-content:flex-start}",
      `.band{position:relative;box-sizing:border-box;max-width:100%;padding:0.18em 0.6em 0.22em 0.5em;font-size:${String(style.telop.size)}px;`,
      `background:linear-gradient(90deg,${style.htmlTelop.band} 0%,color-mix(in srgb,${style.htmlTelop.band} 82%,#000) 100%);`,
      `border-left:0.3em solid ${style.htmlTelop.border};${shadow(style)}}`,
      textCss(style, "text-align:left"),
      labelCss(style, labelSize_px, "rotate(-6deg)", ROTATED_LABEL_TOP_EM),
    ].join(""),
  entranceCss: (progress) => `.band{clip-path:inset(-1em ${fixed((1 - easeOutCubic(progress)) * 100)}% -1em -1em)}`,
};

const card: Template = {
  css: (style, labelSize_px) =>
    [
      `.band{position:relative;box-sizing:border-box;max-width:100%;padding:0.25em 0.7em 0.3em;font-size:${String(style.telop.size)}px;`,
      `background:${style.htmlTelop.band};border:0.07em solid ${style.htmlTelop.border};border-radius:0.4em;${shadow(style)}}`,
      textCss(style, "text-align:center"),
      labelCss(style, labelSize_px, "rotate(-6deg)", ROTATED_LABEL_TOP_EM),
    ].join(""),
  entranceCss: (progress) => {
    const scale = CARD_START_SCALE + (1 - CARD_START_SCALE) * easeOutBack(progress);
    return `.wrap{transform:scale(${fixed(scale)});transform-origin:50% 0.7em;opacity:${fixed(Math.min(1, progress * 2))}}`;
  },
};

const TEMPLATES: Readonly<Record<TelopTemplate, Template>> = { banner, bar, card };

export const templateCss = (style: CaptionStyle, labelSize_px: number, progress: number): string => {
  const template = TEMPLATES[style.htmlTelop.template];
  return template.css(style, labelSize_px) + (progress < 1 ? template.entranceCss(progress) : "");
};
