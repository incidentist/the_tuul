import { describe, expect, it } from "vitest";
import { measureLoudness, raise, scaleBy } from "./loudness";

const RATE = 44100;
const CEILING = 10 ** (-1.5 / 20);

/**
 * Generate a 1 kHz sine, with one part per [level in dBFS, seconds].
 */
function tone(parts: [number, number][], sampleRate = RATE): Float32Array {
  const samples = parts.flatMap(([level, seconds]) =>
    Array.from(
      { length: seconds * sampleRate },
      (_, i) => 10 ** (level / 20) * Math.sin((2 * Math.PI * 1000 * i) / sampleRate),
    ),
  );
  return Float32Array.from(samples);
}

function stereo(samples: Float32Array): Float32Array[] {
  return [samples, Float32Array.from(samples)];
}

/**
 * Generate a quiet tone with a hit of 50 ms that peaks at `peak` dBFS.
 */
function toneWithHit(level: number, peak: number): Float32Array[] {
  return stereo(
    tone([
      [level, 5],
      [peak, 0.05],
      [level, 5],
    ]),
  );
}

function peak(channels: Float32Array[]): number {
  return channels.reduce(
    (highest, samples) => samples.reduce((max, x) => Math.max(max, Math.abs(x)), highest),
    0,
  );
}

describe("measureLoudness", () => {
  it.each([44100, 48000])("reads a stereo tone at %i Hz as its level", (rate) => {
    expect(measureLoudness(stereo(tone([[-23, 5]], rate)), rate)).toBeCloseTo(-23, 1);
  });

  it("leaves out passages far below the rest", () => {
    const channels = stereo(
      tone([
        [-36, 10],
        [-23, 20],
        [-36, 10],
      ]),
    );

    // The blocks across a change of level still count.
    expect(Math.abs(measureLoudness(channels, RATE) + 23)).toBeLessThan(0.1);
  });

  it("reads a mono track as loud as its copy on both channels", () => {
    const samples = tone([[-23, 5]]);

    expect(measureLoudness([samples], RATE)).toBeCloseTo(measureLoudness(stereo(samples), RATE));
  });

  it("reads silence as -Infinity", () => {
    expect(measureLoudness(stereo(new Float32Array(5 * RATE)), RATE)).toBe(-Infinity);
  });
});

describe("raise", () => {
  it("raises a track with enough headroom to the target, without limiting it", () => {
    const channels = stereo(tone([[-33, 5]]));

    const report = raise(channels, RATE, { target: -14, maxLimiting: 6 });

    expect(report.gain).toBeCloseTo(19, 1);
    expect(report.after).toBeCloseTo(-14, 1);
    expect(report).toMatchObject({ limiting: 0, heldBack: false });
  });

  it("leaves a track that is loud enough as it is", () => {
    const channels = stereo(tone([[-9, 5]]));
    const before = Float32Array.from(channels[0]);

    const report = raise(channels, RATE, { target: -14, maxLimiting: 6 });

    expect(report).toMatchObject({ gain: 0, limiting: 0, heldBack: false });
    expect(channels[0]).toEqual(before);
  });

  it("limits the peaks by no more than the maximum, which holds the gain back", () => {
    const channels = toneWithHit(-30, 0);

    const report = raise(channels, RATE, { target: -14, maxLimiting: 6 });

    // The peak is at 0 dBFS, 1.5 dB over the ceiling before any gain.
    expect(report.gain).toBeCloseTo(4.5, 2);
    expect(report.limiting).toBeCloseTo(6, 2);
    expect(report.heldBack).toBe(true);
    expect(peak(channels)).toBeLessThanOrEqual(CEILING + 1e-6);
  });

  it("only uses the headroom when no limiting is allowed", () => {
    const channels = toneWithHit(-30, -8);

    const report = raise(channels, RATE, { target: -14, maxLimiting: 0 });

    expect(report.gain).toBeCloseTo(6.5, 2);
    expect(report.limiting).toBeCloseTo(0, 2);
    expect(report.heldBack).toBe(true);
  });

  it("leaves a track whose peaks leave no room as it is, and says it was held back", () => {
    const report = raise(toneWithHit(-30, 0), RATE, { target: -14, maxLimiting: 0 });

    expect(report).toMatchObject({ gain: 0, limiting: 0, heldBack: true });
  });

  it("only differs from the track in the limiting once its gain is taken back", () => {
    const channels = toneWithHit(-30, 0);
    const before = channels.map((samples) => Float32Array.from(samples));

    const { gain } = raise(channels, RATE, { target: -14, maxLimiting: 6 });
    scaleBy(channels, -gain);

    expect(channels[0][RATE]).toBeCloseTo(before[0][RATE], 5);
    expect(20 * Math.log10(peak(before) / peak(channels))).toBeCloseTo(6, 1);
  });

  it("leaves silence as it is", () => {
    const report = raise(stereo(new Float32Array(5 * RATE)), RATE, {
      target: -14,
      maxLimiting: 6,
    });

    expect(report).toMatchObject({ gain: 0, heldBack: false });
  });
});
