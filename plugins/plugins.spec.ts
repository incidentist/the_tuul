import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { Effect, FeatureTrack, FrameOutput, resolveOptions } from "@/lib/effects";
import { resolveSharedTrack } from "@/lib/effects/features";
import { createLayoutProbe } from "@/lib/effects/layoutProbe";
import { assBackendInputs } from "@/lib/effects/pipeline";
import { readManifest } from "@/lib/effects/pluginManifest";
import { readFrameOutput, readInstances } from "@/lib/effects/pluginOutput";
import { loadSandboxedEffect } from "@/lib/effects/sandbox/quickjsEffect";
import { DEFAULT_KARAOKE_OPTIONS } from "@/lib/timing";
import { TimedSegment } from "@/lib/timedSegments";

const sources = import.meta.glob<string>("./**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});

const modules = import.meta.glob<{ default: Effect }>("./*/index.ts", { eager: true });

const PLUGINS: [string, Effect][] = Object.entries(modules).map(([path, module]) => [
  path.split("/")[1],
  module.default,
]);

// About four minutes, as a song of 400 syllables.
const SEGMENTS: TimedSegment[] = Array.from({ length: 400 }, (_, i) => ({
  text: `la${["/", "_", "/", "\n"][i % 4]}`,
  start: 5 + i * 0.6,
  end: 5 + i * 0.6 + 0.5,
}));

const SONG_SECONDS = 250;

/**
 * Create an effect's inputs, with a fake probe that found the syllables side by side on one row.
 */
function inputs(effect: Effect) {
  const document = createLayoutProbe(
    [{ voice: "", segments: SEGMENTS, options: DEFAULT_KARAOKE_OPTIONS }],
    SONG_SECONDS,
    "Title",
    "Artist",
  )!;
  const boxes = document.syllables.map((_, i) => {
    const x0 = 100 + 60 * (i % 4);
    return { x0, y0: 200, x1: x0 + 50, y1: 230 };
  });
  const probe = {
    boxes,
    renders: 1,
    milliseconds: 0,
    mismatchedPixels: 0,
    inkedPixels: 0,
    drift: 0,
  };
  const { scene, layout } = assBackendInputs({ document, fonts: {}, probe });
  const requests = effect.features ?? {};
  const features = Object.fromEntries(
    Object.entries(requests).map(([name, { kind }]) => {
      const width = kind === "bands" ? 4 : 1;
      const track: FeatureTrack = {
        kind,
        source: resolveSharedTrack(requests, name).request.from[0],
        rate: 50,
        width,
        start: 0,
        data: Float32Array.from({ length: SONG_SECONDS * 50 * width }, (_, i) =>
          Math.abs(Math.sin(i / 37)),
        ),
      };
      return [name, track];
    }),
  );
  return { scene, layout, options: resolveOptions(effect.options), features };
}

/**
 * Convert a value to JSON and back, as when it leaves the sandbox.
 * Numbers are rounded, since each engine computes the last bit of a sine differently.
 */
const asJson = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (_, inner) =>
      typeof inner === "number" ? Math.round(inner * 1e6) / 1e6 : inner,
    ),
  );

describe("the plugins", () => {
  let built = "";

  beforeAll(() => {
    built = mkdtempSync(join(tmpdir(), "plugins-"));
    execFileSync("node", ["scripts/build-plugins.mjs", built]);
  });

  // The sandbox doesn't provide any other module.
  it("import nothing but the effect contract and their own files", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !path.endsWith(".spec.ts"))
      .flatMap(([path, source]) =>
        [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)]
          .map(([, specifier]) => specifier)
          .filter((specifier) => specifier !== "@/lib/effects" && !specifier.startsWith("./"))
          .map((specifier) => `${path}: ${specifier}`),
      );

    expect(offenders).toEqual([]);
  });

  it.each(PLUGINS)("%s is named after its folder and has a valid manifest", (id, effect) => {
    expect(effect.id).toBe(id);
    expect(readManifest(asJson(effect))).toMatchObject({ id });
    const defaults = Object.fromEntries(
      Object.entries(effect.options).map(([name, spec]) => [name, spec.default]),
    );
    expect(resolveOptions(effect.options, defaults)).toEqual(defaults);
  });

  it.each(PLUGINS)("%s draws the same in the sandbox as on the page", async (id, effect) => {
    const input = inputs(effect);
    const prepared = effect.prepare(input);
    const { effect: sandboxed, dispose } = await loadSandboxedEffect(
      readFileSync(join(built, `${id}.js`), "utf8"),
    );
    try {
      expect(sandboxed.options).toEqual(effect.options);
      expect(sandboxed.features).toEqual(effect.features ?? {});
      expect(sandboxed.shaders).toEqual(effect.shaders);
      expect(sandboxed.usesSprites).toBe(effect.usesSprites);
      expect(sandboxed.exitTime).toBe(effect.exitTime);
      sandboxed.prepare(input);
      if (effect.instances) {
        const instances = readInstances(asJson(effect.instances(prepared)));

        expect(asJson(sandboxed.instances!(null))).toEqual(asJson(instances));
      }
      const times = Array.from({ length: 40 }, (_, i) => 5.2 + 6 * i);
      const frames = times.map((t) => readFrameOutput(asJson(effect.frame(t, prepared))));
      const draws = ({ underlay = [], overlay = [], sprites = [], uniforms = {} }: FrameOutput) =>
        underlay.length + overlay.length + sprites.length + Object.keys(uniforms).length > 0;

      expect(frames.filter(draws).length).toBeGreaterThan(20);
      expect(asJson(times.map((t) => sandboxed.frame(t, null)))).toEqual(asJson(frames));
    } finally {
      dispose();
    }
  });
});
