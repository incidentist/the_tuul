import { describe, expect, it } from "vitest";
import { analyse, BANDS, FEATURE_RATE, fft, mixToMono } from "./audioAnalysis";

const SAMPLE_RATE = 8000;

/**
 * Create a tone with silence before and after it.
 */
function tone(hertz: number, silence: number, length: number): Float32Array {
  const samples = new Float32Array((2 * silence + length) * SAMPLE_RATE);
  for (let i = silence * SAMPLE_RATE; i < (silence + length) * SAMPLE_RATE; i++) {
    samples[i] = 0.5 * Math.sin((2 * Math.PI * hertz * i) / SAMPLE_RATE);
  }
  return samples;
}

const at = (seconds: number) => Math.round(seconds * FEATURE_RATE);

describe("fft", () => {
  it("puts a cosine's energy in its bin", () => {
    const real = Float64Array.from({ length: 16 }, (_, i) => Math.cos((2 * Math.PI * 3 * i) / 16));
    const imaginary = new Float64Array(16);
    fft(real, imaginary);
    const magnitudes = [...real].map((re, i) => Math.hypot(re, imaginary[i]));

    expect(magnitudes[3]).toBeCloseTo(8);
    expect(magnitudes[13]).toBeCloseTo(8);
    expect(magnitudes.filter((m) => m > 1e-9)).toHaveLength(2);
  });
});

describe("analyse", () => {
  it("follows the loudness with a fast attack and a slow release", () => {
    const [loudness] = analyse(tone(440, 1, 1), SAMPLE_RATE, ["loudness"]);
    const level = (seconds: number) => loudness.data[at(seconds)];

    expect(loudness).toMatchObject({ kind: "loudness", rate: FEATURE_RATE, width: 1 });
    expect(loudness.data).toHaveLength(at(3) + 1);
    expect(level(0.5)).toBe(0);
    expect(level(1.1)).toBeGreaterThan(0.9);
    expect(level(1.5)).toBeGreaterThan(0.99);
    // The release takes longer than the attack, so the level is still falling after the tone.
    expect(level(2.1)).toBeGreaterThan(0.5);
    expect(level(2.1)).toBeLessThan(0.95);
    expect(level(2.9)).toBeLessThan(0.1);
  });

  it("raises the band that a tone is in", () => {
    const [low] = analyse(tone(100, 0.5, 1), SAMPLE_RATE, ["bands"]);
    const [high] = analyse(tone(2000, 0.5, 1), SAMPLE_RATE, ["bands"]);
    const bandsAt = (data: Float32Array, seconds: number) =>
      [...data.subarray(at(seconds) * BANDS.length, (at(seconds) + 1) * BANDS.length)].map(
        (level) => Math.round(level * 100) / 100,
      );

    expect(low.width).toBe(BANDS.length);
    expect(bandsAt(low.data, 1)[0]).toBeGreaterThan(0.95);
    expect(bandsAt(high.data, 1)[2]).toBeGreaterThan(0.95);
    expect(bandsAt(low.data, 1)[2]).toBeLessThan(bandsAt(low.data, 1)[0]);
    expect(bandsAt(high.data, 1)[0]).toBeLessThan(bandsAt(high.data, 1)[2]);
  });

  it("is 0 throughout a silent track, and in a band without sound", () => {
    const silence = new Float32Array(SAMPLE_RATE);
    const hiss = silence.map((_, i) => (i % 2 ? 1e-4 : -1e-4));
    for (const samples of [silence, hiss]) {
      for (const { data } of analyse(samples, SAMPLE_RATE, ["loudness", "bands"])) {
        expect(Math.max(...data)).toBe(0);
      }
    }
    const [bands] = analyse(tone(440, 0.5, 1), SAMPLE_RATE, ["bands"]);

    expect(Math.max(...bands.data.filter((_, i) => i % BANDS.length === 3))).toBe(0);
  });

  it("gives a quiet track the same levels as a loud one", () => {
    const loud = tone(440, 1, 1);
    const quiet = loud.map((sample) => sample / 300);
    const middle = (samples: Float32Array) => {
      const [{ data }] = analyse(samples, SAMPLE_RATE, ["loudness"]);
      return data[at(1.5)];
    };

    expect(middle(quiet)).toBeGreaterThan(0.99);
    expect(middle(quiet)).toBeCloseTo(middle(loud), 3);
  });

  it("mixes the channels down to one", () => {
    expect([...mixToMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])])]).toEqual([
      0.5, 0.5,
    ]);
  });
});

describe("noisiness", () => {
  const RATE = 44_100;

  /**
   * Create a 220 Hz buzz mixed with noise.
   * `share(t)` is the share of noise at time t, from 0 to 1.
   */
  function voice(seconds: number, share: (t: number) => number, level = 0.3): Float32Array {
    let random = 1;
    return Float32Array.from({ length: seconds * RATE }, (_, i) => {
      const t = i / RATE;
      random = (random * 48_271) % 2_147_483_647;
      const noise = (random / 2_147_483_647) * 2 - 1;
      const buzz = [1, 2, 3, 4, 5].reduce(
        (sum, harmonic) => sum + Math.sin(2 * Math.PI * 220 * harmonic * t) / harmonic,
        0,
      );
      return level * (share(t) * noise + (1 - share(t)) * buzz * 0.5);
    });
  }

  function noisinessAt(samples: Float32Array, seconds: number, sampleRate = RATE): number {
    const [noisiness] = analyse(samples, sampleRate, ["noisiness"]);
    return noisiness.data[Math.round(seconds * noisiness.rate)];
  }

  it("is low for a held note and high for noise, whatever their level", () => {
    for (const level of [0.3, 0.003]) {
      expect(
        noisinessAt(
          voice(2, () => 0, level),
          1,
        ),
      ).toBeLessThan(0.05);
      expect(
        noisinessAt(
          voice(2, () => 1, level),
          1,
        ),
      ).toBeGreaterThan(0.5);
    }
  });

  it("rises with the noise in a note", () => {
    const amounts = [0, 0.5, 0.8, 1].map((share) =>
      noisinessAt(
        voice(2, () => share),
        1,
      ),
    );

    expect(amounts).toEqual([...amounts].sort((a, b) => a - b));
    expect(amounts[2] - amounts[0]).toBeGreaterThan(0.1);
  });

  it("is 0 in silence, around a sound and throughout a track", () => {
    const silent = voice(2, () => 1);
    silent.fill(0, RATE);

    expect(noisinessAt(silent, 0.4)).toBeGreaterThan(0.5);
    expect(noisinessAt(silent, 1.6)).toBe(0);
    expect(noisinessAt(new Float32Array(RATE), 0.5)).toBe(0);
  });

  it("ignores a consonant, but follows a longer noise", () => {
    const consonant = voice(3, (t) => (t > 1.4 && t < 1.6 ? 1 : 0));
    const scream = voice(3, (t) => (t > 1 && t < 2 ? 1 : 0));

    expect(noisinessAt(consonant, 1.5)).toBeLessThan(0.1);
    expect(noisinessAt(scream, 1.5)).toBeGreaterThan(0.5);
    expect(noisinessAt(scream, 0.5)).toBeLessThan(0.1);
  });

  it("measures the same at another sample rate", () => {
    const [noisiness] = analyse(tone(200, 0, 2), SAMPLE_RATE, ["noisiness"]);

    expect(noisiness).toMatchObject({ kind: "noisiness", rate: 25, width: 1 });
    expect(noisiness.data).toHaveLength(51);
    expect(noisiness.data[25]).toBeLessThan(0.05);
  });
});
