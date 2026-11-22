import { describe, expect, it } from "vitest";
import type { Scene, SceneSyllable } from "@/lib/scene";
import type { Box } from ".";
import { sungRuns } from "./sungRuns";

const BOX: Box = { x0: 0, y0: 0, x1: 10, y1: 10 };

function runs(syllables: Partial<SceneSyllable>[], unit: "syllable" | "word", hidden?: number) {
  const scene = {
    syllables: syllables.map((syllable) => ({ kind: "sung", line: 0, row: 0, ...syllable })),
  } as Scene;
  return sungRuns(scene, { boxes: syllables.map((_, i) => (i === hidden ? null : BOX)) }, unit);
}

describe("sungRuns", () => {
  it("groups the syllables one by one or by word", () => {
    const syllables = [{ text: "Hel" }, { text: "lo " }, { text: "moon" }, { text: " light" }];

    expect(runs(syllables, "syllable")).toEqual([[0], [1], [2], [3]]);
    expect(runs(syllables, "word")).toEqual([[0, 1], [2], [3]]);
  });

  it("ends a word with its row", () => {
    expect(runs([{ text: "Hel" }, { text: "lo", row: 1 }], "word")).toEqual([[0], [1]]);
    expect(runs([{ text: "Hel" }, { text: "lo", line: 1 }], "word")).toEqual([[0], [1]]);
  });

  it("leaves out syllables that aren't sung or draw nothing, and ends the word there", () => {
    expect(runs([{ text: "a", kind: "countIn" }, { text: "b" }], "word")).toEqual([[1]]);
    expect(runs([{ text: "a" }, { text: "b" }, { text: "c" }], "word", 1)).toEqual([[0], [2]]);
  });
});
