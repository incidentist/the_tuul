// Lowers the preview's quality while its frames take too long to draw, and raises it again.

// The resolution is lowered first, then the frame rate.
export const QUALITY_STEPS = [
  { scale: 1, frameMs: 0 },
  { scale: 0.75, frameMs: 0 },
  { scale: 0.5, frameMs: 0 },
  { scale: 0.5, frameMs: 1000 / 30 },
  { scale: 0.35, frameMs: 1000 / 30 },
  { scale: 0.35, frameMs: 1000 / 15 },
] as const;

// Slower frames make the preview visibly late at 30 frames per second.
const SLOW_MS = 24;
// Faster frames leave enough time for the resolution of the step above.
const FAST_MS = 8;
// The number of consecutive frames it takes to change the step. Raising the quality takes longer
// than lowering it, so that the preview doesn't alternate between two steps.
const SLOW_FRAMES = 6;
const FAST_FRAMES = 90;

export interface Governor {
  step: number;
  slowFrames: number;
  fastFrames: number;
}

export const FULL_QUALITY: Governor = { step: 0, slowFrames: 0, fastFrames: 0 };

/**
 * Get the next state after a frame.
 */
export function updateGovernor(
  { step, slowFrames, fastFrames }: Governor,
  milliseconds: number,
): Governor {
  const next = {
    step,
    slowFrames: milliseconds > SLOW_MS ? slowFrames + 1 : 0,
    fastFrames: milliseconds < FAST_MS ? fastFrames + 1 : 0,
  };
  if (next.slowFrames >= SLOW_FRAMES && step < QUALITY_STEPS.length - 1) {
    return { step: step + 1, slowFrames: 0, fastFrames: 0 };
  }
  if (next.fastFrames >= FAST_FRAMES && step > 0) {
    return { step: step - 1, slowFrames: 0, fastFrames: 0 };
  }
  return next;
}
