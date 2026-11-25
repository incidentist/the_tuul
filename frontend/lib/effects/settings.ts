// Reads and changes the visual effects that a project saves in its video options.

import { SEPARATION_MODELS } from "@/lib/separationModels";
import { parseFileSource, parseStemChoice, StemChoice } from "@/lib/trackSources";
import { Effect, isOptionValue, OptionSchema, OptionSpec, OptionValues, resolveOptions } from ".";
import type { TrackChoice } from "./features";
import { installedEffects, isInstalledPlugin } from "./installed";
import { PLUGIN_ID } from "./pluginManifest";
import { EFFECTS } from "./registry";
import { isCompatible, isVersion } from "./version";

export interface EffectSetting {
  id: string;
  // The effect's version when the options were saved.
  version: string;
  enabled: boolean;
  options: Record<string, number | string | boolean>;
  // The tracks that the user picked, by feature name.
  // A feature without a pick reads its first available source.
  tracks?: Record<string, TrackChoice>;
}

export interface ActiveEffect {
  effect: Effect;
  options: OptionValues<OptionSchema>;
  tracks: Record<string, TrackChoice>;
}

const ENTRY_KEYS = ["id", "version", "enabled", "options", "tracks"];

// An option of a plugin that isn't installed is only kept if its name matches this.
const OPTION_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Find a built-in effect or an installed plugin by its id.
 */
export function findEffect(id: string): Effect | undefined {
  return EFFECTS.find((effect) => effect.id === id) ?? installedEffects.get(id);
}

/**
 * List the settings of plugins that aren't installed in this browser.
 */
export function missingPlugins(stack: readonly EffectSetting[]): EffectSetting[] {
  return stack.filter(({ id }) => !findEffect(id));
}

/**
 * List the enabled effects in order, with their options resolved.
 */
export function activeEffects(stack: readonly EffectSetting[]): ActiveEffect[] {
  return stack.flatMap((setting) => {
    const effect = setting.enabled ? findEffect(setting.id) : undefined;
    return effect
      ? [
          {
            effect,
            options: resolveOptions(effect.options, setting.options),
            tracks: setting.tracks ?? {},
          },
        ]
      : [];
  });
}

/**
 * Get the effect's setting from the stack, or a disabled default.
 */
export function effectSetting(stack: readonly EffectSetting[], effect: Effect): EffectSetting {
  return (
    stack.find((setting) => setting.id === effect.id) ?? {
      id: effect.id,
      version: effect.version,
      enabled: false,
      options: resolveOptions(effect.options),
    }
  );
}

/**
 * Replace the setting of the same effect in the stack, or add it where `order` places it.
 * An effect that isn't in `order` is added at the end.
 */
export function withEffectSetting(
  stack: readonly EffectSetting[],
  setting: EffectSetting,
  order: readonly string[] = [],
): EffectSetting[] {
  if (stack.some(({ id }) => id === setting.id)) {
    return stack.map((other) => (other.id === setting.id ? setting : other));
  }
  const place = order.indexOf(setting.id);
  const later = place < 0 ? [] : order.slice(place + 1);
  const next = stack.findIndex(({ id }) => later.includes(id));
  return next < 0 ? [...stack, setting] : [...stack.slice(0, next), setting, ...stack.slice(next)];
}

/**
 * Sort the items whose ids are in `order`. The other items keep their places.
 */
export function sortInPlaces<T>(
  items: readonly T[],
  order: readonly string[],
  idOf: (item: T) => string,
): T[] {
  const place = (item: T) => order.indexOf(idOf(item));
  const isSorted = (item: T) => place(item) >= 0;
  const sorted = items.filter(isSorted).sort((a, b) => place(a) - place(b));
  return items.map((item) => (isSorted(item) ? sorted.shift()! : item));
}

/**
 * Describe the values that an option accepts, for a warning.
 */
function describeExpected(spec: OptionSpec): string {
  switch (spec.kind) {
    case "number":
      return `a number from ${spec.min} to ${spec.max}`;
    case "color":
      return 'a color like "#ff00ff"';
    case "toggle":
      return "true or false";
    case "choice":
      return Object.keys(spec.choices).join(", ");
  }
}

/**
 * Read an effect's options from a settings file.
 * A missing or invalid option gets its default.
 */
function readOptions(
  effect: Effect,
  raw: unknown,
  path: string,
  warnings: string[],
): Record<string, number | string | boolean> {
  const options: Record<string, number | string | boolean> = resolveOptions(effect.options);
  if (raw === undefined || raw === null) {
    return options;
  }
  if (!isMapping(raw)) {
    warnings.push(`${path}: expected a mapping, ignoring it`);
    return options;
  }
  for (const [name, value] of Object.entries(raw)) {
    const spec = effect.options[name];
    if (!spec) {
      warnings.push(`${path}.${name}: unknown option, ignoring it`);
    } else if (isOptionValue(spec, value)) {
      options[name] =
        spec.kind === "color" ? String(value).toLowerCase() : (value as number | string | boolean);
    } else {
      warnings.push(
        `${path}.${name}: expected ${describeExpected(spec)}, ignoring ${JSON.stringify(value)}`,
      );
    }
  }
  return options;
}

/**
 * Check whether a value from a settings file is a valid track choice:
 * "full", a separation model with or without a kind of stem, or an uploaded file.
 */
function isTrackChoice(value: unknown): value is TrackChoice {
  if (typeof value !== "string" || value === "full") {
    return value === "full";
  }
  const { source } = parseStemChoice(value as StemChoice, "vocals");
  return SEPARATION_MODELS.includes(source) || parseFileSource(source) !== null;
}

/**
 * Read the options of a plugin that isn't installed.
 * Its schema isn't available, so only the names and the types are checked.
 */
function readUncheckedOptions(raw: unknown): Record<string, number | string | boolean> {
  if (!isMapping(raw)) {
    return {};
  }
  const isValue = (value: unknown) =>
    typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
  return Object.fromEntries(
    Object.entries(raw).filter(([name, value]) => OPTION_NAME.test(name) && isValue(value)),
  ) as Record<string, number | string | boolean>;
}

/**
 * Read the track choices of a plugin that isn't installed.
 */
function readUncheckedTracks(raw: unknown): Record<string, TrackChoice> | undefined {
  const picks = isMapping(raw)
    ? Object.entries(raw).filter(([name, value]) => OPTION_NAME.test(name) && isTrackChoice(value))
    : [];
  return picks.length > 0 ? (Object.fromEntries(picks) as Record<string, TrackChoice>) : undefined;
}

/**
 * Read the track choices for an effect's features, or undefined when there are none.
 */
function readTracks(
  effect: Effect,
  raw: unknown,
  path: string,
  warnings: string[],
): Record<string, TrackChoice> | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!isMapping(raw)) {
    warnings.push(`${path}: expected a mapping, ignoring it`);
    return undefined;
  }
  const tracks: Record<string, TrackChoice> = {};
  for (const [name, value] of Object.entries(raw)) {
    const request = effect.features?.[name];
    if (!request) {
      warnings.push(`${path}.${name}: unknown feature, ignoring it`);
    } else if ("sameTrackAs" in request) {
      warnings.push(`${path}.${name}: uses the track of ${request.sameTrackAs}, ignoring it`);
    } else if (isTrackChoice(value)) {
      tracks[name] = value;
    } else {
      warnings.push(
        `${path}.${name}: expected full, a separation model or an uploaded file, ignoring ${JSON.stringify(value)}`,
      );
    }
  }
  return Object.keys(tracks).length > 0 ? tracks : undefined;
}

/**
 * Read the version of an effect from a settings file, or null when it is missing or invalid.
 */
function readVersion(raw: unknown): string | null {
  // Settings saved before versions had three parts hold a whole number.
  const version = Number.isInteger(raw) ? `${raw}.0.0` : raw;
  return isVersion(version) ? version : null;
}

/**
 * Read the effect stack from a settings file, or undefined when the file has none.
 * An invalid entry is skipped with a warning.
 */
export function readEffectStack(
  raw: unknown,
  path: string,
  warnings: string[],
): EffectSetting[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    warnings.push(`${path}: expected a list of effects, ignoring it`);
    return undefined;
  }
  const stack: EffectSetting[] = [];
  raw.forEach((entry: unknown, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isMapping(entry)) {
      warnings.push(`${entryPath}: expected a mapping, ignoring it`);
      return;
    }
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const effect = findEffect(id);
    // A plugin that isn't installed keeps its entry, since it may be installed later.
    const isMissing = !effect && id.length <= 40 && PLUGIN_ID.test(id);
    if (!effect && !isMissing) {
      warnings.push(`${entryPath}.id: no effect is named ${JSON.stringify(entry.id)}, ignoring it`);
      return;
    }
    if (stack.some((setting) => setting.id === id)) {
      warnings.push(`${entryPath}: ${id} is already listed, ignoring it`);
      return;
    }
    const version = readVersion(entry.version);
    if (version === null) {
      warnings.push(`${entryPath}.version: expected a version like 1.0.0, ignoring the effect`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.includes(key)) {
        warnings.push(`${entryPath}.${key}: unknown setting, ignoring it`);
      }
    }
    let enabled = true;
    if (typeof entry.enabled === "boolean") {
      enabled = entry.enabled;
    } else if (entry.enabled !== undefined && entry.enabled !== null) {
      warnings.push(
        `${entryPath}.enabled: expected true or false, ignoring ${JSON.stringify(entry.enabled)}`,
      );
    }
    if (!effect) {
      warnings.push(`${entryPath}: the plugin ${id} isn't installed, so it draws nothing`);
      const tracks = readUncheckedTracks(entry.tracks);
      const options = readUncheckedOptions(entry.options);
      stack.push({ id, version, enabled, options, ...(tracks && { tracks }) });
      return;
    }
    if (isInstalledPlugin(effect) && !isCompatible(effect.version, version)) {
      warnings.push(
        `${entryPath}: made with version ${version} of the plugin ${id}, which may not be compatible with the installed version ${effect.version}`,
      );
    }
    // The options are checked against the current schema, so they get the current version.
    const tracks = readTracks(effect, entry.tracks, `${entryPath}.tracks`, warnings);
    stack.push({
      id: effect.id,
      version: effect.version,
      enabled,
      options: readOptions(effect, entry.options, `${entryPath}.options`, warnings),
      ...(tracks && { tracks }),
    });
  });
  return stack;
}
