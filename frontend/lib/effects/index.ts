// The plugin API. Plugins can't import anything else, so that they can run in a sandbox.

import type { FeatureRequest, FeatureTrack } from "@/lib/featureTracks";
import type { Scene } from "@/lib/scene";

export type {
  RowStart,
  Scene,
  SceneLine,
  SceneRow,
  SceneScreen,
  SceneSyllable,
  SceneVoice,
  ScreenKind,
  SyllableKind,
  TimeMap,
} from "@/lib/scene";
export { backgroundTime, songTime, videoTime } from "@/lib/scene";
export type {
  AudioSource,
  FeatureKind,
  FeatureRequest,
  FeatureSpan,
  FeatureTrack,
  SharedTrackRequest,
  TrackRequest,
} from "@/lib/featureTracks";
export { featureAt, featureSpan, featureValues, positionInSpan } from "@/lib/featureTracks";
export { boxesOverlap, boxUnion } from "./boxes";
export { noise } from "./noise";
export type { SungUnit } from "./sungRuns";
export { rowKey, sungRuns } from "./sungRuns";

// Coordinates are in script units, from the top left of the canvas.
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Layout {
  // The box around each scene syllable's ink, by syllable index.
  // It is null for a syllable that draws nothing.
  boxes: (Box | null)[];
}

// `help` is the option's tooltip.
interface OptionBase {
  label: string;
  help?: string;
}

export interface NumberOption extends OptionBase {
  kind: "number";
  min: number;
  max: number;
  step?: number;
  default: number;
}

export interface ColorOption extends OptionBase {
  kind: "color";
  // In "#rrggbb" form.
  default: string;
}

export interface ToggleOption extends OptionBase {
  kind: "toggle";
  default: boolean;
}

export interface ChoiceOption<C extends string = string> extends OptionBase {
  kind: "choice";
  // The dropdown's labels by value, in the order they are listed.
  choices: Record<C, string>;
  default: C;
}

export type OptionSpec = NumberOption | ColorOption | ToggleOption | ChoiceOption;

export type OptionSchema = Record<string, OptionSpec>;

type OptionValue<O> = O extends NumberOption
  ? number
  : O extends ToggleOption
    ? boolean
    : O extends ChoiceOption<infer C>
      ? C
      : string;

export type OptionValues<S extends OptionSchema> = { [K in keyof S]: OptionValue<S[K]> };

/**
 * Declare a number option. Its value stays between its min and max.
 */
export function number(spec: Omit<NumberOption, "kind">): NumberOption {
  return { kind: "number", ...spec };
}

/**
 * Declare a color option. Its value is in "#rrggbb" form.
 */
export function color(spec: Omit<ColorOption, "kind">): ColorOption {
  return { kind: "color", ...spec };
}

/**
 * Declare an option that can be on or off, shown as a switch.
 */
export function toggle(spec: Omit<ToggleOption, "kind">): ToggleOption {
  return { kind: "toggle", ...spec };
}

/**
 * Declare an option with a fixed list of values, shown as a dropdown.
 */
export function choice<C extends string>(
  spec: Omit<ChoiceOption<C>, "kind" | "default"> & { default: NoInfer<C> },
): ChoiceOption<C> {
  return { kind: "choice", ...spec };
}

/**
 * Check whether a value is valid for an option.
 */
export function isOptionValue(spec: OptionSpec, value: unknown): boolean {
  switch (spec.kind) {
    case "number":
      return typeof value === "number" && value >= spec.min && value <= spec.max;
    case "color":
      return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
    case "toggle":
      return typeof value === "boolean";
    case "choice":
      return typeof value === "string" && Object.hasOwn(spec.choices, value);
  }
}

/**
 * Get the value of every option.
 * A missing or invalid value gets the option's default, and a number outside its range is clamped.
 */
export function resolveOptions<S extends OptionSchema>(
  schema: S,
  values: Record<string, unknown> = {},
): OptionValues<S> {
  const resolved: Record<string, number | string | boolean> = {};
  for (const [name, spec] of Object.entries(schema)) {
    const value = values[name];
    if (spec.kind === "number" && typeof value === "number" && Number.isFinite(value)) {
      resolved[name] = Math.min(spec.max, Math.max(spec.min, value));
    } else {
      resolved[name] = isOptionValue(spec, value)
        ? (value as number | string | boolean)
        : spec.default;
    }
  }
  return resolved as OptionValues<S>;
}

export interface Circle {
  kind: "circle";
  // A shape must keep the same key from frame to frame, so that its motion can be followed.
  key: string;
  // The center of the circle.
  x: number;
  y: number;
  radius: number;
  // In "#rrggbb" form.
  fill: string;
  outline: string;
  outlineWidth: number;
  // From 0 to 1.
  opacity: number;
}

export type Shape = Circle;

// A color to mix into the letters or the outline.
export interface Tint {
  // In "#rrggbb" form.
  color: string;
  // 0 keeps the original color, and 1 replaces it with this one.
  amount: number;
}

// Changes to how a syllable is drawn. Lengths are in script units.
export interface Sprite {
  // The index of the syllable in the scene.
  syllable: number;
  // The point that stays in place when the syllable is scaled and rotated.
  // It defaults to the middle of the syllable's box.
  pivot?: { x: number; y: number };
  scale?: number;
  // In degrees, clockwise.
  rotation?: number;
  // The distance that the syllable moves, after it is scaled and rotated.
  dx?: number;
  dy?: number;
  // From 0 to 1. It is multiplied with the subtitles' own fades.
  opacity?: number;
  // The tint covers sung and unsung letters alike, so an amount of 1 hides the highlight.
  fill?: Tint;
  outline?: Tint;
  // A syllable is drawn over those with a lower order, including their outlines and shadows.
  // It defaults to 0.
  order?: number;
}

export interface FrameOutput {
  // The shapes drawn under the lyrics.
  underlay?: Shape[];
  overlay?: Shape[];
  // The syllables to change. An effect that returns them must set `usesSprites`.
  sprites?: Sprite[];
  // Shaders read each uniform as `u_` followed by its name. A list becomes a vec2, vec3 or vec4.
  uniforms?: Record<string, number | number[]>;
}

// GLSL ES 3.00 sources. The compositor adds a header with `#version`, the precision and the inputs,
// so a source must not declare them. Colors are premultiplied.
export interface EffectShaders {
  // These fragment shaders read the current picture as `u_input` and write its replacement.
  background?: string;
  text?: string;
  final?: string;
  // The overlay draws a quad of 4 vertices for each instance, over the lyrics.
  overlay?: { vertex: string; fragment: string };
}

// A float, vec2, vec3 or vec4 for each instance, in one flat list.
export interface InstanceAttribute {
  size: 1 | 2 | 3 | 4;
  data: number[];
}

// The inputs of the overlay's vertex shader, by attribute name.
export interface Instances {
  count: number;
  attributes: Record<string, InstanceAttribute>;
}

// An effect's features, by the names it chooses for them.
export type FeatureRequests = Record<string, FeatureRequest>;

export interface PrepareInput<S extends OptionSchema, F extends FeatureRequests = FeatureRequests> {
  scene: Scene;
  layout: Layout;
  options: OptionValues<S>;
  // A feature is null while it is loading, when it failed,
  // or when the project has none of its sources.
  features: { [K in keyof F]: FeatureTrack | null };
}

export interface Effect<
  S extends OptionSchema = OptionSchema,
  P = unknown,
  F extends FeatureRequests = FeatureRequests,
> {
  // The id is saved in settings, so it must never change.
  id: string;
  // In major.minor.patch form, such as "1.0.0".
  // A project made with an incompatible version opens with a warning.
  version: string;
  name: string;
  // The tooltip of the effect's settings card.
  description: string;
  // True for a debugging effect, which only gets a card while the debugging effects are shown.
  // Unset for an effect that any user can turn on.
  debug?: boolean;
  options: S;
  features?: F;
  // Only the compositor can draw shaders.
  shaders?: EffectShaders;
  // The longest time, in seconds, that the effect takes to make a line disappear.
  // Lines then don't fade out. From when its fade-out would start, each line is in `u_leaving`
  // for this long, and the effect's shaders have to draw it.
  // Unset for an effect that keeps the fade-outs. Only the compositor can draw leaving lines.
  exitTime?: number;
  // True for an effect that returns sprites, even if they only tint.
  // Only the compositor can draw them.
  // Unset for an effect that doesn't change the lyrics themselves.
  usesSprites?: boolean;
  // It runs once per render, and its result is passed to the functions below.
  prepare(input: PrepareInput<S, F>): P;
  // The times that must be sampled exactly, such as when a motion changes direction.
  keyTimes?(prepared: P): number[];
  // The overlay shader's instances. They are only created once, so the shader has to move them.
  instances?(prepared: P): Instances;
  // The output must only depend on the time, because frames are drawn in any order.
  frame(t: number, prepared: P): FrameOutput;
}

/**
 * Declare an effect. The types of its options, features and prepared data are inferred.
 */
export function defineEffect<S extends OptionSchema, P, F extends FeatureRequests = {}>(
  effect: Effect<S, P, F>,
): Effect<S, P, F> {
  return effect;
}
