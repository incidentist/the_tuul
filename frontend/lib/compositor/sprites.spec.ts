import { describe, expect, it } from "vitest";
import type { Layout } from "@/lib/effects";
import { encodeSpriteColor } from "./spriteColors";
import { Affine, packSheets, partColor, placements, sortByOrder, UNCHANGED } from "./sprites";

const LAYOUT: Layout = {
  boxes: [{ x0: 10, y0: 20, x1: 30, y1: 40 }, null, { x0: 50, y0: 20, x1: 60, y1: 40 }],
};

function at([a, b, c, d, e, f]: Affine, x: number, y: number) {
  return [a * x + c * y + e, b * x + d * y + f].map((n) => Number(n.toFixed(6)));
}

describe("placements", () => {
  it("scales and turns a syllable around its middle, then moves it", () => {
    const placed = placements([[{ syllable: 0, scale: 2, rotation: 90, dx: 5, dy: -1 }]], LAYOUT);
    const { matrix, scale, opacity } = placed.get(0)!;

    expect(at(matrix, 20, 30)).toEqual([25, 29]);
    // A quarter turn clockwise takes what is right of the middle below it.
    expect(at(matrix, 30, 30)).toEqual([25, 49]);
    expect(scale).toBe(2);
    expect(opacity).toBe(1);
  });

  it("scales around the effect's pivot", () => {
    const placed = placements([[{ syllable: 2, scale: 1.5, pivot: { x: 0, y: 40 } }]], LAYOUT);

    expect(at(placed.get(2)!.matrix, 50, 40)).toEqual([75, 40]);
    expect(at(placed.get(2)!.matrix, 0, 40)).toEqual([0, 40]);
  });

  it("combines the effects' changes in order", () => {
    const placed = placements(
      [
        [{ syllable: 0, scale: 2, opacity: 0.5 }],
        undefined,
        [{ syllable: 0, scale: 1.5, dx: 10, opacity: 0.5 }],
      ],
      LAYOUT,
    );

    expect(placed.get(0)).toMatchObject({ scale: 3, opacity: 0.25 });
    expect(at(placed.get(0)!.matrix, 30, 30)).toEqual([60, 30]);
  });

  it("leaves out syllables that draw nothing or don't exist", () => {
    expect(placements([[{ syllable: 1 }, { syllable: 9 }]], LAYOUT).size).toBe(0);
  });

  it("keeps the opacity between 0 and 1", () => {
    const placed = placements(
      [
        [
          { syllable: 0, opacity: 3 },
          { syllable: 2, opacity: -1 },
        ],
      ],
      LAYOUT,
    );

    expect(placed.get(0)!.opacity).toBe(1);
    expect(placed.get(2)!.opacity).toBe(0);
  });
});

describe("partColor", () => {
  const colors = (frames: Parameters<typeof placements>[0]) => {
    const placement = placements(frames, LAYOUT).get(0)!;
    return (["sung", "unsung", "outline", "shadow"] as const).map((part) =>
      partColor(0x00ff00, part, placement),
    );
  };
  const GREEN = [0, 1, 0];

  it("keeps the original color without a tint", () => {
    expect(partColor(0x336699, "sung", UNCHANGED)).toEqual([0.2, 0.4, 0.6]);
    expect(colors([[{ syllable: 0, scale: 2 }]])).toEqual([GREEN, GREEN, GREEN, GREEN]);
  });

  it("mixes a tint into the letters, or into the outline", () => {
    const fill = { color: "#ff0000", amount: 0.25 };
    const outline = { color: "#0000FF", amount: 1 };

    expect(colors([[{ syllable: 0, fill }]])).toEqual([
      [0.25, 0.75, 0],
      [0.25, 0.75, 0],
      GREEN,
      GREEN,
    ]);
    expect(colors([[{ syllable: 0, outline }]])).toEqual([GREEN, GREEN, [0, 0, 1], GREEN]);
  });

  it("mixes the effects' tints in order", () => {
    const red = { syllable: 0, fill: { color: "#ff0000", amount: 0.5 } };
    const blue = { syllable: 0, fill: { color: "#0000ff", amount: 0.5 } };

    expect(colors([[red], undefined, [blue]])[0]).toEqual([0.25, 0.25, 0.5]);
    expect(colors([[blue], [red]])[0]).toEqual([0.5, 0.25, 0.25]);
  });

  it("keeps the amount between 0 and 1", () => {
    const tint = (amount: number) => [[{ syllable: 0, fill: { color: "#ff0000", amount } }]];

    expect(colors(tint(3))[0]).toEqual([1, 0, 0]);
    expect(colors(tint(-1))[0]).toEqual(GREEN);
  });
});

describe("sortByOrder", () => {
  const [LETTERS, OUTLINE, SHADOW] = [0, 2, 3];
  const NO_SYLLABLE = -1;
  // The bitmaps of the two syllables that draw something, in libass's order.
  const bitmaps = [SHADOW, OUTLINE, LETTERS].flatMap((part) =>
    [0, 2].map((syllable) => ({ color: encodeSpriteColor(syllable, part) * 256, syllable, part })),
  );
  const drawn = (frames: Parameters<typeof placements>[0], images = bitmaps) =>
    sortByOrder(images, placements(frames, LAYOUT)).map(({ syllable, part }) => [syllable, part]);
  const asTheyCame = bitmaps.map(({ syllable, part }) => [syllable, part]);

  it("keeps libass's order when no effect sets one, or when the orders are equal", () => {
    const orders = [
      { syllable: 0, order: 1 },
      { syllable: 2, order: 1 },
    ];

    expect(drawn([[{ syllable: 0, scale: 2 }]])).toEqual(asTheyCame);
    expect(drawn([orders])).toEqual(asTheyCame);
  });

  it("draws a syllable with a higher order entirely over the others", () => {
    const before = [
      [2, SHADOW],
      [2, OUTLINE],
      [2, LETTERS],
      [0, SHADOW],
      [0, OUTLINE],
      [0, LETTERS],
    ];

    expect(drawn([[{ syllable: 0, order: 1 }]])).toEqual(before);
    expect(drawn([[{ syllable: 2, order: -1 }]])).toEqual(before);
  });

  it("adds up the effects' orders", () => {
    expect(drawn([[{ syllable: 0, order: 3 }], [{ syllable: 0, order: -3 }]])).toEqual(asTheyCame);
  });

  it("gives order 0 to bitmaps that don't belong to a syllable", () => {
    const other = { color: 0, syllable: NO_SYLLABLE, part: LETTERS };

    expect(drawn([[{ syllable: 0, order: 1 }]], [...bitmaps, other])[3]).toEqual([
      NO_SYLLABLE,
      LETTERS,
    ]);
  });
});

describe("packSheets", () => {
  const bitmaps = [
    { w: 60, h: 10 },
    { w: 40, h: 30 },
    { w: 1, h: 5 },
    { w: 100, h: 7 },
  ];

  it("lays the bitmaps side by side, and starts a row when one doesn't fit", () => {
    expect(packSheets(bitmaps, 100, 100)).toEqual([
      {
        places: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
          { x: 0, y: 30 },
          { x: 0, y: 35 },
        ],
        height: 42,
      },
    ]);
  });

  it("starts a sheet when a row doesn't fit", () => {
    expect(packSheets(bitmaps, 100, 36)).toEqual([
      {
        places: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
          { x: 0, y: 30 },
        ],
        height: 35,
      },
      { places: [{ x: 0, y: 0 }], height: 7 },
    ]);
  });

  it("returns no sheets without bitmaps", () => {
    expect(packSheets([], 100, 100)).toEqual([]);
  });
});
