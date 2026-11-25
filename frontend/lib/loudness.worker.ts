// Raises or amplifies one track off the main thread.
// Workers can't decode audio, so the page sends the decoded channels.

import { amplify, raise, scaleBy } from "./loudness";
import type { LoudnessRequest, LoudnessResponse } from "./raisedTrack";
import { wavBlob } from "./wav";

/**
 * Raise or amplify the track. The response has no audio when the track stays as it is.
 */
function handle(request: LoudnessRequest): LoudnessResponse {
  const { channels, sampleRate } = request;
  if (request.type === "amplify") {
    amplify(channels, sampleRate, request.gain);
    return { audio: wavBlob(channels, sampleRate) };
  }
  const report = raise(channels, sampleRate, request.settings);
  if (report.gain === 0) return { report };
  if (request.compensateGain) scaleBy(channels, -report.gain);
  return { report, audio: wavBlob(channels, sampleRate) };
}

self.onmessage = ({ data }: MessageEvent<LoudnessRequest>) => {
  let response: LoudnessResponse;
  try {
    response = handle(data);
  } catch (error) {
    response = { error: String(error) };
  }
  self.postMessage(response);
};
