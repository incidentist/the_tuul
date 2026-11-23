import {
  Circle,
  color,
  defineEffect,
  featureAt,
  featureSpan,
  FeatureSpan,
  FeatureTrack,
  featureValues,
  Layout,
  number,
  positionInSpan,
  Scene,
  SceneLine,
} from "@/lib/effects";

// In seconds.
const TIMING = {
  fadeIn: 0.05,
  fadeOut: 0.3,
};

// The radius while the singing is quiet and while it is loud, as a share of the row's height.
const QUIET_RADIUS = 0.35;
const LOUD_RADIUS = 0.8;

// The loudness to use while the track's loudness isn't available, from 0 for quiet to 1 for loud.
const DEFAULT_LEVEL = 0.5;

// The full scale, used when the singing has no span.
const FULL_SPAN: FeatureSpan = { quiet: 0, loud: 1 };

export interface Pulse {
  key: string;
  x: number;
  // The vertical middle of the row's ink, so that the circles of a row line up.
  y: number;
  // The height of the row's ink.
  height: number;
  start: number;
  end: number;
  line: number;
}

type LineVisibility = Pick<SceneLine, "shownFrom" | "shownUntil" | "fadeIn" | "fadeOut">;

/**
 * Create a circle for each sung syllable that draws something.
 */
export function syllablePulses(scene: Scene, layout: Layout): Pulse[] {
  const rows = new Map<string, { top: number; bottom: number }>();
  const sung = scene.syllables.flatMap((syllable, index) => {
    const box = layout.boxes[index];
    return box && syllable.kind === "sung" ? [{ syllable, index, box }] : [];
  });
  for (const { syllable, box } of sung) {
    const key = `${syllable.line}:${syllable.row}`;
    const row = rows.get(key) ?? { top: Infinity, bottom: -Infinity };
    rows.set(key, { top: Math.min(row.top, box.y0), bottom: Math.max(row.bottom, box.y1) });
  }
  return sung.map(({ syllable, index, box }) => {
    const { top, bottom } = rows.get(`${syllable.line}:${syllable.row}`)!;
    return {
      key: String(index),
      x: (box.x0 + box.x1) / 2,
      y: (top + bottom) / 2,
      height: bottom - top,
      start: syllable.start,
      end: syllable.end,
      line: syllable.line,
    };
  });
}

/**
 * Get the loudness span of the sung syllables, or null when they have none.
 */
export function loudnessSpan(level: FeatureTrack, pulses: Pulse[]): FeatureSpan | null {
  return featureSpan(pulses.flatMap(({ start, end }) => featureValues(level, start, end)));
}

/**
 * Get the progress of a fade, from 0 at its start to 1 at its end.
 * A fade without a duration is 0 at its start, so that a circle disappears along with its line.
 */
function fadeProgress(since: number, length: number): number {
  if (since <= 0) {
    return 0;
  }
  return length > 0 ? Math.min(1, since / length) : 1;
}

/**
 * Get the line's opacity at time t, or null when the line isn't shown.
 */
function lineOpacity({ shownFrom, shownUntil, fadeIn, fadeOut }: LineVisibility, t: number) {
  if (t < shownFrom || t > shownUntil) {
    return null;
  }
  return Math.min(fadeProgress(t - shownFrom, fadeIn), fadeProgress(shownUntil - t, fadeOut));
}

/**
 * Get the circle's opacity at time t, or null when the circle isn't shown.
 */
function pulseOpacity({ start, end }: Pulse, t: number) {
  if (t < start || t > end + TIMING.fadeOut) {
    return null;
  }
  return Math.min(
    fadeProgress(t - start, TIMING.fadeIn),
    fadeProgress(end + TIMING.fadeOut - t, TIMING.fadeOut),
  );
}

export default defineEffect({
  id: "vocal-pulse",
  version: "1.0.0",
  name: "Vocal Pulse",
  description:
    "A circle behind each syllable while it is sung. Its size follows the loudness of the vocals.",
  options: {
    size: number({ label: "Size", min: 0.5, max: 2, step: 0.1, default: 1 }),
    opacity: number({ label: "Opacity", min: 0.1, max: 1, step: 0.05, default: 0.6 }),
    fill: color({ label: "Color", default: "#ff9f1c" }),
  },
  features: {
    level: { kind: "loudness", from: ["vocals", "song"] },
  },
  prepare: ({ scene, layout, options, features }) => {
    const pulses = syllablePulses(scene, layout);
    return {
      pulses,
      lines: scene.lines.map(({ shownFrom, shownUntil, fadeIn, fadeOut }): LineVisibility => ({
        shownFrom,
        shownUntil,
        fadeIn,
        fadeOut,
      })),
      level: features.level,
      span: (features.level && loudnessSpan(features.level, pulses)) ?? FULL_SPAN,
      ...options,
    };
  },
  // The start and the end of every fade are sampled, so that each fade is complete.
  keyTimes: ({ pulses, lines }) => [
    ...pulses.flatMap(({ start, end }) => [
      start,
      start + TIMING.fadeIn,
      end,
      end + TIMING.fadeOut,
    ]),
    ...lines.flatMap(({ shownFrom, shownUntil, fadeIn, fadeOut }) => [
      shownFrom,
      shownFrom + fadeIn,
      shownUntil - fadeOut,
      shownUntil,
    ]),
  ],
  frame: (t, { pulses, lines, level, span, size, opacity, fill }) => ({
    underlay: pulses.flatMap((pulse): Circle[] => {
      const shown = lineOpacity(lines[pulse.line], t);
      const own = pulseOpacity(pulse, t);
      if (shown === null || own === null) {
        return [];
      }
      // The circle keeps its last size while it fades out.
      const loudness = level
        ? positionInSpan(featureAt(level, Math.min(t, pulse.end)), span)
        : DEFAULT_LEVEL;
      const radius = pulse.height * size * (QUIET_RADIUS + (LOUD_RADIUS - QUIET_RADIUS) * loudness);
      return [
        {
          kind: "circle",
          key: pulse.key,
          x: pulse.x,
          y: pulse.y,
          radius,
          fill,
          outline: fill,
          outlineWidth: 0,
          opacity: opacity * shown * own,
        },
      ];
    }),
  }),
});
