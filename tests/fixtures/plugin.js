// An example plugin: a disc under each syllable while it is sung, which grows with the vocals,
// and lyrics that lean.
import { color, defineEffect, featureAt, number } from "@/lib/effects";

export default defineEffect({
  id: "test-discs",
  version: "1.0.0",
  name: "Test Discs",
  description: "A disc under each syllable as it is sung, and lyrics that lean.",
  options: {
    size: number({ label: "Disc Size", min: 5, max: 60, step: 5, default: 30 }),
    fill: color({ label: "Disc Color", default: "#ff00aa" }),
  },
  features: {
    level: { kind: "loudness", from: ["vocals", "song"], label: "Disc Track" },
  },
  usesSprites: true,
  prepare: ({ scene, layout, options, features }) => ({
    discs: scene.syllables.flatMap(({ kind, start, end }, syllable) => {
      const box = layout.boxes[syllable];
      return box && kind === "sung"
        ? [{ syllable, start, end, x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }]
        : [];
    }),
    level: features.level,
    ...options,
  }),
  frame: (t, { discs, level, size, fill }) => {
    const sung = discs.filter(({ start, end }) => start <= t && t < end);
    const growth = level ? 0.5 + featureAt(level, t) / 2 : 1;
    return {
      underlay: sung.map(({ syllable, x, y }) => ({
        kind: "circle",
        key: String(syllable),
        x,
        y,
        radius: size * growth,
        fill,
        outline: "#ffffff",
        outlineWidth: 2,
        opacity: 1,
      })),
      sprites: sung.map(({ syllable }) => ({ syllable, rotation: 15 })),
    };
  },
});
