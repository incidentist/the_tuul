import { describe, expect, it } from "vitest";
import { Box, Layout, noise, resolveOptions, Scene, SceneLine, SceneSyllable } from "@/lib/effects";
import effect, { sparks } from "./index";

const BOX: Box = { x0: 10, y0: 40, x1: 30, y1: 60 };

function scene(
  syllables: [Partial<SceneSyllable>, Box | null][],
  line: Partial<SceneLine> = {},
): [Scene, Layout] {
  return [
    {
      lines: [{ shownFrom: 0, shownUntil: 30, ...line }],
      syllables: syllables.map(([syllable]) => ({
        kind: "sung",
        start: 1,
        end: 2,
        line: 0,
        ...syllable,
      })),
    } as Scene,
    { boxes: syllables.map(([, box]) => box) },
  ];
}

describe("sparks", () => {
  it("start inside their syllable's ink, while it is sung", () => {
    const { count, attributes } = sparks(...scene([[{}, BOX]]), 8);
    const { data } = attributes.a_place;

    expect(count).toBe(8);
    expect(data).toHaveLength(8 * 3);
    for (let i = 0; i < data.length; i += 3) {
      const [x, y, born] = data.slice(i, i + 3);
      expect(x >= 10 && x <= 30 && y >= 40 && y <= 60).toBe(true);
      expect(born >= 1 && born <= 2).toBe(true);
    }
  });

  it("skip syllables that aren't sung, draw nothing, or aren't shown while they are sung", () => {
    expect(sparks(...scene([[{ kind: "countIn" }, BOX]]), 8).count).toBe(0);
    expect(sparks(...scene([[{}, null]]), 8).count).toBe(0);
    expect(sparks(...scene([[{}, BOX]], { shownFrom: 5 }), 8).count).toBe(0);
  });

  it("are the same on every render", () => {
    const placed = scene([[{}, BOX]]);

    expect(sparks(...placed, 8)).toEqual(sparks(...placed, 8));
    expect(noise(3)).toBe(noise(3));
    expect(noise(3)).not.toBe(noise(4));
  });
});

describe("the effect", () => {
  it("passes the color to its shader", () => {
    const [s, layout] = scene([[{}, BOX]]);
    const options = { ...resolveOptions(effect.options), fill: "#ff0080", count: 4 };
    const prepared = effect.prepare({ scene: s, layout, options, features: {} });

    expect(effect.frame(1, prepared).uniforms).toEqual({ color: [1, 0, 128 / 255] });
    expect(effect.instances!(prepared).count).toBe(4);
  });
});
