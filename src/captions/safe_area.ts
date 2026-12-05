import type { TextStyle } from "./style.js";

// Text stays this far in from the frame's edges, in pixels of the subtitle frame.
export interface SafeArea {
  side: number;
  vertical: number;
}

const PERCENT = 100;

// Below this, margins rounded down always leave room in the middle of an even-sized frame.
export const SAFE_AREA_PCT_LIMIT = 50;

export const percentSafeArea = (width: number, height: number, safeArea_pct: number): SafeArea => ({
  side: Math.floor((width * safeArea_pct) / PERCENT),
  vertical: Math.floor((height * safeArea_pct) / PERCENT),
});

// A style's margin is from the top or the bottom edge; it never comes closer to that edge than the safe area.
// libass pads a box by the outline width beyond the text, so a boxed style keeps that much further in.
const boxReach = (style: TextStyle): number => (style.boxOpacity > 0 ? style.outline : 0);

export const insideSafeArea = (style: TextStyle, area: SafeArea): TextStyle => ({ ...style, margin: Math.max(style.margin, area.vertical + boxReach(style)) });

export const roomBetweenSides = (frameWidth: number, side: number): number => frameWidth - 2 * side;
