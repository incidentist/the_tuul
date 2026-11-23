import {
  choice,
  defineEffect,
  featureSpan,
  FeatureSpan,
  featureValues,
  number,
} from "@/lib/effects";
import backgroundShader from "./background.frag?raw";

// The feature channel of each band. "all" reads the loudness, which has a single channel.
const CHANNELS = { all: 0, bass: 0, "low-mids": 1, "high-mids": 2, treble: 3 };

// The full scale, used when the track has no span.
const FULL_SPAN: FeatureSpan = { quiet: 0, loud: 1 };

export default defineEffect({
  id: "background-pulse",
  version: "1.0.0",
  name: "Background Pulse",
  description:
    "The background zooms in slightly and glows with the bass, or with another band or track. It works best with an image or a video.",
  options: {
    zoom: number({ label: "Zoom", min: 0, max: 1, step: 0.1, default: 0.5 }),
    glow: number({ label: "Glow", min: 0, max: 1, step: 0.1, default: 0.5 }),
    band: choice({
      label: "Band",
      help: "The frequencies that the background follows. Bass is below 250 Hz, low mids are 250 Hz to 1 kHz, high mids are 1 to 4 kHz, and treble is above 4 kHz.",
      choices: {
        all: "All frequencies",
        bass: "Bass",
        "low-mids": "Low mids",
        "high-mids": "High mids",
        treble: "Treble",
      },
      default: "bass",
    }),
  },
  features: {
    level: { kind: "loudness", from: ["backing", "song", "vocals"] },
    bands: { kind: "bands", sameTrackAs: "level" },
  },
  shaders: { background: backgroundShader },
  prepare: ({ options: { zoom, glow, band }, features: { level, bands } }) => {
    const all = band === "all";
    const channel = CHANNELS[band];
    const track = all ? level : bands;
    const levels = track && featureValues(track, -Infinity, Infinity, channel);
    const span = (levels && featureSpan(levels)) ?? FULL_SPAN;
    return { zoom, glow, all, channel, span };
  },
  frame: (_, { zoom, glow, all, channel, span }) => ({
    uniforms: { zoom, glow, all: all ? 1 : 0, channel, span: [span.quiet, span.loud] },
  }),
});
