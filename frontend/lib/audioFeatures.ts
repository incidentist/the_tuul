// Computes the audio features that plugins ask for, once for each track and kind.

import { ComputedFeature, mixToMono } from "./audioAnalysis";
import type { FeatureKind } from "./featureTracks";
import { startModuleWorker } from "./moduleWorker";
import workerUrl from "./audioFeatures.worker.ts?worker&url";

// The separator writes its stems at this rate, so they are decoded without resampling.
const SAMPLE_RATE = 44100;

export interface AudioFeaturesRequest {
  id: number;
  samples: Float32Array;
  sampleRate: number;
  kinds: FeatureKind[];
}

export interface AudioFeaturesResponse {
  id: number;
  features?: ComputedFeature[];
  error?: string;
}

let worker: Worker | null = null;
let lastRequestId = 0;
const pending = new Map<
  number,
  { resolve: (features: ComputedFeature[]) => void; reject: (error: Error) => void }
>();

// A track's features are dropped with the track, such as when separation runs again.
const computed = new WeakMap<Blob, Map<FeatureKind, Promise<ComputedFeature>>>();

/**
 * Analyse the samples in a worker, which is started on first use.
 */
function analyseInWorker(samples: Float32Array, kinds: FeatureKind[]): Promise<ComputedFeature[]> {
  if (!worker) {
    worker = startModuleWorker(new URL(workerUrl, import.meta.url));
    worker.onmessage = ({ data }: MessageEvent<AudioFeaturesResponse>) => {
      const call = pending.get(data.id);
      pending.delete(data.id);
      if (data.features) call?.resolve(data.features);
      else call?.reject(new Error(data.error));
    };
    worker.onerror = (event) => {
      worker?.terminate();
      worker = null;
      const error = new Error(`The audio features worker failed: ${event.message}`);
      pending.forEach((call) => call.reject(error));
      pending.clear();
    };
  }
  const id = ++lastRequestId;
  const result = new Promise<ComputedFeature[]>((resolve, reject) =>
    pending.set(id, { resolve, reject }),
  );
  const request: AudioFeaturesRequest = { id, samples, sampleRate: SAMPLE_RATE, kinds };
  worker.postMessage(request, [samples.buffer]);
  return result;
}

async function decodeToMono(track: Blob): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await context.decodeAudioData(await track.arrayBuffer());
  return mixToMono(
    Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)),
  );
}

/**
 * Compute a track's features. Features requested together share one decode of the track.
 */
export function audioFeatures(track: Blob, kinds: FeatureKind[]): Promise<ComputedFeature>[] {
  let byKind = computed.get(track);
  if (!byKind) {
    byKind = new Map();
    computed.set(track, byKind);
  }
  const missing = [...new Set(kinds)].filter((kind) => !byKind.has(kind));
  if (missing.length > 0) {
    const started = performance.now();
    const analysed = decodeToMono(track)
      .then((samples) => analyseInWorker(samples, missing))
      .then((features) => {
        const seconds = features[0].data.length / features[0].width / features[0].rate;
        const milliseconds = Math.round(performance.now() - started);
        console.info(`Audio features: ${missing.join(", ")} of ${seconds} s in ${milliseconds} ms`);
        return features;
      });
    missing.forEach((kind, i) => {
      const feature = analysed.then((features) => features[i]);
      byKind.set(kind, feature);
      // A failed analysis is dropped, so that it can be tried again.
      feature.catch(() => byKind.get(kind) === feature && byKind.delete(kind));
    });
  }
  return kinds.map((kind) => byKind.get(kind)!);
}
