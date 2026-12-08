// The compositor's WebGL2 passes: the background, the shapes, and the effects' shaders.

import type { Circle, EffectShaders, FeatureTrack, Instances, Scene, Shape } from "@/lib/effects";
import { songTime } from "@/lib/scene";
import {
  FULLSCREEN_HEADER,
  OVERLAY_FRAGMENT_HEADER,
  OVERLAY_VERTEX_HEADER,
  shaderHeader,
  Table,
} from "./inputs";
import type { MediaFrame } from "./protocol";

type GL = WebGL2RenderingContext;

export interface Target {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

// JASSUB's renderer binds a texture array to unit 0, so the compositor doesn't use it.
const UNIT = { input: 1, background: 2, text: 3, leaving: 4, syllables: 5, features: 6 };

const FULLSCREEN_VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  v_uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const COPY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_input;
in vec2 v_uv;
out vec4 fragColor;
void main() { fragColor = texture(u_input, v_uv); }`;

// The media is placed like CSS's object-fit.
// `u_fit` is 0 without media, 1 to cover and 2 to contain.
const BACKGROUND_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_input;
uniform vec2 u_mediaSize;
uniform vec2 u_resolution;
uniform vec3 u_color;
uniform int u_fit;
in vec2 v_uv;
out vec4 fragColor;
void main() {
  fragColor = vec4(u_color, 1.0);
  if (u_fit == 0) return;
  float wide = (u_resolution.x / u_resolution.y) * (u_mediaSize.y / u_mediaSize.x);
  vec2 scale = (u_fit == 1) == (wide > 1.0) ? vec2(1.0, 1.0 / wide) : vec2(wide, 1.0);
  vec2 uv = (vec2(v_uv.x, 1.0 - v_uv.y) - 0.5) * scale + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
  vec4 media = texture(u_input, uv);
  fragColor = vec4(media.rgb + u_color * (1.0 - media.a), 1.0);
}`;

// Writes the picture as NV12, with four bytes per texel, from the top row down.
// The luma comes first, then the chroma, which has half as many rows.
// The colors are BT.709 at limited range, as players expect. Browsers each convert a canvas
// differently, and some label the result wrongly.
const NV12_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_input;
uniform ivec2 u_size;
out vec4 fragColor;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 colorAt(ivec2 p) {
  p = clamp(p, ivec2(0), u_size - 1);
  return texelFetch(u_input, ivec2(p.x, u_size.y - 1 - p.y), 0).rgb;
}
float luma(ivec2 p) { return (16.0 + 219.0 * dot(colorAt(p), LUMA)) / 255.0; }
// H.264 places each sample on its left column, between its two rows.
vec2 chroma(ivec2 p) {
  vec3 c = vec3(0.0);
  for (int row = 0; row < 2; row++) {
    c += colorAt(p + ivec2(-1, row)) + 2.0 * colorAt(p + ivec2(0, row)) + colorAt(p + ivec2(1, row));
  }
  c /= 8.0;
  float y = dot(c, LUMA);
  return (128.0 + 224.0 * vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748)) / 255.0;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int x = at.x * 4;
  if (at.y < u_size.y) {
    fragColor = vec4(
      luma(ivec2(x, at.y)),
      luma(ivec2(x + 1, at.y)),
      luma(ivec2(x + 2, at.y)),
      luma(ivec2(x + 3, at.y))
    );
  } else {
    int y = (at.y - u_size.y) * 2;
    fragColor = vec4(chroma(ivec2(x, y)), chroma(ivec2(x + 2, y)));
  }
}`;

const CIRCLE_VERTEX = `#version 300 es
precision highp float;
uniform vec2 u_canvas;
uniform float u_pixel; // a pixel's size, in script units
in vec4 a_place;       // center, radius, outline width
in vec4 a_fill;        // with the opacity
in vec3 a_outline;
out vec2 v_offset;
flat out vec2 v_radii;
flat out vec4 v_fill;
flat out vec3 v_outline;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_radii = vec2(a_place.z, a_place.z + a_place.w);
  v_offset = corner * (v_radii.y + u_pixel);
  v_fill = a_fill;
  v_outline = a_outline;
  vec2 p = a_place.xy + v_offset;
  gl_Position = vec4(p.x / u_canvas.x * 2.0 - 1.0, 1.0 - p.y / u_canvas.y * 2.0, 0.0, 1.0);
}`;

const CIRCLE_FRAGMENT = `#version 300 es
precision highp float;
uniform float u_pixel;
in vec2 v_offset;
flat in vec2 v_radii;
flat in vec4 v_fill;
flat in vec3 v_outline;
out vec4 fragColor;
void main() {
  float d = length(v_offset);
  vec2 inside = clamp((v_radii - d) / u_pixel + 0.5, 0.0, 1.0);
  fragColor = vec4(mix(v_outline, v_fill.rgb, inside.x), 1.0) * inside.y * v_fill.a;
}`;

// center, radius, outline width, fill and opacity, outline
const CIRCLE_FLOATS = 11;

function rgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1, 7), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/**
 * Get the circles' vertex data, without the circles that are transparent.
 */
export function circleData(shapes: Shape[]): Float32Array<ArrayBuffer> {
  const drawn = shapes.filter((shape: Circle) => shape.opacity > 0);
  const data = new Float32Array(drawn.length * CIRCLE_FLOATS);
  drawn.forEach(({ x, y, radius, outlineWidth, fill, opacity, outline }, i) => {
    data.set(
      [x, y, radius, outlineWidth, ...rgb(fill), opacity, ...rgb(outline)],
      i * CIRCLE_FLOATS,
    );
  });
  return data;
}

/**
 * List the indices of the effects in the order that their text shaders run.
 * The effects that draw the leaving lines come first, so that the others apply to those lines too.
 */
export function textShaderOrder(effects: { exitTime?: number }[]): number[] {
  const indices = effects.map((_, i) => i);
  const drawsLeaving = (i: number) => effects[i].exitTime !== undefined;
  return [...indices.filter(drawsLeaving), ...indices.filter((i) => !drawsLeaving(i))];
}

// A linked program. It caches the locations of its uniforms.
export class Program {
  readonly program: WebGLProgram;
  private readonly locations = new Map<string, WebGLUniformLocation | null>();

  constructor(
    private readonly gl: GL,
    vertex: string,
    fragment: string,
  ) {
    this.program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) ?? "The shader doesn't compile");
      }
      gl.attachShader(this.program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(this.program) ?? "The shaders don't link");
    }
  }

  location(name: string): WebGLUniformLocation | null {
    if (!this.locations.has(name)) {
      this.locations.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.locations.get(name)!;
  }

  /**
   * Sets a float or a vector. A name that the shader doesn't use is ignored.
   */
  setUniform(name: string, value: number | number[]) {
    const location = this.location(name);
    const list = typeof value === "number" ? [value] : value;
    if (list.length === 1) this.gl.uniform1f(location, list[0]);
    else if (list.length === 2) this.gl.uniform2fv(location, list);
    else if (list.length === 3) this.gl.uniform3fv(location, list);
    else if (list.length === 4) this.gl.uniform4fv(location, list);
  }

  setSampler(name: string, unit: number) {
    this.gl.uniform1i(this.location(name), unit);
  }
}

// An effect's compiled shaders and the data they read.
export interface EffectPrograms {
  background?: Program;
  text?: Program;
  final?: Program;
  overlay?: {
    program: Program;
    vao: WebGLVertexArrayObject;
    count: number;
    buffers: WebGLBuffer[];
  };
  features: { name: string; texture: WebGLTexture; info: number[] }[];
}

// The values that every shader can read in a frame.
export interface FrameInputs {
  time: number;
  scene: Scene;
  width: number;
  height: number;
  background: WebGLTexture;
  text: WebGLTexture;
  leaving: WebGLTexture;
}

export class Passes {
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly copy: Program;
  private readonly background: Program;
  private readonly circle: Program;
  private readonly circleVao: WebGLVertexArrayObject;
  private readonly circleBuffer: WebGLBuffer;
  private readonly emptyTexture: WebGLTexture;
  private nv12: { program: Program; target: Target; width: number; height: number } | null = null;
  private syllables: WebGLTexture | null = null;
  private syllableCount = 0;

  constructor(private readonly gl: GL) {
    this.emptyVao = gl.createVertexArray();
    this.copy = new Program(gl, FULLSCREEN_VERTEX, COPY_FRAGMENT);
    this.background = new Program(gl, FULLSCREEN_VERTEX, BACKGROUND_FRAGMENT);
    this.circle = new Program(gl, CIRCLE_VERTEX, CIRCLE_FRAGMENT);
    this.circleVao = gl.createVertexArray();
    this.circleBuffer = gl.createBuffer();
    gl.bindVertexArray(this.circleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.circleBuffer);
    let offset = 0;
    for (const [name, size] of [
      ["a_place", 4],
      ["a_fill", 4],
      ["a_outline", 3],
    ] as const) {
      const location = gl.getAttribLocation(this.circle.program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, CIRCLE_FLOATS * 4, offset);
      gl.vertexAttribDivisor(location, 1);
      offset += size * 4;
    }
    this.emptyTexture = this.createTableTexture(
      { width: 1, height: 1, data: new Float32Array(1) },
      1,
    );
  }

  createTarget(width: number, height: number): Target {
    const { gl } = this;
    const texture = this.createTexture(gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { framebuffer, texture };
  }

  deleteTarget({ framebuffer, texture }: Target) {
    this.gl.deleteFramebuffer(framebuffer);
    this.gl.deleteTexture(texture);
  }

  /**
   * Creates a texture and leaves it bound to the active unit.
   */
  private createTexture(filter: number): WebGLTexture {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + UNIT.input);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private createTableTexture({ width, height, data }: Table, channels: 1 | 4): WebGLTexture {
    const { gl } = this;
    const texture = this.createTexture(gl.NEAREST);
    const [internal, format] = channels === 4 ? [gl.RGBA32F, gl.RGBA] : [gl.R32F, gl.RED];
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.FLOAT, data);
    return texture;
  }

  /**
   * Uploads an image or a video frame, into the previous texture if there is one.
   * A still image gets mipmaps, so that it doesn't shimmer when it is drawn smaller.
   */
  uploadMedia(source: MediaFrame, previous: WebGLTexture | null, still: boolean): WebGLTexture {
    const { gl } = this;
    let texture = previous;
    if (texture) {
      gl.activeTexture(gl.TEXTURE0 + UNIT.input);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    } else {
      texture = this.createTexture(gl.LINEAR);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const filter = still ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    if (still) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return texture;
  }

  setSyllables(table: Table, count: number) {
    if (this.syllables) this.gl.deleteTexture(this.syllables);
    this.syllables = this.createTableTexture(table, 4);
    this.syllableCount = count;
  }

  /**
   * Compiles an effect's shaders. One that doesn't compile is left out and reported to `onError`.
   */
  compileEffect(
    shaders: EffectShaders,
    features: Record<string, FeatureTrack | null>,
    toTable: (track: FeatureTrack) => Table,
    instances: Instances | null,
    onError: (message: string) => void,
  ): EffectPrograms {
    const { gl } = this;
    const header = shaderHeader(Object.keys(features));
    const build = (vertex: string, fragment: string) => {
      try {
        return new Program(gl, vertex, fragment);
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error));
        return undefined;
      }
    };
    const programs: EffectPrograms = {
      features: Object.entries(features).map(([name, track]) => ({
        name,
        texture: track ? this.createTableTexture(toTable(track), 1) : this.emptyTexture,
        info: track
          ? [track.rate, track.start, track.width, Math.floor(track.data.length / track.width)]
          : [1, 0, 1, 0],
      })),
    };
    for (const stage of ["background", "text", "final"] as const) {
      const source = shaders[stage];
      if (source) {
        programs[stage] = build(FULLSCREEN_VERTEX, header + FULLSCREEN_HEADER + source);
      }
    }
    const program =
      shaders.overlay && instances
        ? build(
            header + OVERLAY_VERTEX_HEADER + shaders.overlay.vertex,
            header + OVERLAY_FRAGMENT_HEADER + shaders.overlay.fragment,
          )
        : undefined;
    if (program && instances) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buffers = Object.entries(instances.attributes).flatMap(([name, { size, data }]) => {
        const location = gl.getAttribLocation(program.program, name);
        if (location < 0) return [];
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(location, 1);
        return [buffer];
      });
      programs.overlay = { program, vao, count: instances.count, buffers };
    }
    return programs;
  }

  deleteEffect({ background, text, final, overlay, features }: EffectPrograms) {
    const { gl } = this;
    for (const program of [background, text, final, overlay?.program]) {
      if (program) gl.deleteProgram(program.program);
    }
    if (overlay) {
      gl.deleteVertexArray(overlay.vao);
      overlay.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
    }
    for (const { texture } of features) {
      if (texture !== this.emptyTexture) gl.deleteTexture(texture);
    }
  }

  private bindTexture(unit: number, texture: WebGLTexture | null) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
  }

  private bindTarget(target: Target | null, { width, height }: { width: number; height: number }) {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, target?.framebuffer ?? null);
    this.gl.viewport(0, 0, width, height);
  }

  private drawFullscreen() {
    this.gl.bindVertexArray(this.emptyVao);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  private setBlending(on: boolean) {
    const { gl } = this;
    if (on) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /**
   * Draws a picture into the target, either blended over it or replacing it.
   */
  drawCopy(
    source: WebGLTexture,
    target: Target | null,
    size: { width: number; height: number },
    over: boolean,
  ) {
    this.bindTarget(target, size);
    this.setBlending(over);
    this.gl.useProgram(this.copy.program);
    this.bindTexture(UNIT.input, source);
    this.copy.setSampler("u_input", UNIT.input);
    this.drawFullscreen();
  }

  /**
   * Draws the background color, then the media over it.
   */
  drawBackground(
    media: { texture: WebGLTexture; width: number; height: number } | null,
    color: string,
    cover: boolean,
    target: Target,
    size: { width: number; height: number },
  ) {
    this.bindTarget(target, size);
    this.setBlending(false);
    const { gl, background } = this;
    gl.useProgram(background.program);
    background.setUniform("u_resolution", [size.width, size.height]);
    background.setUniform("u_color", rgb(color));
    gl.uniform1i(background.location("u_fit"), media ? (cover ? 1 : 2) : 0);
    background.setUniform("u_mediaSize", media ? [media.width, media.height] : [1, 1]);
    this.bindTexture(UNIT.input, media?.texture ?? this.emptyTexture);
    background.setSampler("u_input", UNIT.input);
    this.drawFullscreen();
  }

  /**
   * Reads back a picture in NV12 format. Its width must be a multiple of 4, and its height even.
   */
  readNv12(
    source: WebGLTexture,
    { width, height }: { width: number; height: number },
  ): Uint8Array<ArrayBuffer> {
    const { gl } = this;
    const size = { width: width / 4, height: height * 1.5 };
    if (this.nv12?.width !== width || this.nv12.height !== height) {
      if (this.nv12) this.deleteTarget(this.nv12.target);
      const program = this.nv12?.program ?? new Program(gl, FULLSCREEN_VERTEX, NV12_FRAGMENT);
      this.nv12 = { program, target: this.createTarget(size.width, size.height), width, height };
    }
    const { program, target } = this.nv12;
    this.bindTarget(target, size);
    this.setBlending(false);
    gl.useProgram(program.program);
    gl.uniform2i(program.location("u_size"), width, height);
    this.bindTexture(UNIT.input, source);
    program.setSampler("u_input", UNIT.input);
    this.drawFullscreen();
    const bytes = new Uint8Array(width * height * 1.5);
    gl.readPixels(0, 0, size.width, size.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return bytes;
  }

  drawShapes(
    shapes: Shape[],
    canvas: { width: number; height: number },
    target: Target,
    size: { width: number; height: number },
  ) {
    const data = circleData(shapes);
    if (data.length === 0) {
      return;
    }
    const { gl, circle } = this;
    this.bindTarget(target, size);
    this.setBlending(true);
    gl.useProgram(circle.program);
    circle.setUniform("u_canvas", [canvas.width, canvas.height]);
    circle.setUniform("u_pixel", canvas.height / size.height);
    gl.bindVertexArray(this.circleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.circleBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.length / CIRCLE_FLOATS);
  }

  /**
   * Sets the values that every shader can read, and the uniforms from the effect's `frame`.
   */
  private setInputs(
    program: Program,
    { features }: EffectPrograms,
    frame: FrameInputs,
    uniforms: Record<string, number | number[]>,
  ) {
    const { gl } = this;
    gl.useProgram(program.program);
    program.setUniform("u_time", frame.time);
    program.setUniform("u_songTime", songTime(frame.scene.timeMap, frame.time));
    program.setUniform("u_resolution", [frame.width, frame.height]);
    program.setUniform("u_canvas", [frame.scene.canvas.width, frame.scene.canvas.height]);
    this.bindTexture(UNIT.background, frame.background);
    program.setSampler("u_background", UNIT.background);
    this.bindTexture(UNIT.text, frame.text);
    program.setSampler("u_text", UNIT.text);
    this.bindTexture(UNIT.leaving, frame.leaving);
    program.setSampler("u_leaving", UNIT.leaving);
    this.bindTexture(UNIT.syllables, this.syllables ?? this.emptyTexture);
    program.setSampler("u_syllables", UNIT.syllables);
    gl.uniform1i(program.location("u_syllableCount"), this.syllableCount);
    features.forEach(({ name, texture, info }, i) => {
      this.bindTexture(UNIT.features + i, texture);
      program.setSampler(`u_feature_${name}`, UNIT.features + i);
      program.setUniform(`u_feature_${name}_info`, info);
    });
    for (const [name, value] of Object.entries(uniforms)) {
      program.setUniform(`u_${name}`, value);
    }
  }

  /**
   * Runs a fullscreen shader that reads one picture and draws into another.
   */
  drawStage(
    program: Program,
    programs: EffectPrograms,
    source: WebGLTexture,
    target: Target,
    frame: FrameInputs,
    uniforms: Record<string, number | number[]>,
  ) {
    this.bindTarget(target, frame);
    this.setBlending(false);
    this.setInputs(program, programs, frame, uniforms);
    this.bindTexture(UNIT.input, source);
    program.setSampler("u_input", UNIT.input);
    this.drawFullscreen();
  }

  drawOverlay(
    programs: EffectPrograms,
    target: Target,
    frame: FrameInputs,
    uniforms: Record<string, number | number[]>,
  ) {
    const { overlay } = programs;
    if (!overlay || overlay.count === 0) {
      return;
    }
    this.bindTarget(target, frame);
    this.setBlending(true);
    this.setInputs(overlay.program, programs, frame, uniforms);
    this.gl.bindVertexArray(overlay.vao);
    this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, overlay.count);
  }
}
