import {
  color,
  defineEffect,
  Instances,
  Layout,
  noise,
  number,
  Scene,
  SceneSyllable,
} from "@/lib/effects";
import sparkFragment from "./spark.frag?raw";
import sparkVertex from "./spark.vert?raw";

/**
 * Create the sparks of every sung syllable.
 * They start along the syllable's ink, as the highlight moves over it.
 */
export function sparks(scene: Scene, layout: Layout, perSyllable: number): Instances {
  const place: number[] = [];
  const seed: number[] = [];
  let count = 0;
  scene.syllables.forEach((syllable: SceneSyllable, index: number) => {
    const box = layout.boxes[index];
    const line = scene.lines[syllable.line];
    const shown = line.shownFrom <= syllable.start && syllable.start < line.shownUntil;
    if (!box || syllable.kind !== "sung" || !shown) {
      return;
    }
    for (let i = 0; i < perSyllable; i++) {
      const along = (i + noise(count)) / perSyllable;
      place.push(
        box.x0 + (box.x1 - box.x0) * along,
        box.y0 + (box.y1 - box.y0) * noise(count + 0.25),
        syllable.start + (syllable.end - syllable.start) * along,
      );
      seed.push(noise(count + 0.5), noise(count + 0.75));
      count++;
    }
  });
  return {
    count,
    attributes: { a_place: { size: 3, data: place }, a_seed: { size: 2, data: seed } },
  };
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
}

export default defineEffect({
  id: "syllable-sparks",
  version: "1.0.0",
  name: "Syllable Sparks",
  description: "Sparks fly off each syllable as it is sung.",
  options: {
    count: number({ label: "Sparks", min: 4, max: 48, step: 4, default: 24 }),
    fill: color({ label: "Color", default: "#ffc83d" }),
  },
  shaders: { overlay: { vertex: sparkVertex, fragment: sparkFragment } },
  prepare: ({ scene, layout, options }) => ({
    sparks: sparks(scene, layout, options.count),
    color: rgb(options.fill),
  }),
  instances: ({ sparks }) => sparks,
  frame: (_, { color }) => ({ uniforms: { color } }),
});
