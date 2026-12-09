// Raises a quiet track to a target loudness.
// The peaks that the gain pushes past a ceiling are limited.
// Loudness is measured as in ITU-R BS.1770-4.

import { limitPeaks } from "./gapRestore";

// AAC encoding raises some peaks again, so the ceiling leaves room for that under full scale.
const CEILING_DB = -1.5;
// A smaller gain is inaudible.
const MIN_GAIN_DB = 0.1;

const HOP_SECONDS = 0.1;
const BLOCK_HOPS = 4;
const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;

export interface LoudnessSettings {
  // In LUFS.
  target: number;
  // How far the limiter may turn a peak down, in dB.
  maxLimiting: number;
}

export interface LoudnessReport {
  // In LUFS. A silent track measures -Infinity.
  before: number;
  after: number;
  // In dB.
  gain: number;
  // How far the limiter turns the highest peak down, in dB.
  limiting: number;
  // True when the maximum limiting keeps the gain below what the target asks for.
  // False when the track reaches the target, and for a silent track.
  heldBack: boolean;
}

interface Biquad {
  b: [number, number, number];
  a: [number, number];
}

/**
 * Get the K-weighting filters: a shelf that raises the highs, then a high-pass.
 */
function kWeighting(sampleRate: number): [Biquad, Biquad] {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  const shelfQ = 0.7071752369554196;
  const highGain = 10 ** (3.999843853973347 / 20);
  const bandGain = highGain ** 0.4996667741545416;
  const shelfScale = 1 + shelf / shelfQ + shelf * shelf;
  const pass = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  const passQ = 0.5003270373238773;
  const passScale = 1 + pass / passQ + pass * pass;
  return [
    {
      b: [
        (highGain + (bandGain * shelf) / shelfQ + shelf * shelf) / shelfScale,
        (2 * (shelf * shelf - highGain)) / shelfScale,
        (highGain - (bandGain * shelf) / shelfQ + shelf * shelf) / shelfScale,
      ],
      a: [
        (2 * (shelf * shelf - 1)) / shelfScale,
        (1 - shelf / shelfQ + shelf * shelf) / shelfScale,
      ],
    },
    {
      b: [1, -2, 1],
      a: [(2 * (pass * pass - 1)) / passScale, (1 - pass / passQ + pass * pass) / passScale],
    },
  ];
}

/**
 * Add the K-weighted energy of each hop to `energy`.
 */
function addWeightedEnergy(
  samples: Float32Array,
  [shelf, pass]: [Biquad, Biquad],
  hop: number,
  energy: Float64Array,
): void {
  const [sb0, sb1, sb2] = shelf.b;
  const [sa1, sa2] = shelf.a;
  const [pb0, pb1, pb2] = pass.b;
  const [pa1, pa2] = pass.a;
  let s1 = 0;
  let s2 = 0;
  let p1 = 0;
  let p2 = 0;
  for (let h = 0; h < energy.length; h++) {
    let sum = 0;
    for (let i = h * hop; i < (h + 1) * hop; i++) {
      const s0 = samples[i] - sa1 * s1 - sa2 * s2;
      const shelved = sb0 * s0 + sb1 * s1 + sb2 * s2;
      s2 = s1;
      s1 = s0;
      const p0 = shelved - pa1 * p1 - pa2 * p2;
      const weighted = pb0 * p0 + pb1 * p1 + pb2 * p2;
      p2 = p1;
      p1 = p0;
      sum += weighted * weighted;
    }
    energy[h] += sum;
  }
}

function lufs(energy: number): number {
  return -0.691 + 10 * Math.log10(energy);
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Measure the integrated loudness, in LUFS.
 */
export function measureLoudness(channels: Float32Array[], sampleRate: number): number {
  const hop = Math.round(HOP_SECONDS * sampleRate);
  const energy = new Float64Array(Math.floor((channels[0]?.length ?? 0) / hop));
  const filters = kWeighting(sampleRate);
  channels.forEach((samples) => addWeightedEnergy(samples, filters, hop, energy));
  // A mono track plays on both speakers.
  const copies = channels.length === 1 ? 2 : 1;
  const blocks: number[] = [];
  for (let h = 0; h + BLOCK_HOPS <= energy.length; h++) {
    const sum = energy.subarray(h, h + BLOCK_HOPS).reduce((total, value) => total + value, 0);
    blocks.push((copies * sum) / (BLOCK_HOPS * hop));
  }
  const audible = blocks.filter((block) => lufs(block) > ABSOLUTE_GATE_LUFS);
  if (audible.length === 0) return -Infinity;
  const gate = lufs(mean(audible)) + RELATIVE_GATE_LU;
  return lufs(mean(audible.filter((block) => lufs(block) > gate)));
}

/**
 * Get the level of the highest sample, in dBFS.
 */
function peakLevel(channels: Float32Array[]): number {
  let peak = 0;
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      peak = Math.max(peak, Math.abs(samples[i]));
    }
  }
  return 20 * Math.log10(peak);
}

/**
 * Scale the channels in place by a gain in dB.
 */
export function scaleBy(channels: Float32Array[], gain: number): void {
  const factor = 10 ** (gain / 20);
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) samples[i] *= factor;
  }
}

/**
 * Scale the channels in place by a gain in dB, and limit their peaks.
 */
export function amplify(channels: Float32Array[], sampleRate: number, gain: number): void {
  scaleBy(channels, gain);
  limitPeaks(channels, sampleRate, 10 ** (CEILING_DB / 20));
}

/**
 * Raise the channels in place towards the target, as far as the maximum limiting allows.
 * A track that can't be raised is left as it is.
 */
export function raise(
  channels: Float32Array[],
  sampleRate: number,
  { target, maxLimiting }: LoudnessSettings,
): LoudnessReport {
  const before = measureLoudness(channels, sampleRate);
  if (!Number.isFinite(before)) {
    return { before, after: before, gain: 0, limiting: 0, heldBack: false };
  }
  const peak = peakLevel(channels);
  const wanted = target - before;
  const allowed = Math.max(0, CEILING_DB - peak + maxLimiting);
  const gain = Math.min(wanted, allowed);
  const heldBack = wanted > allowed + MIN_GAIN_DB;
  if (gain < MIN_GAIN_DB) {
    return { before, after: before, gain: 0, limiting: 0, heldBack };
  }
  amplify(channels, sampleRate, gain);
  return {
    before,
    after: measureLoudness(channels, sampleRate),
    gain,
    limiting: Math.max(0, peak + gain - CEILING_DB),
    heldBack,
  };
}
