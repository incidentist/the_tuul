// Groups the sung syllables that draw something, one by one or by word.

import type { Scene, SceneSyllable } from "@/lib/scene";
import type { Layout } from ".";

export type SungUnit = "syllable" | "word";

/**
 * Get a key that identifies a syllable's row.
 */
export function rowKey({ line, row }: Pick<SceneSyllable, "line" | "row">): string {
  return `${line}:${row}`;
}

/**
 * Group the scene's sung syllables into runs of indices, one run per syllable or per word.
 * A word ends at whitespace or at the end of its row.
 */
export function sungRuns(scene: Scene, layout: Layout, unit: SungUnit): number[][] {
  const runs: number[][] = [];
  scene.syllables.forEach((syllable, index) => {
    if (!layout.boxes[index] || syllable.kind !== "sung") {
      return;
    }
    const run = runs[runs.length - 1];
    const previous = run && scene.syllables[run[run.length - 1]];
    const continuesWord =
      unit === "word" &&
      previous !== undefined &&
      run[run.length - 1] === index - 1 &&
      rowKey(previous) === rowKey(syllable) &&
      !/\s$/.test(previous.text) &&
      !/^\s/.test(syllable.text);
    if (continuesWord) {
      run.push(index);
    } else {
      runs.push([index]);
    }
  });
  return runs;
}
