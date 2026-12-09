// Raises the loudness of a track in the browser, for the render and the preview.

import { decodeChannels, SAMPLE_RATE } from "./gapMix";
import type { LoudnessReport, LoudnessSettings } from "./loudness";
import workerUrl from "./loudness.worker.ts?worker&url";
import { startModuleWorker } from "./moduleWorker";

type LoudnessWork =
  | { type: "raise"; settings: LoudnessSettings; compensateGain: boolean }
  | { type: "amplify"; gain: number };

export type LoudnessRequest = LoudnessWork & { channels: Float32Array[]; sampleRate: number };

export interface LoudnessResponse {
  audio?: Blob;
  report?: LoudnessReport;
  error?: string;
}

export interface RaisedTrack {
  audio: Blob;
  report: LoudnessReport;
}

interface CachedTrack {
  source: Blob;
  key: string;
  result: Promise<RaisedTrack>;
}

// The preview and the render ask for the same track in turn.
let tracks: CachedTrack[] = [];
const TRACKS_KEPT = 2;

/**
 * Decode the track and run the work on it, in a worker of its own.
 */
async function run(track: Blob, work: LoudnessWork): Promise<LoudnessResponse> {
  const channels = await decodeChannels(track);
  const worker = startModuleWorker(new URL(workerUrl, import.meta.url));
  try {
    const response = await new Promise<LoudnessResponse>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<LoudnessResponse>) => resolve(data);
      worker.onerror = ({ message }) => reject(new Error(`The loudness worker failed: ${message}`));
      worker.postMessage({ ...work, channels, sampleRate: SAMPLE_RATE } satisfies LoudnessRequest);
    });
    if (response.error !== undefined) throw new Error(response.error);
    return response;
  } finally {
    worker.terminate();
  }
}

/**
 * Get the track raised to the target loudness as a WAV, or the track itself when it isn't raised.
 *
 * @param compensateGain True to turn the result back down by the gain,
 * so that it only differs from the track in the limiting.
 * False for the track as the video plays it.
 */
export function raisedTrack(
  track: Blob,
  { target, maxLimiting }: LoudnessSettings,
  compensateGain = false,
): Promise<RaisedTrack> {
  const key = JSON.stringify([target, maxLimiting, compensateGain]);
  const cached = tracks.find(({ source, key: other }) => source === track && other === key);
  if (cached) return cached.result;
  const result = run(track, {
    type: "raise",
    settings: { target, maxLimiting },
    compensateGain,
  }).then(({ audio, report }) => ({ audio: audio ?? track, report: report! }));
  const entry = { source: track, key, result };
  tracks = [entry, ...tracks].slice(0, TRACKS_KEPT);
  result.catch(() => {
    tracks = tracks.filter((other) => other !== entry);
  });
  return result;
}

/**
 * Scale the track by a gain in dB and limit its peaks, as a WAV.
 */
export async function amplifiedTrack(track: Blob, gain: number): Promise<Blob> {
  if (gain === 0) return track;
  const { audio } = await run(track, { type: "amplify", gain });
  return audio!;
}
