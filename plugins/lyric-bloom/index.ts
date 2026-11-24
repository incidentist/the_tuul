import {
  choice,
  defineEffect,
  featureAt,
  featureSpan,
  FeatureSpan,
  featureValues,
  number,
  positionInSpan,
} from "@/lib/effects";
import bloomShader from "./bloom.frag?raw";

// The feature channel of each band. "all" reads the loudness, which has a single channel.
const CHANNELS = { all: 0, bass: 0, "low-mids": 1, "high-mids": 2, treble: 3 };

// The level to use while the track's level isn't available.
const DEFAULT_LEVEL = 0.5;

// The full scale, used when the track has no span.
const FULL_SPAN: FeatureSpan = { quiet: 0, loud: 1 };

// The light at a strength of 1. Blurring makes thin letters faint, so it is above 1.
const MAX_LIGHT = 2;

export default defineEffect({
  id: "lyric-bloom",
  version: "1.0.0",
  name: "Lyric Bloom",
  description:
    "A soft glow around the lyrics, in their own colors, that pulses with the vocals or another track. It works best on a dark background.",
  options: {
    strength: number({ label: "Strength", min: 0, max: 1, step: 0.1, default: 0.4 }),
    floor: number({
      label: "Floor",
      help: "The share of the light that remains while the track is quiet.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    size: number({
      label: "Size",
      help: "How far the glow spreads from the letters.",
      min: 2,
      max: 12,
      step: 1,
      default: 8,
    }),
    band: choice({
      label: "Band",
      help: "The frequencies that the glow follows. Bass is below 250 Hz, low mids are 250 Hz to 1 kHz, high mids are 1 to 4 kHz, and treble is above 4 kHz.",
      choices: {
        all: "All frequencies",
        bass: "Bass",
        "low-mids": "Low mids",
        "high-mids": "High mids",
        treble: "Treble",
      },
      default: "all",
    }),
  },
  features: {
    level: { kind: "loudness", from: ["vocals", "song", "backing"] },
    bands: { kind: "bands", sameTrackAs: "level" },
  },
  shaders: { text: bloomShader },
  prepare: ({ scene, options: { strength, floor, size, band }, features: { level, bands } }) => {
    const track = band === "all" ? level : bands;
    const channel = CHANNELS[band];
    // A backing track also plays between the lines, so all of it counts.
    const ranges =
      track?.source === "backing"
        ? [{ start: -Infinity, end: Infinity }]
        : scene.syllables.filter(({ kind }) => kind === "sung");
    const levels =
      track && ranges.flatMap(({ start, end }) => featureValues(track, start, end, channel));
    const span = (levels && featureSpan(levels)) ?? FULL_SPAN;
    return { strength, floor, size, track, channel, span };
  },
  frame: (t, { strength, floor, size, track, channel, span }) => {
    const level = track ? positionInSpan(featureAt(track, t, channel), span) : DEFAULT_LEVEL;
    return {
      uniforms: {
        light: MAX_LIGHT * strength * (floor + (1 - floor) * level),
        radius: size,
      },
    };
  },
});
