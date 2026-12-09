// Validates a plugin's manifest before the app uses it.

import {
  AUDIO_SOURCES,
  AudioSource,
  FEATURE_KINDS,
  FeatureKind,
  FeatureRequest,
} from "@/lib/featureTracks";
import type { EffectShaders, FeatureRequests, OptionSchema, OptionSpec } from ".";
import { isVersion } from "./version";

// The message is shown to the user.
export class PluginError extends Error {
  name = "PluginError";
}

export interface PluginManifest {
  id: string;
  version: string;
  name: string;
  description: string;
  options: OptionSchema;
  features: FeatureRequests;
  shaders?: EffectShaders;
  usesSprites?: boolean;
  exitTime?: number;
}

export const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// Shaders use feature names in identifiers, so only letters and digits are allowed.
const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

const COLOR = /^#[0-9a-f]{6}$/i;

const LIMITS = {
  options: 30,
  choices: 50,
  features: 8,
  shader: 100_000,
  title: 60,
  text: 300,
  exitTime: 5,
};

function fail(path: string, expected: string): never {
  throw new PluginError(`The plugin's ${path} should be ${expected}.`);
}

function readEntries(value: unknown, path: string, max: number): [string, unknown][] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(path, "an object");
  }
  const entries = Object.entries(value);
  return entries.length > max ? fail(path, `an object with at most ${max} entries`) : entries;
}

function readText(value: unknown, path: string, max: number): string {
  return typeof value === "string" && value.trim() !== "" && value.length <= max
    ? value
    : fail(path, `text of 1 to ${max} characters`);
}

function readNumber(value: unknown, path: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail(path, "a number");
}

/**
 * Refuse a name that plain objects inherit, such as "constructor".
 */
function checkNotInherited(name: string, path: string): string {
  return name in Object.prototype ? fail(`${path} "${name}"`, "renamed") : name;
}

function checkName(name: string, path: string): string {
  return NAME.test(name)
    ? checkNotInherited(name, path)
    : fail(`${path} "${name}"`, "named with letters and digits only");
}

function readOption(raw: unknown, path: string): OptionSpec {
  const spec = Object.fromEntries(readEntries(raw, path, 20));
  const base = {
    label: readText(spec.label, `${path}.label`, LIMITS.title),
    ...(spec.help === undefined ? {} : { help: readText(spec.help, `${path}.help`, LIMITS.text) }),
  };
  switch (spec.kind) {
    case "number": {
      const min = readNumber(spec.min, `${path}.min`);
      const max = readNumber(spec.max, `${path}.max`);
      const value = readNumber(spec.default, `${path}.default`);
      const step = spec.step === undefined ? undefined : readNumber(spec.step, `${path}.step`);
      if (!(min <= value && value <= max)) {
        return fail(`${path}.default`, "between its min and its max");
      }
      if (step !== undefined && step <= 0) {
        return fail(`${path}.step`, "above 0");
      }
      return { kind: "number", ...base, min, max, ...(step && { step }), default: value };
    }
    case "color":
      return typeof spec.default === "string" && COLOR.test(spec.default)
        ? { kind: "color", ...base, default: spec.default.toLowerCase() }
        : fail(`${path}.default`, 'a color like "#ff00ff"');
    case "toggle":
      return typeof spec.default === "boolean"
        ? { kind: "toggle", ...base, default: spec.default }
        : fail(`${path}.default`, "true or false");
    case "choice": {
      const choices = Object.fromEntries(
        readEntries(spec.choices, `${path}.choices`, LIMITS.choices).map(([value, label]) => [
          PLUGIN_ID.test(value) ? value : fail(`${path}.choices "${value}"`, "a lowercase word"),
          readText(label, `${path}.choices.${value}`, LIMITS.title),
        ]),
      );
      return typeof spec.default === "string" && Object.hasOwn(choices, spec.default)
        ? { kind: "choice", ...base, choices, default: spec.default }
        : fail(`${path}.default`, "one of its choices");
    }
    default:
      return fail(`${path}.kind`, "number, color, toggle or choice");
  }
}

function readFeatures(raw: unknown): FeatureRequests {
  const features = Object.fromEntries(
    readEntries(raw ?? {}, "features", LIMITS.features).map(
      ([name, value]): [string, FeatureRequest] => {
        const path = `features.${checkName(name, "features")}`;
        const request = Object.fromEntries(readEntries(value, path, 10));
        if (!FEATURE_KINDS.includes(request.kind as FeatureKind)) {
          fail(`${path}.kind`, FEATURE_KINDS.join(", "));
        }
        const kind = request.kind as FeatureKind;
        const { from, sameTrackAs } = request;
        if (sameTrackAs !== undefined) {
          return from === undefined && typeof sameTrackAs === "string"
            ? [name, { kind, sameTrackAs }]
            : fail(path, "an object with either from or sameTrackAs");
        }
        if (
          !Array.isArray(from) ||
          from.length === 0 ||
          from.length !== new Set(from).size ||
          !from.every((source) => AUDIO_SOURCES.includes(source))
        ) {
          return fail(`${path}.from`, `a list of ${AUDIO_SOURCES.join(", ")}`);
        }
        return [
          name,
          {
            kind,
            from: from as AudioSource[],
            ...(request.label === undefined
              ? {}
              : { label: readText(request.label, `${path}.label`, LIMITS.title) }),
          },
        ];
      },
    ),
  );
  for (const [name, request] of Object.entries(features)) {
    if ("sameTrackAs" in request) {
      const other = Object.hasOwn(features, request.sameTrackAs) && features[request.sameTrackAs];
      if (!other || "sameTrackAs" in other) {
        fail(`features.${name}.sameTrackAs`, "the name of a feature that has from");
      }
    }
  }
  return features;
}

function readShaders(raw: unknown): EffectShaders | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const fields = Object.fromEntries(readEntries(raw, "shaders", 10));
  const shaders: EffectShaders = {};
  for (const stage of ["background", "text", "final"] as const) {
    if (fields[stage] !== undefined) {
      shaders[stage] = readText(fields[stage], `shaders.${stage}`, LIMITS.shader);
    }
  }
  if (fields.overlay !== undefined) {
    const overlay = Object.fromEntries(readEntries(fields.overlay, "shaders.overlay", 10));
    shaders.overlay = {
      vertex: readText(overlay.vertex, "shaders.overlay.vertex", LIMITS.shader),
      fragment: readText(overlay.fragment, "shaders.overlay.fragment", LIMITS.shader),
    };
  }
  return shaders;
}

function readExitTime(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const seconds = readNumber(raw, "exitTime");
  return seconds > 0 && seconds <= LIMITS.exitTime
    ? seconds
    : fail("exitTime", `above 0 and at most ${LIMITS.exitTime} seconds`);
}

/**
 * Read the manifest, or throw a PluginError that says what is wrong with it.
 */
export function readManifest(raw: unknown): PluginManifest {
  const fields = Object.fromEntries(readEntries(raw, "default export", 30));
  if (typeof fields.id !== "string" || fields.id.length > 40 || !PLUGIN_ID.test(fields.id)) {
    return fail("id", 'lowercase words joined by hyphens, like "my-effect"');
  }
  if (!isVersion(fields.version)) {
    return fail("version", 'three numbers joined by dots, like "1.0.0"');
  }
  const shaders = readShaders(fields.shaders);
  const exitTime = readExitTime(fields.exitTime);
  return {
    id: checkNotInherited(fields.id, "id"),
    version: fields.version,
    name: readText(fields.name, "name", LIMITS.title).trim(),
    description: readText(fields.description, "description", LIMITS.text).trim(),
    options: Object.fromEntries(
      readEntries(fields.options ?? {}, "options", LIMITS.options).map(([name, spec]) => [
        checkName(name, "options"),
        readOption(spec, `options.${name}`),
      ]),
    ),
    features: readFeatures(fields.features),
    ...(shaders && { shaders }),
    ...(fields.usesSprites === true && { usesSprites: true }),
    ...(exitTime !== undefined && { exitTime }),
  };
}
