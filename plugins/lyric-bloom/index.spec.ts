import { describe, expect, it } from "vitest";
import { FeatureTrack, Layout, resolveOptions, Scene, SyllableKind } from "@/lib/effects";
import effect from "./index";

// A syllable sung from 4 s to 8 s, after a count-in mark from 2 s.
const SCENE = {
  syllables: [
    { kind: "countIn" as SyllableKind, start: 2, end: 4 },
    { kind: "sung" as SyllableKind, start: 4, end: 8 },
  ],
} as Scene;

type Tracks = { level: FeatureTrack | null; bands: FeatureTrack | null };

const uniforms = (
  t: number,
  { level = null, bands = null }: Partial<Tracks>,
  options: Record<string, number | string> = {},
) => {
  const prepared = effect.prepare({
    scene: SCENE,
    layout: {} as Layout,
    options: resolveOptions(effect.options, { strength: 0.5, ...options }),
    features: { level, bands },
  });
  return effect.frame(t, prepared).uniforms!;
};

/**
 * Create a track from 0 s to 10 s, with `level(t)` at time t.
 */
const levelTrack = (
  level: (t: number) => number,
  source: FeatureTrack["source"] = "vocals",
): FeatureTrack => ({
  kind: "loudness",
  source,
  rate: 10,
  width: 1,
  start: 0,
  data: Array.from({ length: 100 }, (_, i) => level(i / 10)),
});

/**
 * Create a track from 0 s to 10 s, with `level(t)` in one band and 0.5 in the others.
 */
const bandsTrack = (band: number, level: (t: number) => number): FeatureTrack => ({
  kind: "bands",
  source: "vocals",
  rate: 10,
  width: 4,
  start: 0,
  data: Array.from({ length: 100 * 4 }, (_, i) =>
    i % 4 === band ? level(Math.floor(i / 4) / 10) : 0.5,
  ),
});

// The level rises from 0.5 to 0.9 over the sung syllable.
const rising = (t: number) => 0.5 + (t - 4) / 10;

// The singing has quiet parts before and after it.
const voice = (t: number) => (t < 4 || t >= 8 ? 0.1 : rising(t));

const VOCALS = levelTrack(voice);

describe("the lyric bloom", () => {
  it("goes from its quiet light to its full light with the loudness of the singing", () => {
    const full = uniforms(7.9, { level: VOCALS }).light as number;

    expect(full).toBeCloseTo(1);
    expect(uniforms(4, { level: VOCALS }).light).toBeCloseTo(0.3);
    expect(uniforms(6, { level: VOCALS }).light).toBeGreaterThan(0.5 * full);
    expect(uniforms(6, { level: VOCALS }).light).toBeLessThan(0.8 * full);
  });

  it("keeps its quiet light while nobody sings or the song isn't playing", () => {
    expect(uniforms(2, { level: VOCALS }).light).toBeCloseTo(0.3);
    expect(uniforms(9, { level: VOCALS }).light).toBeCloseTo(0.3);
    expect(uniforms(20, { level: VOCALS }).light).toBeCloseTo(0.3);
  });

  it.each([0, 0.6, 1])("keeps a share of %s of its light at that floor", (floor) => {
    expect(uniforms(2, { level: VOCALS }, { floor }).light).toBeCloseTo(floor);
    expect(uniforms(7.9, { level: VOCALS }, { floor }).light).toBeCloseTo(1);
  });

  it("only uses the sung syllables to scale the vocals and the song", () => {
    // Louder than the singing, as a song can be between the lines.
    const loudBetween = (t: number) => (t < 4 || t >= 8 ? 1 : rising(t));

    for (const source of ["vocals", "song"] as const) {
      const level = levelTrack(loudBetween, source);
      expect(uniforms(6, { level })).toEqual(uniforms(6, { level: VOCALS }));
    }
  });

  it("uses the whole track to scale a backing track", () => {
    // The level rises throughout, so it isn't quietest at the syllable's start.
    const level = levelTrack((t) => 0.4 + t / 20, "backing");

    expect(uniforms(0, { level }).light).toBeCloseTo(0.3);
    expect(uniforms(4, { level }).light).toBeGreaterThan(0.4);
    expect(uniforms(9.9, { level }).light).toBeCloseTo(1);
  });

  it.each([
    ["bass", 0],
    ["low-mids", 1],
    ["high-mids", 2],
    ["treble", 3],
  ])("follows the %s alone", (band, channel) => {
    const bands = bandsTrack(channel, voice);
    const level = levelTrack(() => 0.8);

    for (const t of [2, 4, 6, 7.9]) {
      expect(uniforms(t, { level, bands }, { band })).toEqual(uniforms(t, { level: VOCALS }));
    }
  });

  it("uses the full scale when the singing has a constant loudness", () => {
    const level = levelTrack(() => 0.8);

    expect(uniforms(6, { level }).light).toBeCloseTo(0.3 + 0.7 * 0.8);
  });

  it("is steady while its track isn't available", () => {
    const bands = bandsTrack(0, voice);

    expect(uniforms(3, { bands })).toEqual(uniforms(6, { bands }));
    expect(uniforms(3, { bands }).light).toBeCloseTo(0.65);
    expect(uniforms(6, { level: VOCALS }, { band: "bass" }).light).toBeCloseTo(0.65);
  });

  it("has no light at a strength of 0", () => {
    expect(uniforms(7.9, { level: VOCALS }, { strength: 0 }).light).toBe(0);
  });

  it("spreads as far as its size", () => {
    expect(uniforms(5, { level: VOCALS }, { size: 12 }).radius).toBe(12);
  });
});
