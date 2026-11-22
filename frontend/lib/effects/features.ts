// Loads the audio features that effects read.

import type { ComputedFeature } from "@/lib/audioAnalysis";
import { audioFeatures } from "@/lib/audioFeatures";
import type { AudioSource, FeatureKind, FeatureTrack, TrackRequest } from "@/lib/featureTracks";
import { TimeMap, videoTime } from "@/lib/scene";
import { parseStemChoice, StemChoice } from "@/lib/trackSources";
import type { TrackKind, TrackSource } from "@/types";
import type { Effect, FeatureRequests } from ".";
import type { ActiveEffect } from "./settings";

// A source that the project doesn't have, such as the vocals before separation, is unset.
export interface AudioSources extends Partial<Record<AudioSource, Blob>> {
  // Returns undefined when the project does not have that stem.
  stem?: (kind: TrackKind, source: TrackSource) => Blob | undefined;
}

// A track that the user picked for a feature: the full song or a stem.
export type TrackChoice = "full" | StemChoice;

export interface LoadedFeature extends ComputedFeature {
  source: AudioSource;
}

// The loaded features by effect id, then by feature name.
// A feature is null when it failed or has no track to read.
export type EffectFeatures = Record<string, Record<string, LoadedFeature | null>>;

/**
 * Get the feature that sets the audio track for `name`.
 * This is its `sameTrackAs` feature if it has one, or else `name` itself.
 */
export function resolveSharedTrack(
  features: FeatureRequests,
  name: string,
): { name: string; request: TrackRequest } {
  const request = features[name];
  return "sameTrackAs" in request
    ? { name: request.sameTrackAs, request: features[request.sameTrackAs] as TrackRequest }
    : { name, request };
}

export function offeredStemKinds(request: TrackRequest): TrackKind[] {
  return request.from.filter((source): source is TrackKind => source !== "song");
}

/**
 * Get the track that the user picked.
 * Returns null when the request doesn't accept that kind of track, or the project doesn't have it.
 */
function pickedTrack(
  request: TrackRequest,
  choice: TrackChoice,
  sources: AudioSources,
): { source: AudioSource; track: Blob } | null {
  if (choice === "full") {
    const { song } = sources;
    return song && request.from.includes("song") ? { source: "song", track: song } : null;
  }
  const kinds = offeredStemKinds(request);
  if (kinds.length === 0) {
    return null;
  }
  const { kind, source } = parseStemChoice(choice, kinds[0]);
  const track = kinds.includes(kind) && sources.stem?.(kind, source);
  return track ? { source: kind, track } : null;
}

/**
 * Get the track to read for a request: the user's pick if the project still has it,
 * otherwise the first available source of the request.
 */
function trackFor(
  request: TrackRequest,
  choice: TrackChoice | undefined,
  sources: AudioSources,
): { source: AudioSource; track: Blob } | null {
  const picked = choice && pickedTrack(request, choice, sources);
  if (picked) {
    return picked;
  }
  const source = request.from.find((from) => sources[from]);
  return source ? { source, track: sources[source]! } : null;
}

/**
 * Compute every feature that the effects read.
 * A feature that fails is null, so that its effect can still draw without it.
 */
export async function loadFeatures(
  effects: ActiveEffect[],
  sources: AudioSources,
): Promise<EffectFeatures> {
  const requests = effects.flatMap(({ effect, tracks }) => {
    const features = effect.features ?? {};
    return Object.entries(features).map(([name, { kind }]) => {
      const trackFeature = resolveSharedTrack(features, name);
      return {
        effect,
        name,
        kind,
        resolved: trackFor(trackFeature.request, tracks[trackFeature.name], sources),
      };
    });
  });
  const kinds = new Map<Blob, Set<FeatureKind>>();
  for (const { kind, resolved } of requests) {
    if (resolved) {
      kinds.set(resolved.track, (kinds.get(resolved.track) ?? new Set()).add(kind));
    }
  }
  const computed = new Map<Blob, Map<FeatureKind, ComputedFeature>>();
  await Promise.all(
    [...kinds].map(async ([track, trackKinds]) => {
      const kindList = [...trackKinds];
      const results = await Promise.allSettled(audioFeatures(track, kindList));
      const byKind = new Map<FeatureKind, ComputedFeature>();
      results.forEach((result, i) => {
        if (result.status === "fulfilled") {
          byKind.set(kindList[i], result.value);
        } else {
          console.error(`Failed to compute the ${kindList[i]} of a track`, result.reason);
        }
      });
      computed.set(track, byKind);
    }),
  );
  // Plugins choose these keys, so the objects must not have a prototype.
  const loaded: EffectFeatures = Object.create(null);
  for (const { effect, name, kind, resolved } of requests) {
    const feature = resolved && computed.get(resolved.track)?.get(kind);
    loaded[effect.id] ??= Object.create(null);
    loaded[effect.id][name] = feature ? { ...feature, source: resolved.source } : null;
  }
  return loaded;
}

/**
 * Get an effect's feature tracks in video time. A feature that isn't loaded is null.
 */
export function featureTracks(
  effect: Effect,
  features: EffectFeatures,
  timeMap: TimeMap,
): Record<string, FeatureTrack | null> {
  const start = videoTime(timeMap, 0);
  return Object.fromEntries(
    Object.keys(effect.features ?? {}).map((name) => {
      const feature = features[effect.id]?.[name];
      return [name, feature ? { ...feature, start } : null];
    }),
  );
}
