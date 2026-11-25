// What shaders read: the scene and the audio features as textures, and the GLSL to read them.

import type { EffectShaders, FeatureTrack, Layout, Scene, SyllableKind } from "@/lib/effects";

// An effect as plain data, which can be sent to the worker.
export interface CompositorEffect {
  id: string;
  options: Record<string, number | string | boolean>;
  features: Record<string, FeatureTrack | null>;
  // The plugin's code, which runs in a sandbox. It is unset for a built-in effect.
  source?: string;
}

export interface SpriteSheet {
  // The subtitles, with a unique color for each part of each syllable.
  ass: string;
  // The original colors as 0xRRGGBB, by syllable and then in the order of SPRITE_PARTS.
  colors: number[];
  // How many times larger than the frame libass draws the text.
  scale: number;
  // True when the subtitles have the leaving lines, which go in `u_leaving`.
  // False when lines fade out.
  hasLeaving: boolean;
}

export interface CompositorInput {
  scene: Scene;
  layout: Layout;
  effects: CompositorEffect[];
  // It is null when no effect uses sprites, and libass then draws the text as a whole.
  sprites: SpriteSheet | null;
}

export interface Table {
  width: number;
  height: number;
  data: Float32Array<ArrayBuffer>;
}

// Every WebGL2 device supports textures this wide. Longer tables continue on more rows.
export const TABLE_WIDTH = 2048;

// The first has the box, the second the times, kind and voice, the third the line, row and screen.
export const SYLLABLE_TEXELS = 3;

// The numbers that shaders use for the kinds.
const KIND_NUMBERS: Record<SyllableKind, number> = { sung: 0, countIn: 1, title: 2, bar: 3 };

function createTable(texels: number, channels: number): Table {
  const height = Math.max(1, Math.ceil(texels / TABLE_WIDTH));
  return {
    width: TABLE_WIDTH,
    height,
    data: new Float32Array(TABLE_WIDTH * height * channels),
  };
}

/**
 * Create a table of the scene's syllables. A syllable that draws nothing has an empty box.
 */
export function syllableTable(scene: Scene, layout: Layout): Table {
  const result = createTable(scene.syllables.length * SYLLABLE_TEXELS, 4);
  scene.syllables.forEach(({ start, end, kind, voice, line, row, screen }, i) => {
    const box = layout.boxes[i];
    result.data.set(
      [
        ...(box ? [box.x0, box.y0, box.x1, box.y1] : [0, 0, 0, 0]),
        ...[start, end, KIND_NUMBERS[kind], voice],
        ...[line, row, screen, box ? 1 : 0],
      ],
      i * SYLLABLE_TEXELS * 4,
    );
  });
  return result;
}

/**
 * Create a table of a feature's values, frame by frame.
 */
export function featureTable(track: FeatureTrack): Table {
  const result = createTable(track.data.length, 1);
  result.data.set(track.data);
  return result;
}

const TABLE_GLSL = `
ivec2 tableTexel(int index) { return ivec2(index % ${TABLE_WIDTH}, index / ${TABLE_WIDTH}); }
`;

const SYLLABLE_GLSL = `
uniform highp sampler2D u_syllables;
uniform int u_syllableCount;
vec4 syllableBox(int i) { return texelFetch(u_syllables, tableTexel(i * ${SYLLABLE_TEXELS}), 0); }
vec4 syllableTimes(int i) { return texelFetch(u_syllables, tableTexel(i * ${SYLLABLE_TEXELS} + 1), 0); }
vec4 syllablePlace(int i) { return texelFetch(u_syllables, tableTexel(i * ${SYLLABLE_TEXELS} + 2), 0); }
`;

/**
 * Write the GLSL function `feature_<name>(t, channel)`, which interpolates like `featureAt`.
 * It returns 0 outside the track, and everywhere when the feature isn't available.
 */
function featureGlsl(name: string): string {
  return `
uniform highp sampler2D u_feature_${name};
uniform vec4 u_feature_${name}_info; // rate, start, width, frames
float feature_${name}(float t, int channel) {
  int width = int(u_feature_${name}_info.z);
  int frames = int(u_feature_${name}_info.w);
  float position = (t - u_feature_${name}_info.y) * u_feature_${name}_info.x;
  if (position < 0.0 || position >= float(frames)) return 0.0;
  int before = int(floor(position));
  int after = min(before + 1, frames - 1);
  float a = texelFetch(u_feature_${name}, tableTexel(before * width + channel), 0).r;
  float b = texelFetch(u_feature_${name}, tableTexel(after * width + channel), 0).r;
  return mix(a, b, fract(position));
}
`;
}

/**
 * Write the header that the compositor adds to every shader of an effect.
 */
export function shaderHeader(features: string[]): string {
  return `#version 300 es
precision highp float;
precision highp int;
uniform float u_time;      // video time, in seconds
uniform float u_songTime;  // song time, in seconds
uniform vec2 u_resolution; // in pixels
uniform vec2 u_canvas;     // in script units
${TABLE_GLSL}${SYLLABLE_GLSL}${features.map(featureGlsl).join("")}`;
}

// This is added to fullscreen fragment shaders. `v_uv` is 0 at the bottom left.
// `scriptPosition` and the syllables are in script units, from the top left.
export const FULLSCREEN_HEADER = `
uniform sampler2D u_input;
uniform sampler2D u_background;
uniform sampler2D u_text;
uniform sampler2D u_leaving;
in vec2 v_uv;
out vec4 fragColor;
vec2 scriptPosition() { return vec2(v_uv.x, 1.0 - v_uv.y) * u_canvas; }
#line 1
`;

// This is added to the overlay's vertex shader.
export const OVERLAY_VERTEX_HEADER = `
vec2 quadCorner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; }
vec4 scriptToClip(vec2 p) {
  return vec4(p.x / u_canvas.x * 2.0 - 1.0, 1.0 - p.y / u_canvas.y * 2.0, 0.0, 1.0);
}
#line 1
`;

export const OVERLAY_FRAGMENT_HEADER = `
out vec4 fragColor;
#line 1
`;
