import { describe, expect, it } from "vitest";
import { Box, Layout, resolveOptions, Scene, SceneLine } from "@/lib/effects";
import effect, { leavingLines } from "./index";

type Line = Pick<SceneLine, "shownFrom" | "shownUntil" | "fadeOut"> & { box: Box | null };

const box = (y0: number, y1 = y0 + 20): Box => ({ x0: 100, y0, x1: 300, y1 });

// Two lines that leave together at 10 s, and the line that takes the first one's place.
const TOP: Line = { shownFrom: 2, shownUntil: 10.15, fadeOut: 0.15, box: box(60) };
const BOTTOM: Line = { ...TOP, box: box(100) };
const NEXT: Line = { shownFrom: 10.15, shownUntil: 20, fadeOut: 0, box: box(62) };

function scene(lines: Line[]): [Scene, Layout] {
  return [
    {
      lines: lines.map(({ shownFrom, shownUntil, fadeOut }, i) => ({
        shownFrom,
        shownUntil,
        fadeOut,
        rows: [{ top: 0, syllables: [i] }],
      })),
    } as Scene,
    { boxes: lines.map((line) => line.box) },
  ];
}

function frameAt(t: number, lines: Line[], options = {}) {
  const [s, layout] = scene(lines);
  const prepared = effect.prepare({
    scene: s,
    layout,
    options: resolveOptions(effect.options, { duration: 1, ...options }),
    features: {},
  });
  const { uniforms, sprites } = effect.frame(t, prepared);
  return { uniforms: uniforms!, hidden: sprites!.map(({ syllable }) => syllable) };
}

describe("leavingLines", () => {
  it("start when the line's fade-out would, and last for the duration", () => {
    const [line] = leavingLines(...scene([TOP]), 1);

    expect(line.start).toBeCloseTo(10);
    expect(line.end).toBeCloseTo(11);
    expect(line.isReplaced).toBe(false);
  });

  it("leave out lines that draw nothing", () => {
    expect(leavingLines(...scene([{ ...TOP, box: null }]), 1)).toEqual([]);
  });

  it("are read from boxes that meet halfway when they leave at the same time", () => {
    const [top, bottom] = leavingLines(...scene([TOP, BOTTOM]), 1);
    const close: Line = { ...TOP, box: box(84) };
    const [first, second] = leavingLines(...scene([TOP, close]), 1);

    expect([top.box.y0, top.box.y1]).toEqual([50, 90]);
    expect([bottom.box.y0, bottom.box.y1]).toEqual([90, 130]);
    expect(first.box.y1).toBe(82);
    expect(second.box.y0).toBe(82);
  });

  it("end when another line at the same height leaves", () => {
    const soon: Line = { ...NEXT, shownUntil: 10.6 };
    const [first, , other] = leavingLines(...scene([TOP, BOTTOM, soon]), 1);

    expect(first.end).toBeCloseTo(10.6);
    expect(other.end).toBeCloseTo(11.6);
  });

  it("know whether another line appears in the same place before the end", () => {
    const tall: Line = { ...TOP, box: box(50, 90) };
    const late: Line = { ...NEXT, shownFrom: 15 };

    expect(leavingLines(...scene([tall, NEXT]), 1).map((line) => line.isReplaced)).toEqual([
      true,
      false,
    ]);
    expect(leavingLines(...scene([TOP, late]), 1)[0].isReplaced).toBe(false);
    expect(leavingLines(...scene([BOTTOM, NEXT]), 1)[0].isReplaced).toBe(false);
  });
});

describe("the effect", () => {
  it("draws the lines that are leaving", () => {
    expect(frameAt(9.9, [TOP, BOTTOM]).uniforms.count).toBe(0);
    expect(frameAt(10.5, [TOP, BOTTOM]).uniforms.count).toBe(2);
    expect(frameAt(11.1, [TOP, BOTTOM]).uniforms.count).toBe(0);
    expect((frameAt(10.5, [TOP]).uniforms.life0 as number[])[0]).toBeCloseTo(0.5);
  });

  it("starts early enough for times rounded to the centisecond", () => {
    const { uniforms } = frameAt(9.995, [TOP]);

    expect(uniforms.count).toBe(1);
    expect((uniforms.life0 as number[])[0]).toBe(0);
  });

  it("hides the lines that are gone, until the app stops drawing them", () => {
    expect(frameAt(10.5, [TOP, BOTTOM]).hidden).toEqual([]);
    expect(frameAt(11.5, [TOP, BOTTOM]).hidden).toEqual([0, 1]);
    expect(frameAt(10 + effect.exitTime!, [TOP, BOTTOM]).hidden).toEqual([0, 1]);
    expect(frameAt(10.1 + effect.exitTime!, [TOP, BOTTOM]).hidden).toEqual([]);
  });

  it("sweeps from left to right, faster when another line takes the place", () => {
    const sweepOf = (lines: Line[], order: string) =>
      (frameAt(10.5, lines, { order }).uniforms.life0 as number[])[2];

    expect(sweepOf([TOP], "together")).toBe(0);
    expect(sweepOf([TOP], "sweep")).toBeGreaterThan(sweepOf([TOP, NEXT], "sweep"));
    expect(sweepOf([TOP, NEXT], "sweep")).toBeGreaterThan(0);
  });

  it("draws at most 12 lines, and hides the others", () => {
    const many = Array.from({ length: 14 }, (_, i): Line => ({
      ...TOP,
      box: box(i * 20, i * 20 + 15),
    }));
    const { uniforms, hidden } = frameAt(10.5, many);

    expect(uniforms.count).toBe(12);
    expect(hidden).toHaveLength(2);
  });
});
