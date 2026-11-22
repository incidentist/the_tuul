import { describe, expect, it, vi } from "vitest";
import type { ComputedFeature } from "@/lib/audioAnalysis";
import type { FeatureKind } from "@/lib/featureTracks";
import type { TrackKind, TrackSource } from "@/types";
import { defineEffect, Effect } from ".";
import {
  AudioSources,
  featureTracks,
  loadFeatures,
  offeredStemKinds,
  TrackChoice,
} from "./features";

const VOCALS = new Blob(["vocals"]);
const SONG = new Blob(["song"]);
const BROKEN = new Blob(["broken"]);
const OTHER_VOCALS = new Blob(["other vocals"]);
const UPLOADED = "file:vocals/mine.wav";
const MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt";

// A feature's data is the length of its track's text, which identifies the track.
vi.mock("@/lib/audioFeatures", () => ({
  audioFeatures: vi.fn((track: Blob, kinds: FeatureKind[]) =>
    kinds.map(async (kind): Promise<ComputedFeature> => {
      const text = await track.text();
      if (text === "broken") throw new Error("undecodable");
      return { kind, rate: 50, width: 1, data: Float32Array.from([text.length]) };
    }),
  ),
}));

const meter = defineEffect({
  id: "meter",
  version: "1.0.0",
  name: "Meter",
  description: "",
  options: {},
  features: {
    voice: { kind: "loudness", from: ["vocals", "song"] },
    music: { kind: "bands", from: ["backing"] },
  },
  prepare: () => null,
  frame: () => ({}),
});

const active = (tracks: Record<string, TrackChoice> = {}) => [
  { effect: meter, options: {}, tracks },
];

// A project with the video's vocals and an uploaded vocals file.
const STEMS: AudioSources = {
  vocals: VOCALS,
  song: SONG,
  stem: (kind: TrackKind, source: TrackSource) =>
    kind === "vocals" && source === UPLOADED ? OTHER_VOCALS : undefined,
};

describe("loadFeatures", () => {
  it("reads each feature from the first source the project has", async () => {
    const loaded = await loadFeatures(active(), { vocals: VOCALS, song: SONG });

    expect(loaded.meter.voice).toMatchObject({ source: "vocals", kind: "loudness" });
    expect(loaded.meter.voice?.data).toEqual(Float32Array.from([6]));
    expect(loaded.meter.music).toBeNull();
    const fallback = await loadFeatures(active(), { song: SONG });
    expect(fallback.meter.voice).toMatchObject({ source: "song" });
  });

  it("reads a feature from the track the user picked", async () => {
    const uploaded = await loadFeatures(active({ voice: UPLOADED }), STEMS);
    const full = await loadFeatures(active({ voice: "full" }), STEMS);

    expect(uploaded.meter.voice).toMatchObject({ source: "vocals" });
    expect(uploaded.meter.voice?.data).toEqual(Float32Array.from([12]));
    expect(full.meter.voice).toMatchObject({ source: "song" });
    expect(full.meter.voice?.data).toEqual(Float32Array.from([4]));
  });

  it("falls back to the request's sources when the picked track is gone", async () => {
    const gone = await loadFeatures(active({ voice: "file:vocals/gone.wav" }), STEMS);
    // The music's request doesn't accept the full song.
    const unnamed = await loadFeatures(active({ music: "full" }), STEMS);

    expect(gone.meter.voice?.data).toEqual(Float32Array.from([6]));
    expect(unnamed.meter.music).toBeNull();
  });

  it("returns null for a feature that fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loaded = await loadFeatures(active(), { vocals: BROKEN });

    expect(loaded.meter).toEqual({ voice: null, music: null });
  });

  it("doesn't change object prototypes, whatever an effect's id is", async () => {
    const entries = Object.entries;
    const features = { entries: { kind: "loudness", from: ["backing"] } } as const;
    const effect = { ...meter, id: "constructor", features } as unknown as Effect;
    try {
      const loaded = await loadFeatures([{ effect, options: {}, tracks: {} }], {});

      expect(Object.entries).toBe(entries);
      expect(loaded.constructor).toEqual({ entries: null });
    } finally {
      Object.entries = entries;
    }
  });
});

describe("a feature that reads either kind of stem", () => {
  const either = defineEffect({
    id: "either",
    version: "1.0.0",
    name: "Either",
    description: "",
    options: {},
    features: { level: { kind: "loudness", from: ["vocals", "song", "backing"] } },
    prepare: () => null,
    frame: () => ({}),
  });
  const read = async (choice?: TrackChoice) => {
    const tracks: Record<string, TrackChoice> = choice ? { level: choice } : {};
    const loaded = await loadFeatures([{ effect: either, options: {}, tracks }], {
      vocals: VOCALS,
      song: SONG,
      stem: (kind, source) => new Blob([`${kind} of ${source}`]),
    });
    const { source, data } = loaded.either.level!;
    return [source, data[0]];
  };
  const stem = (text: string) => text.length;

  it("reads the picked stem of either kind", async () => {
    expect(await read(`backing:${MODEL}`)).toEqual(["backing", stem(`backing of ${MODEL}`)]);
    expect(await read(`vocals:${MODEL}`)).toEqual(["vocals", stem(`vocals of ${MODEL}`)]);
    expect(await read("file:backing/mine.wav")).toEqual([
      "backing",
      stem("backing of file:backing/mine.wav"),
    ]);
    expect(await read("full")).toEqual(["song", 4]);
  });

  it("reads its first source when no track is picked", async () => {
    expect(await read()).toEqual(["vocals", 6]);
  });
});

describe("a feature with sameTrackAs", () => {
  const shared = defineEffect({
    id: "shared",
    version: "1.0.0",
    name: "Shared",
    description: "",
    options: {},
    features: {
      bands: { kind: "bands", sameTrackAs: "level" },
      level: { kind: "loudness", from: ["vocals", "song"] },
    },
    prepare: () => null,
    frame: () => ({}),
  });
  const read = async (tracks: Record<string, TrackChoice>) =>
    (await loadFeatures([{ effect: shared, options: {}, tracks }], STEMS)).shared;

  it("reads the track picked for the other feature", async () => {
    const { bands, level } = await read({ level: UPLOADED });

    expect(bands).toMatchObject({ kind: "bands", source: "vocals" });
    expect(bands?.data).toEqual(Float32Array.from([12]));
    expect(level).toMatchObject({ kind: "loudness", source: "vocals" });
    expect(level?.data).toEqual(Float32Array.from([12]));
  });

  it("ignores a pick of its own, and reads the other feature's first source by default", async () => {
    const { bands } = await read({ bands: UPLOADED });

    expect(bands?.data).toEqual(Float32Array.from([6]));
  });
});

describe("offeredStemKinds", () => {
  it("lists every kind of stem in a request", () => {
    expect(offeredStemKinds({ kind: "loudness", from: ["vocals", "song"] })).toEqual(["vocals"]);
    expect(offeredStemKinds({ kind: "loudness", from: ["song"] })).toEqual([]);
    expect(offeredStemKinds({ kind: "loudness", from: ["vocals", "song", "backing"] })).toEqual([
      "vocals",
      "backing",
    ]);
  });
});

describe("featureTracks", () => {
  it("starts each track when the song starts in the video", async () => {
    const loaded = await loadFeatures(active(), { song: SONG });
    const tracks = featureTracks(meter, loaded, { songDelay: 4, backgroundOffset: 0 });

    expect(tracks.voice).toMatchObject({ source: "song", start: 4 });
    expect(tracks.music).toBeNull();
    expect(featureTracks(meter, {}, { songDelay: 4, backgroundOffset: 0 })).toEqual({
      voice: null,
      music: null,
    });
  });
});
