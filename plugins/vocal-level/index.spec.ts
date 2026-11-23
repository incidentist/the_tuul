import { describe, expect, it } from "vitest";
import { FeatureTrack, Layout, resolveOptions, Scene } from "@/lib/effects";
import meter from "./index";

const SCENE = {} as Scene;
const LAYOUT: Layout = { boxes: [] };

const track = (kind: FeatureTrack["kind"], width: number, data: number[]): FeatureTrack => ({
  kind,
  source: "song",
  rate: 10,
  width,
  start: 1,
  data: Float32Array.from(data),
});

describe("the vocal level meter", () => {
  it("grows a circle with the loudness, and one per band", () => {
    const prepared = meter.prepare({
      scene: SCENE,
      layout: LAYOUT,
      options: resolveOptions(meter.options),
      features: { level: track("loudness", 1, [0, 1]), bands: track("bands", 2, [0, 1, 1, 0]) },
    });
    const radii = (t: number) =>
      Object.fromEntries((meter.frame(t, prepared).overlay ?? []).map((c) => [c.key, c.radius]));

    expect(radii(1)).toEqual({ level: 1, band0: 0.5, band1: 5 });
    expect(radii(1.1)).toEqual({ level: 14, band0: 5, band1: 0.5 });
    expect(radii(1.05).level).toBeCloseTo(7.5);
  });

  it("draws nothing for a feature that isn't available", () => {
    const prepared = meter.prepare({
      scene: SCENE,
      layout: LAYOUT,
      options: resolveOptions(meter.options),
      features: { level: null, bands: null },
    });

    expect(meter.frame(1, prepared).overlay).toEqual([]);
  });
});
