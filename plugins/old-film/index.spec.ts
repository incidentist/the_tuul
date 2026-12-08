import { describe, expect, it } from "vitest";
import { Layout, resolveOptions, Scene } from "@/lib/effects";
import effect, {
  brightnessAt,
  filmFrame,
  Hair,
  hairAt,
  Scratch,
  scratchesAt,
  shakeAt,
  vignetteAt,
} from "./index";

const CANVAS = { width: 512, height: 288 };

// Ten minutes.
const FRAMES = Array.from({ length: 15 * 600 }, (_, i) => i);

function frameAt(t: number, options = {}) {
  const prepared = effect.prepare({
    scene: { canvas: CANVAS } as Scene,
    layout: { boxes: [] } as Layout,
    options: resolveOptions(effect.options, options),
    features: {},
  });
  return effect.frame(t, prepared).uniforms!;
}

/**
 * Group the scratches by the consecutive film frames that each one is visible in.
 * The scratches of the first and last frames are left out, because they may be incomplete.
 */
function scratchRuns(amount: number): Scratch[][] {
  const runs: Scratch[][] = [];
  let open: Scratch[][] = [];
  for (const frame of FRAMES) {
    open = scratchesAt(frame, amount, CANVAS).map((scratch) => {
      const run = open.find((other) => other.at(-1)!.strength === scratch.strength) ?? [];
      if (run.length === 0) runs.push(run);
      run.push(scratch);
      return run;
    });
  }
  const first = scratchesAt(FRAMES[0], amount, CANVAS).map(({ strength }) => strength);
  return runs.filter((run) => !open.includes(run) && !first.includes(run[0].strength));
}

describe("filmFrame", () => {
  it("lasts for two frames of a video with 30 frames per second", () => {
    const frames = FRAMES.slice(0, 3000).map((i) => filmFrame(i / 30));

    expect(frames).toEqual(FRAMES.slice(0, 3000).map((i) => Math.floor(i / 2)));
  });
});

describe("shakeAt", () => {
  it("moves the picture around its normal place, more up and down than sideways", () => {
    const shakes = FRAMES.map((frame) => shakeAt(frame, 1));
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    const xs = shakes.map(([x]) => x);
    const ys = shakes.map(([, y]) => y);

    expect(Math.max(...xs.map(Math.abs))).toBeLessThanOrEqual(0.52);
    expect(Math.max(...ys.map(Math.abs))).toBeLessThanOrEqual(0.82);
    expect(Math.abs(mean(xs))).toBeLessThan(0.05);
    expect(Math.abs(mean(ys))).toBeLessThan(0.05);
    expect(mean(ys.map(Math.abs))).toBeGreaterThan(mean(xs.map(Math.abs)));
  });

  it("moves the picture by less than a pixel in 1080p between film frames by default", () => {
    const amount = effect.options.unsteadiness.default;
    const ys = FRAMES.map((frame) => shakeAt(frame, amount)[1]);
    const steps = ys.slice(1).map((y, i) => Math.abs(y - ys[i]));

    expect(Math.max(...steps)).toBeLessThan(288 / 1080);
  });

  it("keeps the picture still at 0", () => {
    expect(FRAMES.every((frame) => shakeAt(frame, 0).every((distance) => distance === 0))).toBe(
      true,
    );
  });
});

describe("brightnessAt", () => {
  it("changes the brightness by up to 6%, and not at all at 0", () => {
    const brightnesses = FRAMES.map((frame) => brightnessAt(frame, 1));

    expect(Math.min(...brightnesses)).toBeGreaterThanOrEqual(0.94);
    expect(Math.max(...brightnesses)).toBeLessThanOrEqual(1.06);
    expect(Math.max(...brightnesses) - Math.min(...brightnesses)).toBeGreaterThan(0.05);
    expect(FRAMES.every((frame) => brightnessAt(frame, 0) === 1)).toBe(true);
  });
});

describe("vignetteAt", () => {
  it("changes slowly around its setting, and not at all without unsteadiness", () => {
    const vignettes = FRAMES.map((frame) => vignetteAt(frame, 0.5, 1));
    const steps = vignettes.slice(1).map((vignette, i) => Math.abs(vignette - vignettes[i]));

    expect(Math.min(...vignettes)).toBeGreaterThanOrEqual(0.35);
    expect(Math.max(...vignettes)).toBeLessThanOrEqual(0.65);
    expect(Math.max(...steps)).toBeLessThan(0.04);
    expect(FRAMES.every((frame) => vignetteAt(frame, 0.5, 0) === 0.5)).toBe(true);
  });
});

describe("scratchesAt", () => {
  it("draws thin lines that last up to half a second and drift slightly", () => {
    const runs = scratchRuns(1);

    expect(runs.length).toBeGreaterThan(200);
    for (const run of runs) {
      const xs = run.map(({ x }) => x);
      expect(run.length).toBeGreaterThanOrEqual(3);
      expect(run.length).toBeLessThanOrEqual(8);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(3);
      expect(Math.min(...xs)).toBeGreaterThan(0);
      expect(Math.max(...xs)).toBeLessThan(512);
    }
  });

  it("starts and ends a scratch partway down, and draws its full height in between", () => {
    for (const run of scratchRuns(1)) {
      expect(run[0].top).toBeGreaterThan(0);
      expect(run.at(-1)!.bottom).toBeLessThan(288);
      for (const { top, bottom } of run.slice(1, -1)) {
        expect([top, bottom]).toEqual([0, 288]);
      }
    }
  });

  it("is several seconds apart on average by default, and draws at most two at once", () => {
    const amount = effect.options.scratches.default;
    const secondsApart = 600 / scratchRuns(amount).length;

    expect(secondsApart).toBeGreaterThan(4);
    expect(secondsApart).toBeLessThan(12);
    expect(
      Math.max(...FRAMES.map((frame) => scratchesAt(frame, 1, CANVAS).length)),
    ).toBeLessThanOrEqual(2);
  });

  it("draws nothing at 0", () => {
    expect(FRAMES.flatMap((frame) => scratchesAt(frame, 0, CANVAS))).toEqual([]);
  });
});

describe("hairAt", () => {
  it("draws small hairs inside the picture or over its edge", () => {
    const hairs = FRAMES.map((frame) => hairAt(frame, 1, CANVAS)).filter(
      (hair): hair is Hair => hair !== null,
    );

    expect(hairs.length).toBeGreaterThan(1000);
    for (const { points } of hairs) {
      const xs = points.filter((_, i) => i % 2 === 0);
      const ys = points.filter((_, i) => i % 2 === 1);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(45);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(45);
      expect(Math.max(...xs) > 0 && Math.min(...xs) < 512).toBe(true);
      expect(Math.max(...ys) > 0 && Math.min(...ys) < 288).toBe(true);
    }
  });

  it("draws more hairs at a higher setting, and keeps those of a lower one", () => {
    const few = FRAMES.filter((frame) => hairAt(frame, 0.2, CANVAS));
    const many = FRAMES.filter((frame) => hairAt(frame, 0.8, CANVAS));

    expect(few.length).toBeGreaterThan(0);
    expect(many.length).toBeGreaterThan(2 * few.length);
    expect(few.every((frame) => many.includes(frame))).toBe(true);
    expect(FRAMES.some((frame) => hairAt(frame, 0, CANVAS))).toBe(false);
  });
});

describe("the effect", () => {
  it("keeps the same marks for a whole film frame", () => {
    expect(frameAt(10)).toEqual(frameAt(10 + 1 / 30));
    expect(frameAt(10)).not.toEqual(frameAt(10 + 1 / 15));
  });

  it("passes 16 points for every hair, long or short, and for no hair", () => {
    const names = Array.from({ length: 8 }, (_, i) => `hair${i}`);

    for (const frame of FRAMES.slice(0, 300)) {
      const uniforms = frameAt(frame / 15, { hairs: 1 });
      const points = names.map((name) => uniforms[name] as number[]);
      const hair = hairAt(frame, 1, CANVAS);

      expect(points.map((pair) => pair.length)).toEqual(names.map(() => 4));
      expect(uniforms.hairStrength).toBe(hair?.strength ?? 0);
      if (hair) {
        expect(points.flat().slice(0, hair.points.length)).toEqual(hair.points);
      }
    }
  });

  it("surrounds the hair with its box", () => {
    const frame = FRAMES.find((i) => hairAt(i, 1, CANVAS))!;
    const { points } = hairAt(frame, 1, CANVAS)!;
    const [x0, y0, x1, y1] = frameAt(frame / 15, { hairs: 1 }).hairBox as number[];

    for (let i = 0; i < points.length; i += 2) {
      expect(x0 <= points[i] && points[i] <= x1).toBe(true);
      expect(y0 <= points[i + 1] && points[i + 1] <= y1).toBe(true);
    }
  });
});
