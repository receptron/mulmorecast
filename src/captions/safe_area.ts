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
export const insideSafeArea = (style: TextStyle, area: SafeArea): TextStyle => ({ ...style, margin: Math.max(style.margin, area.vertical) });

export const roomBetweenSides = (frameWidth: number, side: number): number => frameWidth - 2 * side;
