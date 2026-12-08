// Computes audio features off the main thread.
// Workers can't decode audio, so the page decodes each track and sends its samples.

import { analyse } from "./audioAnalysis";
import type { AudioFeaturesRequest, AudioFeaturesResponse } from "./audioFeatures";

self.onmessage = ({ data }: MessageEvent<AudioFeaturesRequest>) => {
  try {
    const features = analyse(data.samples, data.sampleRate, data.kinds);
    const response: AudioFeaturesResponse = { id: data.id, features };
    self.postMessage(response, { transfer: features.map((feature) => feature.data.buffer) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) } satisfies AudioFeaturesResponse);
  }
};
