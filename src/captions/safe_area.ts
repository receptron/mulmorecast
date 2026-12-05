import type { TextStyle } from "./style.js";

// Text stays this far in from the frame's edges, in pixels of the subtitle frame.
export interface SafeArea {
  side: number;
  vertical: number;
}

const PERCENT = 100;

// Above this the safe area would leave no room in the middle.
export const SAFE_AREA_PCT_LIMIT = 50;

export const percentSafeArea = (width: number, height: number, safeArea_pct: number): SafeArea => ({
  side: Math.round((width * safeArea_pct) / PERCENT),
  vertical: Math.round((height * safeArea_pct) / PERCENT),
});

// A style's margin is from the top or the bottom edge; it never comes closer to that edge than the safe area.
export const insideSafeArea = (style: TextStyle, area: SafeArea): TextStyle => ({ ...style, margin: Math.max(style.margin, area.vertical) });

export const roomBetweenSides = (frameWidth: number, side: number): number => frameWidth - 2 * side;
