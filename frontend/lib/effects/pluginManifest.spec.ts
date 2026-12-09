import { describe, expect, it } from "vitest";
import { PluginError, readManifest } from "./pluginManifest";

const MANIFEST = {
  id: "my-glow",
  version: "2.0.0",
  name: "My Glow",
  description: "Glows.",
  options: {
    size: { kind: "number", label: "Size", min: 1, max: 8, step: 0.5, default: 3 },
    tint: { kind: "color", label: "Tint", help: "The glow's color.", default: "#FFAA00" },
    soft: { kind: "toggle", label: "Soft", default: true },
    shape: { kind: "choice", label: "Shape", choices: { round: "Round" }, default: "round" },
  },
  features: {
    level: { kind: "noisiness", from: ["vocals", "song"], label: "Voice" },
    bands: { kind: "bands", sameTrackAs: "level" },
  },
  shaders: { text: "void main() {}", overlay: { vertex: "a", fragment: "b" } },
  usesSprites: true,
  exitTime: 1.5,
};

/**
 * Replace the value at a path of the manifest.
 */
function changed(path: string, value: unknown): unknown {
  const copy = structuredClone(MANIFEST) as Record<string, unknown>;
  const keys = path.split(".");
  const last = keys.pop()!;
  const parent = keys.reduce((at, key) => at[key] as Record<string, unknown>, copy);
  parent[last] = value;
  return copy;
}

describe("readManifest", () => {
  it("reads every known field and ignores the others", () => {
    expect(readManifest({ ...MANIFEST, debug: true, extra: 1 })).toEqual({
      ...MANIFEST,
      options: { ...MANIFEST.options, tint: { ...MANIFEST.options.tint, default: "#ffaa00" } },
    });
  });

  it("doesn't require options, features or shaders", () => {
    const { id, version, name, description } = MANIFEST;

    expect(readManifest({ id, version, name, description })).toEqual({
      id,
      version,
      name,
      description,
      options: {},
      features: {},
    });
  });

  it.each([
    ["exitTime", 0],
    ["exitTime", 6],
    ["exitTime", "1"],
    ["id", ""],
    ["id", "My Glow"],
    ["id", "../glow"],
    ["id", "g".repeat(41)],
    ["id", "constructor"],
    ["version", undefined],
    ["version", 1],
    ["version", "1"],
    ["name", " "],
    ["name", "n".repeat(61)],
    ["description", 3],
    ["options", []],
    ["options.a_b", MANIFEST.options.size],
    ["options.toString", MANIFEST.options.size],
    ["options.size.kind", "html"],
    ["options.size.default", 9],
    ["options.size.min", null],
    ["options.size.step", 0],
    ["options.size.label", {}],
    ["options.tint.default", "red"],
    ["options.soft.default", 1],
    ["options.shape.default", "toString"],
    ["options.shape.choices", { "__proto__ x": "x" }],
    ["features.level.kind", "samples"],
    ["features.level.from", []],
    ["features.level.from", ["file:vocals/secret.wav"]],
    ["features.level.from", ["song", "song"]],
    ["features.bands.sameTrackAs", 1],
    ["features.bands.sameTrackAs", "bands"],
    ["features.bands.sameTrackAs", "beat"],
    ["features.bands.sameTrackAs", "constructor"],
    ["features.bands.from", ["song"]],
    ["features.more", { kind: "loudness", sameTrackAs: "bands" }],
    ["features.a;b", MANIFEST.features.level],
    ["features.constructor", MANIFEST.features.level],
    ["shaders.text", 1],
    ["shaders.text", "x".repeat(100_001)],
    ["shaders.overlay", { vertex: "a" }],
  ])("refuses a %s of %j", (path, value) => {
    expect(() => readManifest(changed(path, value))).toThrow(PluginError);
  });

  it("refuses names that objects inherit", () => {
    const raw = JSON.parse(
      `{"id":"a","version":"1.0.0","name":"A","description":"A.","options":{"__proto__":{"kind":"toggle","label":"L","default":true}}}`,
    );

    expect(() => readManifest(raw)).toThrow(PluginError);
  });

  it("refuses anything that isn't an object", () => {
    for (const raw of [null, undefined, 1, "x", []]) {
      expect(() => readManifest(raw)).toThrow(PluginError);
    }
  });
});
