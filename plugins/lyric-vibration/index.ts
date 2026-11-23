import {
  choice,
  defineEffect,
  FeatureTrack,
  featureValues,
  Layout,
  noise,
  number,
  positionInSpan,
  rowKey,
  Scene,
  Sprite,
  sungRuns,
  SungUnit,
} from "@/lib/effects";

// The number of random positions per second. A video at 30 frames a second can't show more.
const POSITIONS_PER_SECOND = 30;

// The furthest distance at an intensity of 1, as a share of the row's height.
const MAX_DISTANCE = 0.1;

// The noisiness at which the lyrics move the furthest, about the peak of a shout.
const FULL_NOISINESS = 0.65;

// The smallest range from the threshold to the full noisiness.
const MIN_RANGE = 0.1;

// A word or a syllable, which moves as one.
export interface VibratingUnit {
  syllables: number[];
  // The height of the row's ink.
  height: number;
  // When the line is sung, and the median noisiness of the voice during that time.
  from: number;
  until: number;
  noisiness: number;
}

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
}

/**
 * List the words or the syllables that can vibrate.
 * A whole line has the same noisiness, so that a consonant or a breath doesn't change it.
 */
export function vibratingUnits(
  scene: Scene,
  layout: Layout,
  unit: SungUnit,
  voice: FeatureTrack | null,
): VibratingUnit[] {
  const runs = sungRuns(scene, layout, unit);
  const rows = new Map<string, { top: number; bottom: number }>();
  const lines = new Map<number, { from: number; until: number; heard: number[] }>();
  for (const index of runs.flat()) {
    const syllable = scene.syllables[index];
    const box = layout.boxes[index]!;
    const key = rowKey(syllable);
    const row = rows.get(key) ?? { top: Infinity, bottom: -Infinity };
    rows.set(key, { top: Math.min(row.top, box.y0), bottom: Math.max(row.bottom, box.y1) });
    const line = lines.get(syllable.line) ?? { from: Infinity, until: -Infinity, heard: [] };
    lines.set(syllable.line, {
      from: Math.min(line.from, syllable.start),
      until: Math.max(line.until, syllable.end),
      heard: line.heard.concat(voice ? featureValues(voice, syllable.start, syllable.end) : []),
    });
  }
  return runs.map((syllables) => {
    const first = scene.syllables[syllables[0]];
    const { top, bottom } = rows.get(rowKey(first))!;
    const { from, until, heard } = lines.get(first.line)!;
    return { syllables, height: bottom - top, from, until, noisiness: median(heard) };
  });
}

/**
 * Get a position from -1 to 1 at time t, which moves smoothly between random positions.
 * Each seed gives a different motion.
 */
export function tremor(t: number, seed: number): number {
  const position = t * POSITIONS_PER_SECOND;
  const step = Math.floor(position);
  const along = position - step;
  const place = (at: number) => noise(seed * 7.13 + at * 0.618) * 2 - 1;
  const eased = along * along * (3 - 2 * along);
  return place(step) + (place(step + 1) - place(step)) * eased;
}

export default defineEffect({
  id: "lyric-vibration",
  version: "1.0.0",
  name: "Lyric Vibration",
  description: "Each line vibrates while it is sung if the voice is noisy, as in a shout.",
  options: {
    unit: choice({
      label: "What Vibrates",
      choices: { word: "Each word", syllable: "Each syllable" },
      default: "word",
    }),
    intensity: number({
      label: "Intensity",
      help: "How far the lyrics move on the noisiest lines.",
      min: 0.1,
      max: 3,
      step: 0.1,
      default: 1,
    }),
    noisiness: number({
      label: "Noisiness Threshold",
      help: "How noisy the voice must be for a line to vibrate. Noisier lines vibrate more. A clean held note is close to 0, and pure noise is close to 1.",
      min: 0.05,
      max: 0.95,
      step: 0.05,
      default: 0.4,
    }),
  },
  features: {
    voice: { kind: "noisiness", from: ["vocals", "song", "backing"] },
  },
  usesSprites: true,
  prepare: ({ scene, layout, options, features: { voice } }) => {
    const threshold = options.noisiness;
    const full = Math.max(FULL_NOISINESS, threshold + MIN_RANGE);
    return vibratingUnits(scene, layout, options.unit, voice).map(
      ({ noisiness, height, ...unit }) => {
        const strength = positionInSpan(noisiness, { quiet: threshold, loud: full });
        return { ...unit, distance: options.intensity * strength * MAX_DISTANCE * height };
      },
    );
  },
  frame: (t, units) => ({
    sprites: units.flatMap(({ syllables, distance, from, until }, i): Sprite[] => {
      if (distance === 0 || t < from || t >= until) {
        return [];
      }
      const dx = distance * tremor(t, 2 * i);
      const dy = distance * tremor(t, 2 * i + 1);
      return syllables.map((syllable) => ({ syllable, dx, dy }));
    }),
  }),
});
