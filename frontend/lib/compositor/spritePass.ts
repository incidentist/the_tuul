// Draws libass's bitmaps, with each syllable where the effects place it.

import type { ASSImage } from "jassub/dist/worker/util.js";
import { Program, Target } from "./passes";
import { decodeSpriteColor, SPRITE_PARTS } from "./spriteColors";
import { packSheets, partColor, Placement, sortByOrder, UNCHANGED } from "./sprites";

// A wide texture holds more text before it reaches the GPU's height limit.
const ATLAS_WIDTH = 4096;

// The texture unit of the bitmaps. No other texture is read while they are drawn.
const ATLAS_UNIT = 1;

// place 4, atlas position 2, matrix 6, color 4, texels per pixel 1
const SPRITE_FLOATS = 17;

// Each quad is larger than its bitmap, so that the bitmap's edges stay smooth when it moves.
const VERTEX = `#version 300 es
precision highp float;
uniform vec2 u_canvas;
uniform vec2 u_texel; // a texel's size, in script units
in vec4 a_place;      // position and size, in texels
in vec2 a_atlas;
in vec4 a_linear;
in vec2 a_shift;
in vec4 a_color;
in float a_footprint;
out vec2 v_at;
flat out ivec2 v_size;
flat out ivec2 v_atlas;
flat out vec4 v_color;
flat out float v_footprint;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_at = mix(vec2(-4.0), a_place.zw + 4.0, corner);
  v_size = ivec2(a_place.zw);
  v_atlas = ivec2(a_atlas);
  v_color = a_color;
  v_footprint = a_footprint;
  vec2 p = mat2(a_linear) * ((a_place.xy + v_at) * u_texel) + a_shift;
  gl_Position = vec4(p.x / u_canvas.x * 2.0 - 1.0, 1.0 - p.y / u_canvas.y * 2.0, 0.0, 1.0);
}`;

// Averages the texels under each pixel. At one texel per pixel, this is bilinear filtering,
// and a bitmap that hasn't moved is drawn exactly.
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_input;
in vec2 v_at;
flat in ivec2 v_size;
flat in ivec2 v_atlas;
flat in vec4 v_color;
flat in float v_footprint;
out vec4 fragColor;
void main() {
  vec2 low = v_at - v_footprint * 0.5;
  vec2 high = low + v_footprint;
  ivec2 first = max(ivec2(floor(low)), ivec2(0));
  ivec2 last = min(ivec2(ceil(high)), v_size);
  float coverage = 0.0;
  for (int y = first.y; y < last.y; y++) {
    float tall = min(high.y, float(y + 1)) - max(low.y, float(y));
    for (int x = first.x; x < last.x; x++) {
      float wide = min(high.x, float(x + 1)) - max(low.x, float(x));
      coverage += wide * tall * texelFetch(u_input, v_atlas + ivec2(x, y), 0).r;
    }
  }
  float alpha = v_color.a * coverage / (v_footprint * v_footprint);
  fragColor = vec4(v_color.rgb * alpha, alpha);
}`;

// Averaging more texels per pixel than this takes too long.
const MAX_FOOTPRINT = 6;

interface Size {
  width: number;
  height: number;
}

export class SpritePass {
  private readonly program: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly maxSize: number;
  private atlas: { texture: WebGLTexture; width: number; height: number } | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.program = new Program(gl, VERTEX, FRAGMENT);
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    let offset = 0;
    for (const [name, size] of [
      ["a_place", 4],
      ["a_atlas", 2],
      ["a_linear", 4],
      ["a_shift", 2],
      ["a_color", 4],
      ["a_footprint", 1],
    ] as const) {
      const location = gl.getAttribLocation(this.program.program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, SPRITE_FLOATS * 4, offset);
      gl.vertexAttribDivisor(location, 1);
      offset += size * 4;
    }
  }

  /**
   * Binds an atlas texture of at least this size.
   */
  private bindAtlas(width: number, height: number) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + ATLAS_UNIT);
    if (this.atlas && this.atlas.width === width && this.atlas.height >= height) {
      gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture);
      return;
    }
    if (this.atlas) gl.deleteTexture(this.atlas.texture);
    const texture = gl.createTexture();
    const size = { width, height: Math.min(this.maxSize, 2 ** Math.ceil(Math.log2(height))) };
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, size.width, size.height);
    this.atlas = { texture, ...size };
  }

  /**
   * Clears the target and draws the bitmaps.
   * `textSize` is the size that libass drew them at, which may be larger than the target.
   */
  draw(
    images: ASSImage[],
    memory: ArrayBufferLike,
    colors: number[],
    placed: Map<number, Placement>,
    canvas: Size,
    textSize: Size,
    target: Target,
    size: Size,
  ) {
    const { gl, program } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, size.width, size.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const drawn = sortByOrder(
      images.filter(({ w, h }) => w > 0 && h > 0),
      placed,
    );
    if (drawn.length === 0) {
      return;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program.program);
    program.setUniform("u_canvas", [canvas.width, canvas.height]);
    program.setUniform("u_texel", [canvas.width / textSize.width, canvas.height / textSize.height]);
    program.setSampler("u_input", ATLAS_UNIT);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);

    const width = Math.max(Math.min(ATLAS_WIDTH, this.maxSize), ...drawn.map(({ w }) => w));
    const texelsPerPixel = textSize.width / size.width;
    let first = 0;
    for (const { places, height } of packSheets(drawn, width, this.maxSize)) {
      this.bindAtlas(width, height);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const data = new Float32Array(places.length * SPRITE_FLOATS);
      places.forEach(({ x, y }, i) => {
        const { w, h, stride, dst_x, dst_y, color, bitmap } = drawn[first + i];
        // Some browsers can't upload a view of this memory, which may be shared and may grow.
        const bytes = new Uint8Array(memory, bitmap, stride * (h - 1) + w).slice();
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stride);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RED, gl.UNSIGNED_BYTE, bytes);
        const { syllable, part } = decodeSpriteColor(color >>> 8);
        const placement = placed.get(syllable) ?? UNCHANGED;
        const { matrix, scale, opacity } = placement;
        const rgb = colors[syllable * SPRITE_PARTS.length + part] ?? 0;
        data.set(
          [
            ...[dst_x, dst_y, w, h, x, y],
            ...matrix,
            ...partColor(rgb, SPRITE_PARTS[part], placement),
            // libass stores transparency, so 0 is opaque.
            (1 - (color & 255) / 255) * opacity,
            Math.min(MAX_FOOTPRINT, Math.max(1, texelsPerPixel / Math.max(scale, 1e-3))),
          ],
          i * SPRITE_FLOATS,
        );
      });
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, places.length);
      first += places.length;
    }
  }
}
