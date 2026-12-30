// Shared geometry and score limits. Physics and presentation must agree on every sheet.
export const BOARD_LIMIT = 10;
export const BOARD_START = 7;
export const RACK = Object.freeze({ x: 0.328, y: 1.29, z: 0, width: 0.56, height: 0.56, spacing: 0.036 });
export const MOVING_RISE = 0.35;
export const MOVING_SWAY = 1.7;
export const MOVING_STANDOFF = 0.75;
export const MOVING_MIN_X = -1.55;
export const MOVING_MAX_X = 2.5;
export const MOVING_COUNT = 3;
