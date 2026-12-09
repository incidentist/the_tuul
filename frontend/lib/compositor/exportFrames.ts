// Computes the times and the bitrate of the export's frames.

import { backgroundTime, TimeMap } from "@/lib/scene";
import type { RenderQuality } from "@/lib/timing";

// In order of preference. Every player supports H.264, but some browsers can't encode it.
export const PICTURE_CODECS = ["avc", "vp9"] as const;
export type PictureCodec = (typeof PICTURE_CODECS)[number];

export interface PictureFormat {
  width: number;
  height: number;
  frameRate: number;
  // The average in bits per second. Simple pictures use less.
  bitrate: number;
}

// In bits per pixel and frame. Standard gives the 8 Mb/s that YouTube recommends for 1080p.
const QUALITY_BITS: Record<RenderQuality, number> = { standard: 0.13, high: 0.2 };

export function pictureFormat(
  { width, height, frameRate }: Omit<PictureFormat, "bitrate">,
  quality: RenderQuality,
): PictureFormat {
  const bitrate = Math.round(width * height * frameRate * QUALITY_BITS[quality]);
  return { width, height, frameRate, bitrate };
}

/**
 * Count the frames needed to cover the video's length.
 */
export function frameCount(
  durationSeconds: number,
  { frameRate }: Pick<PictureFormat, "frameRate">,
): number {
  // Without the margin, float error could add a frame to a length that falls exactly on one.
  return Math.max(1, Math.ceil(durationSeconds * frameRate - 1e-6));
}

export function frameTime(frame: number, { frameRate }: Pick<PictureFormat, "frameRate">): number {
  return frame / frameRate;
}

// A frame can be missed when it is requested at its exact start,
// because of float error or of a container that rounds times to milliseconds.
const FRAME_MARGIN_SECONDS = 0.001;

/**
 * Get the background video's time at each frame, as in the preview.
 * The first frame is held until the video starts, and a video shorter than the song loops.
 */
export function* backgroundTimes(
  frames: number,
  format: Pick<PictureFormat, "frameRate">,
  timeMap: TimeMap,
  { start, end }: { start: number; end: number },
): Generator<number> {
  const length = end - start;
  // A negative offset skips the video's start.
  const skipped = Math.max(0, -timeMap.backgroundOffset);
  for (let frame = 0; frame < frames; frame++) {
    const time = Math.max(backgroundTime(timeMap, frameTime(frame, format)), skipped);
    yield start + (length > 0 ? (time + FRAME_MARGIN_SECONDS) % length : 0);
  }
}
