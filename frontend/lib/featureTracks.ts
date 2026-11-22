// Measurements of a track's audio over time, which plugins read.
// This module must have no imports, because the sandbox gives it to plugins.

export const AUDIO_SOURCES = ["vocals", "backing", "song"] as const;
// The separated vocals, the separated backing track, and the uploaded song.
export type AudioSource = (typeof AUDIO_SOURCES)[number];

export const FEATURE_KINDS = ["loudness", "bands", "noisiness"] as const;
// Loudness has one value per frame. Bands have one per frequency band, from low to high.
// Noisiness has one, from 0 for silence or a pure tone to 1 for noise.
export type FeatureKind = (typeof FEATURE_KINDS)[number];

// A feature with its own track picker.
export interface TrackRequest {
  kind: FeatureKind;
  // The sources in order of preference.
  // The first available one is read unless the user picks a track.
  // The track picker offers the listed kinds of stems, and the full song if it is listed.
  from: AudioSource[];
  // The track picker's label. It defaults to "Audio Track".
  label?: string;
}

// A feature that reads the same track as another one, and has no track picker.
export interface SharedTrackRequest {
  kind: FeatureKind;
  // The name of another feature of the effect, which must have its own track picker.
  sameTrackAs: string;
}

export type FeatureRequest = TrackRequest | SharedTrackRequest;

export interface FeatureTrack {
  kind: FeatureKind;
  source: AudioSource;
  // Frames per second.
  rate: number;
  // Values per frame.
  width: number;
  // The video time of the first frame. Each frame is centered on its own time.
  start: number;
  // The values of every frame in turn, from 0 to 1.
  data: ArrayLike<number>;
}

/**
 * Get the value at a video time, interpolated between the two nearest frames.
 * The last frame lasts for one frame. The value is 0 outside the track.
 */
export function featureAt(track: FeatureTrack, t: number, channel = 0): number {
  const frames = Math.floor(track.data.length / track.width);
  const position = (t - track.start) * track.rate;
  if (!(position >= 0 && position < frames)) {
    return 0;
  }
  const before = Math.floor(position);
  if (before === frames - 1) {
    return frameValue(track, before, channel);
  }
  const after = position - before;
  return (
    frameValue(track, before, channel) * (1 - after) +
    frameValue(track, before + 1, channel) * after
  );
}

/**
 * List the values of the frames between two video times.
 */
export function featureValues(
  track: FeatureTrack,
  from: number,
  until: number,
  channel = 0,
): number[] {
  const frames = Math.floor(track.data.length / track.width);
  const first = Math.max(0, Math.ceil((from - track.start) * track.rate));
  const end = Math.min(frames, Math.ceil((until - track.start) * track.rate));
  const values: number[] = [];
  for (let frame = first; frame < end; frame++) {
    values.push(frameValue(track, frame, channel));
  }
  return values;
}

// The values that an effect treats as quiet and as loud.
export interface FeatureSpan {
  quiet: number;
  loud: number;
}

// Values below this count as silence and are ignored.
// A stem can be silent for a long time, such as the lead vocals while a choir sings.
const SILENCE_LEVEL = 0.25;

// The shares of the values that are below the span and above it.
const QUIET_SHARE = 0.1;
const LOUD_SHARE = 0.05;

/**
 * Get the span that most of the values are in, or null when they are silent or all the same.
 * Music only uses a narrow part of the full scale, so an effect that reads raw values hardly moves.
 */
export function featureSpan(values: number[]): FeatureSpan | null {
  const heard = values.filter((value) => value > SILENCE_LEVEL).sort((a, b) => a - b);
  const percentile = (share: number) => heard[Math.round(share * (heard.length - 1))];
  const span = { quiet: percentile(QUIET_SHARE), loud: percentile(1 - LOUD_SHARE) };
  return heard.length > 0 && span.loud > span.quiet ? span : null;
}

/**
 * Get a value's position in the span, from 0 at its quiet end to 1 at its loud end.
 */
export function positionInSpan(value: number, { quiet, loud }: FeatureSpan): number {
  return Math.min(1, Math.max(0, (value - quiet) / (loud - quiet)));
}

function frameValue(track: FeatureTrack, frame: number, channel: number): number {
  return track.data[frame * track.width + channel];
}
