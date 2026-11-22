import { describe, expect, it } from "vitest";
import {
  featureAt,
  featureSpan,
  FeatureTrack,
  featureValues,
  positionInSpan,
} from "./featureTracks";

// Two bands at 10 frames a second, from 2 s of video time.
const TRACK: FeatureTrack = {
  kind: "bands",
  source: "backing",
  rate: 10,
  width: 2,
  start: 2,
  data: Float32Array.from([0, 1, 0.5, 0.8, 1, 0.6]),
};

describe("featureAt", () => {
  it("interpolates between two frames", () => {
    expect(featureAt(TRACK, 2)).toBe(0);
    expect(featureAt(TRACK, 2.1, 1)).toBeCloseTo(0.8);
    expect(featureAt(TRACK, 2.05)).toBeCloseTo(0.25);
    expect(featureAt(TRACK, 2.15, 1)).toBeCloseTo(0.7);
  });

  it("holds the last frame for a frame, and is 0 outside the track", () => {
    expect(featureAt(TRACK, 1.9)).toBe(0);
    expect(featureAt(TRACK, 2.2)).toBeCloseTo(1);
    expect(featureAt(TRACK, 2.25)).toBeCloseTo(1);
    expect(featureAt(TRACK, 2.35)).toBe(0);
  });
});

describe("featureValues", () => {
  it("lists the values of the frames between two times", () => {
    expect(featureValues(TRACK, 2.05, 2.3)).toEqual([0.5, 1]);
    expect(featureValues(TRACK, 0, 2.15, 1).map((v) => Math.round(v * 10) / 10)).toEqual([1, 0.8]);
  });
});

describe("featureSpan", () => {
  it("leaves out silence, the quietest tenth and the loudest twentieth", () => {
    const heard = Array.from({ length: 101 }, (_, i) => 0.5 + i / 250);
    const span = featureSpan([...Array<number>(500).fill(0.1), ...heard])!;

    expect(span.quiet).toBeCloseTo(0.54);
    expect(span.loud).toBeCloseTo(0.88);
    expect(positionInSpan(0.71, span)).toBeCloseTo(0.5);
    expect([positionInSpan(0.1, span), positionInSpan(1, span)]).toEqual([0, 1]);
  });

  it("returns null for silence and for values that are all the same", () => {
    expect(featureSpan([])).toBeNull();
    expect(featureSpan([0.1, 0.2])).toBeNull();
    expect(featureSpan([0.6, 0.6])).toBeNull();
  });
});
