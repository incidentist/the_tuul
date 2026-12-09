import { describe, expect, it } from "vitest";
import { Box, Layout, resolveOptions, Scene, SceneLine, SyllableKind } from "@/lib/effects";
import effect, { fadingLines } from "./index";

// A line with a single syllable.
type Line = Pick<SceneLine, "shownFrom" | "shownUntil" | "fadeIn" | "fadeOut"> & {
  box: Box | null;
  kind: SyllableKind;
  start: number;
  end: number;
};

const box = (y0: number): Box => ({ x0: 100, y0, x1: 300, y1: y0 + 20 });

// It is sung until its fade-out starts at 10 s.
const LINE: Line = {
  shownFrom: 2,
  shownUntil: 10.15,
  fadeIn: 0.15,
  fadeOut: 0.15,
  box: box(60),
  kind: "sung",
  start: 8,
  end: 10,
};

function scene(lines: Line[]): [Scene, Layout] {
  return [
    {
      lines: lines.map(({ shownFrom, shownUntil, fadeIn, fadeOut }, i) => ({
        shownFrom,
        shownUntil,
        fadeIn,
        fadeOut,
        rows: [{ top: 0, syllables: [i] }],
      })),
      syllables: lines.map(({ kind, start, end }) => ({ kind, start, end })),
    } as Scene,
    { boxes: lines.map((line) => line.box) },
  ];
}

const fade = (lines: Line[]) => fadingLines(...scene(lines), 0.5, 0.5);

function frameAt(t: number, lines: Line[]) {
  const [s, layout] = scene(lines);
  const prepared = effect.prepare({
    scene: s,
    layout,
    options: resolveOptions(effect.options, { delay: 0.5, duration: 0.5 }),
    features: {},
  });
  const { uniforms, sprites } = effect.frame(t, prepared);
  return { uniforms: uniforms!, hidden: sprites!.map(({ syllable }) => syllable) };
}

describe("fadingLines", () => {
  it("end when the last letter swept before the fade-out has faded", () => {
    const [line] = fade([LINE]);

    expect(line.exitStart).toBeCloseTo(10);
    expect(line.end).toBeCloseTo(11);
    expect(line.cut).toEqual({ start: line.end, length: 0 });
    expect(line.leftAt).toBeCloseTo(13);
  });

  it("end with the fade-out when nothing was swept before it", () => {
    const late: Line = { ...LINE, start: 10.05, end: 11 };
    const title: Line = { ...LINE, kind: "title" };

    expect(fade([late])[0].end).toBeCloseTo(10.15);
    expect(fade([title])[0].end).toBeCloseTo(10.15);
  });

  it("end when another line in the same place has faded in", () => {
    const next: Line = { ...LINE, shownFrom: 10.3, shownUntil: 20, box: box(62) };
    const below: Line = { ...next, box: box(100) };
    const [line] = fade([LINE, next]);

    expect(line.cut.start).toBeCloseTo(10.3);
    expect(line.cut.length).toBeCloseTo(0.15);
    expect(line.end).toBeCloseTo(10.45);
    expect(fade([LINE, below])[0].end).toBeCloseTo(11);
  });

  it("round the times like the timecodes", () => {
    const [line] = fade([{ ...LINE, shownFrom: 2.004, shownUntil: 10.156 }]);

    expect(line.shownFrom).toBe(2);
    expect(line.shownUntil).toBe(10.16);
  });

  it("leave out lines that draw nothing", () => {
    expect(fade([{ ...LINE, box: null }])).toEqual([]);
  });
});

describe("the effect", () => {
  it("fades the lines that are shown, then the ones that are leaving", () => {
    const counts = (t: number) => {
      const { uniforms } = frameAt(t, [LINE]);
      return [uniforms.count, uniforms.leavingCount];
    };

    expect(counts(1)).toEqual([0, 0]);
    expect(counts(9)).toEqual([1, 0]);
    expect(counts(10.1)).toEqual([1, 1]);
    expect(counts(10.5)).toEqual([0, 1]);
    expect(counts(11.1)).toEqual([0, 0]);
  });

  it("hides the lines that are gone, until libass stops drawing them", () => {
    expect(frameAt(10.5, [LINE]).hidden).toEqual([]);
    expect(frameAt(11.5, [LINE]).hidden).toEqual([0]);
    expect(frameAt(13, [LINE]).hidden).toEqual([]);
  });

  it("fades at most 16 lines, the shown ones first, and hides the others", () => {
    const shown = Array.from({ length: 14 }, (): Line => ({ ...LINE, shownUntil: 20 }));
    const leaving = Array.from({ length: 4 }, (): Line => LINE);
    const { uniforms, hidden } = frameAt(10.5, [...shown, ...leaving]);

    expect([uniforms.count, uniforms.leavingCount]).toEqual([14, 2]);
    expect(hidden).toEqual([16, 17]);
  });
});
