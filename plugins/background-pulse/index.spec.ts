import { describe, expect, it } from "vitest";
import { FeatureTrack, Layout, resolveOptions, Scene } from "@/lib/effects";
import effect from "./index";

type Tracks = { level: FeatureTrack | null; bands: FeatureTrack | null };

const uniforms = (
  { level = null, bands = null }: Partial<Tracks>,
  options: Record<string, number | string> = {},
) => {
  const prepared = effect.prepare({
    scene: {} as Scene,
    layout: {} as Layout,
    options: resolveOptions(effect.options, options),
    features: { level, bands },
  });
  return effect.frame(1, prepared).uniforms!;
};

/**
 * Create a track that rises from 0.6 to 0.9 in one channel and stays at 0.5 in the others.
 */
const risingTrack = (kind: "loudness" | "bands", channel = 0): FeatureTrack => {
  const width = kind === "bands" ? 4 : 1;
  return {
    kind,
    source: "backing",
    rate: 10,
    width,
    start: 2,
    data: Array.from({ length: 100 * width }, (_, i) =>
      i % width === channel ? 0.6 + (0.3 * Math.floor(i / width)) / 99 : 0.5,
    ),
  };
};

const expectRisingSpan = (span: unknown) => {
  const [quiet, loud] = span as number[];
  expect(quiet).toBeCloseTo(0.63);
  expect(loud).toBeCloseTo(0.885);
};

describe("the background pulse", () => {
  it("follows the bass by default", () => {
    const { all, channel, span } = uniforms({ bands: risingTrack("bands") });

    expect([all, channel]).toEqual([0, 0]);
    expectRisingSpan(span);
  });

  it.each([
    ["bass", 0],
    ["low-mids", 1],
    ["high-mids", 2],
    ["treble", 3],
  ])("scales to the levels of the %s alone", (band, index) => {
    const tracks = { level: risingTrack("loudness"), bands: risingTrack("bands", index) };
    const { all, channel, span } = uniforms(tracks, { band });

    expect([all, channel]).toEqual([0, index]);
    expectRisingSpan(span);
  });

  it("scales to the loudness when it follows all frequencies", () => {
    // The bass never changes in these bands.
    const tracks = { level: risingTrack("loudness"), bands: risingTrack("bands", 3) };
    const { all, span } = uniforms(tracks, { band: "all" });

    expect(all).toBe(1);
    expectRisingSpan(span);
  });

  it("uses the full scale while its track isn't available, or when its level never changes", () => {
    const flat = { ...risingTrack("bands"), data: Array<number>(400).fill(0.5) };

    expect(uniforms({}).span).toEqual([0, 1]);
    expect(uniforms({ bands: flat }).span).toEqual([0, 1]);
    expect(uniforms({ level: risingTrack("loudness") }).span).toEqual([0, 1]);
    expect(uniforms({ bands: risingTrack("bands") }, { band: "all" }).span).toEqual([0, 1]);
  });
});
