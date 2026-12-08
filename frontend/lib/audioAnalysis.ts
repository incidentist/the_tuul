// Measures loudness, frequency bands and noisiness over a whole track.

import type { FeatureKind } from "./featureTracks";

// Frames per second. The ASS backend only samples 25 times a second.
export const FEATURE_RATE = 50;

// In samples, about 46 ms at 44.1 kHz. Each frame is measured over a window centered on its time.
const WINDOW = 2048;

// The track's peak maps to 1, and this far below the peak maps to 0.
// Decibels match perceived loudness better than amplitude does.
const RANGE_DB = 40;

// A track or a band with a lower peak counts as silent, such as the vocals of an instrumental.
const SILENT_PEAK_DB = -70;

// Levels rise quickly and fall slowly, so that they follow each syllable without flickering.
const ATTACK_SECONDS = 0.03;
const RELEASE_SECONDS = 0.25;

// From the bass to the treble, in hertz.
export const BANDS: [number, number][] = [
  [20, 250],
  [250, 1000],
  [1000, 4000],
  [4000, 16000],
];

// Noisiness is slower to compute, and it is smoothed over many frames anyway.
const NOISINESS_RATE = 25;

// The audio is downsampled to this rate, at which the window is about 93 ms long.
const NOISINESS_SAMPLE_RATE = 22_050;

// The range of pitches to look for, in hertz.
const PITCH_RANGE: [number, number] = [80, 700];

// Consonants are noisy in any voice, and are mostly above this frequency, in hertz.
const NOISINESS_CUTOFF = 2000;

// A frame this far below the loudest one counts as silence.
const SILENCE_BELOW_PEAK_DB = 35;

// Noisiness is the median of this many frames, half a second, so that consonants don't count.
const NOISINESS_MEDIAN_FRAMES = 13;

export interface ComputedFeature {
  kind: FeatureKind;
  rate: number;
  width: number;
  // The first frame is at the start of the song.
  data: Float32Array;
}

export function mixToMono(channels: Float32Array[]): Float32Array {
  const mixed = new Float32Array(channels[0]?.length ?? 0);
  for (const channel of channels) {
    for (let i = 0; i < mixed.length; i++) {
      mixed[i] += channel[i] / channels.length;
    }
  }
  return mixed;
}

export function analyse(
  samples: Float32Array,
  sampleRate: number,
  kinds: FeatureKind[],
): ComputedFeature[] {
  return kinds.map((kind) => {
    switch (kind) {
      case "loudness":
        return { kind, rate: FEATURE_RATE, width: 1, data: loudness(samples, sampleRate) };
      case "bands":
        return { kind, rate: FEATURE_RATE, width: BANDS.length, data: bands(samples, sampleRate) };
      case "noisiness":
        return { kind, rate: NOISINESS_RATE, width: 1, data: noisiness(samples, sampleRate) };
    }
  });
}

function frameCount(samples: Float32Array, sampleRate: number): number {
  return Math.floor((samples.length * FEATURE_RATE) / sampleRate) + 1;
}

/**
 * Fill the window with the samples centered on a frame, padded with silence at either end.
 */
function frameWindow(
  window: Float32Array,
  samples: Float32Array,
  sampleRate: number,
  frame: number,
): Float32Array {
  window.fill(0);
  const first = Math.round((frame * sampleRate) / FEATURE_RATE) - WINDOW / 2;
  const from = Math.max(0, first);
  const until = Math.min(samples.length, first + WINDOW);
  if (until > from) {
    window.set(samples.subarray(from, until), from - first);
  }
  return window;
}

/**
 * Get each frame's RMS level, scaled to between 0 and 1 and smoothed.
 */
function loudness(samples: Float32Array, sampleRate: number): Float32Array {
  const decibels = new Float32Array(frameCount(samples, sampleRate));
  const buffer = new Float32Array(WINDOW);
  for (let frame = 0; frame < decibels.length; frame++) {
    const window = frameWindow(buffer, samples, sampleRate, frame);
    let sum = 0;
    for (const sample of window) {
      sum += sample * sample;
    }
    decibels[frame] = 10 * Math.log10(sum / WINDOW + 1e-20);
  }
  return smooth(toLevels(decibels));
}

/**
 * Get each frame's energy in each band, scaled to between 0 and 1 per band and smoothed.
 */
function bands(samples: Float32Array, sampleRate: number): Float32Array {
  const frames = frameCount(samples, sampleRate);
  const hann = Float32Array.from(
    { length: WINDOW },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
  );
  // Dividing a band's energy by this gives its mean square, which is comparable to loudness.
  const scale = (WINDOW / 2) * hann.reduce((sum, weight) => sum + weight * weight, 0);
  const binOf = (hertz: number) => Math.min(WINDOW / 2, Math.round((hertz * WINDOW) / sampleRate));
  const decibels = BANDS.map(() => new Float32Array(frames));
  const buffer = new Float32Array(WINDOW);
  const real = new Float64Array(WINDOW);
  const imaginary = new Float64Array(WINDOW);
  for (let frame = 0; frame < frames; frame++) {
    const window = frameWindow(buffer, samples, sampleRate, frame);
    for (let i = 0; i < WINDOW; i++) {
      real[i] = window[i] * hann[i];
      imaginary[i] = 0;
    }
    fft(real, imaginary);
    BANDS.forEach(([low, high], band) => {
      let energy = 0;
      for (let bin = binOf(low); bin < binOf(high); bin++) {
        energy += real[bin] * real[bin] + imaginary[bin] * imaginary[bin];
      }
      decibels[band][frame] = 10 * Math.log10(energy / scale + 1e-20);
    });
  }
  const perBand = decibels.map((band) => smooth(toLevels(band)));
  const data = new Float32Array(frames * BANDS.length);
  perBand.forEach((band, b) =>
    band.forEach((level, frame) => (data[frame * BANDS.length + b] = level)),
  );
  return data;
}

/**
 * Average every `factor` samples into one.
 */
function decimate(samples: Float32Array, factor: number): Float32Array {
  if (factor === 1) {
    return samples;
  }
  const result = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < result.length; i++) {
    let sum = 0;
    for (let j = 0; j < factor; j++) {
      sum += samples[i * factor + j];
    }
    result[i] = sum / factor;
  }
  return result;
}

/**
 * Get how far each frame is from a pure tone, from 0 to 1.
 * A voice that holds a pitch repeats itself each period, so its autocorrelation has a peak there.
 * The noise of a shout lowers that peak.
 */
function noisiness(samples: Float32Array, sampleRate: number): Float32Array {
  const factor = Math.max(1, Math.round(sampleRate / NOISINESS_SAMPLE_RATE));
  const signal = decimate(samples, factor);
  const rate = sampleRate / factor;
  const frames = Math.floor((signal.length * NOISINESS_RATE) / rate) + 1;
  const hann = Float64Array.from(
    { length: WINDOW },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
  );
  // The transform is twice as long as the window, so that the autocorrelation doesn't wrap around.
  const size = WINDOW * 2;
  const real = new Float64Array(size);
  const imaginary = new Float64Array(size);
  const powerSpectrum = () => {
    fft(real, imaginary);
    for (let bin = 0; bin < size; bin++) {
      real[bin] = real[bin] * real[bin] + imaginary[bin] * imaginary[bin];
      imaginary[bin] = 0;
    }
  };
  // Each frame's autocorrelation is divided by the window's own.
  real.fill(0);
  real.set(hann);
  imaginary.fill(0);
  powerSpectrum();
  fft(real, imaginary);
  const windowPeak = real[0];
  const windowAutocorrelation = Float64Array.from(real, (value) => value / windowPeak);
  const lowPass = Float64Array.from({ length: size }, (_, bin) => {
    const hertz = (Math.min(bin, size - bin) * rate) / size;
    return 1 / (1 + (hertz / NOISINESS_CUTOFF) ** 8) ** 2;
  });
  const [shortest, longest] = [
    Math.floor(rate / PITCH_RANGE[1]),
    Math.floor(rate / PITCH_RANGE[0]),
  ];
  const decibels = new Float32Array(frames);
  const result = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    const first = Math.round((frame * rate) / NOISINESS_RATE) - WINDOW / 2;
    real.fill(0);
    imaginary.fill(0);
    let energy = 0;
    for (let i = Math.max(0, -first); i < WINDOW && first + i < signal.length; i++) {
      real[i] = signal[first + i] * hann[i];
      energy += real[i] * real[i];
    }
    decibels[frame] = 10 * Math.log10(energy + 1e-20);
    powerSpectrum();
    for (let bin = 0; bin < size; bin++) {
      real[bin] *= lowPass[bin];
    }
    // The spectrum is real and even, so a forward transform is the same as an inverse one.
    fft(real, imaginary);
    let harmonicity = 0;
    for (let lag = shortest; lag < longest; lag++) {
      harmonicity = Math.max(
        harmonicity,
        real[lag] / (real[0] * windowAutocorrelation[lag] + 1e-20),
      );
    }
    result[frame] = energy > 0 ? 1 - Math.min(1, harmonicity) : 0;
  }
  const loudest = decibels.reduce((max, db) => Math.max(max, db), -Infinity);
  return medianFilter(
    result.map((value, frame) => (decibels[frame] > loudest - SILENCE_BELOW_PEAK_DB ? value : 0)),
    NOISINESS_MEDIAN_FRAMES,
  );
}

/**
 * Replace each value with the median of the values around it.
 */
function medianFilter(values: Float32Array, length: number): Float32Array {
  const before = length >> 1;
  return values.map((_, i) => {
    const around = values.slice(Math.max(0, i - before), i + before + 1).sort();
    return around[around.length >> 1];
  });
}

/**
 * Scale decibels to between 0 and 1, where 1 is the loudest frame and 0 is RANGE_DB below it.
 * A silent track is 0 throughout.
 */
function toLevels(decibels: Float32Array): Float32Array {
  const peak = decibels.reduce((max, db) => Math.max(max, db), -Infinity);
  if (peak < SILENT_PEAK_DB) {
    return new Float32Array(decibels.length);
  }
  return decibels.map((db) => Math.min(1, Math.max(0, (db - peak + RANGE_DB) / RANGE_DB)));
}

/**
 * Smooth the levels with a fast attack and a slow release.
 */
function smooth(levels: Float32Array): Float32Array {
  const attack = Math.exp(-1 / (FEATURE_RATE * ATTACK_SECONDS));
  const release = Math.exp(-1 / (FEATURE_RATE * RELEASE_SECONDS));
  let level = 0;
  return levels.map((target) => {
    level = target + (level - target) * (target > level ? attack : release);
    return level;
  });
}

// The twiddle factors by transform length.
const twiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>();

/**
 * Run an in-place radix-2 Fourier transform. The length must be a power of two.
 */
export function fft(real: Float64Array, imaginary: Float64Array): void {
  const n = real.length;
  let table = twiddles.get(n);
  if (!table) {
    const angle = (k: number) => (-2 * Math.PI * k) / n;
    table = {
      cos: Float64Array.from({ length: n / 2 }, (_, k) => Math.cos(angle(k))),
      sin: Float64Array.from({ length: n / 2 }, (_, k) => Math.sin(angle(k))),
    };
    twiddles.set(n, table);
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const cos = table.cos[k * stride];
        const sin = table.sin[k * stride];
        const a = start + k;
        const b = a + size / 2;
        const re = real[b] * cos - imaginary[b] * sin;
        const im = real[b] * sin + imaginary[b] * cos;
        real[b] = real[a] - re;
        imaginary[b] = imaginary[a] - im;
        real[a] += re;
        imaginary[a] += im;
      }
    }
  }
}
