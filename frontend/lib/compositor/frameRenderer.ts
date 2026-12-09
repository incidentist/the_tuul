// Draws frames for the preview and the export: the background, the lyrics and the effects.

import { ASSRenderer } from "jassub/dist/worker/worker.js";
import type { WebGL2Renderer } from "jassub/dist/worker/renderers/webgl2-renderer.js";
import type { ASSImage } from "jassub/dist/worker/util.js";
import type { Effect, FrameOutput, OptionSchema, OptionValues } from "@/lib/effects";
import { EFFECTS } from "@/lib/effects/registry";
import type { SandboxedEffect } from "@/lib/effects/sandbox/quickjsEffect";
import type { BackgroundFit } from "@/lib/timing";
import { CompositorEffect, CompositorInput, featureTable, syllableTable } from "./inputs";
import { EffectPrograms, FrameInputs, Passes, Target, textShaderOrder } from "./passes";
import type { MediaFrame } from "./protocol";
import { decodeSpriteColor } from "./spriteColors";
import { SpritePass } from "./spritePass";
import { placements } from "./sprites";

export interface RendererOptions {
  canvas: OffscreenCanvas;
  wasmUrl: string;
  subContent: string;
  fonts: string[];
  defaultFont: string;
  // Called when an effect fails, or when one of its shaders doesn't compile.
  onEffectError: (effect: string, message: string) => void;
  // Called with the plugins that are now running, or with an empty list once they have returned.
  // Any of them could hang, in its code or in its shaders.
  onRunning: (plugins: string[]) => void;
  // Called when the GPU context is lost. Nothing can be drawn after that.
  onContextLost: () => void;
}

export interface RenderedFrame {
  time: number;
  // True to have libass redraw a frame that it already drew. False to reuse that frame.
  repaint?: boolean;
  // The share of the full resolution to draw at.
  scale?: number;
  // The background video's frame. The renderer closes it.
  frame?: MediaFrame | null;
}

interface RunningEffect {
  id: string;
  effect: Effect<OptionSchema, unknown>;
  prepared: unknown;
  programs: EffectPrograms | null;
  // The plugin's code. It is unset for a built-in effect.
  source?: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class FrameRenderer {
  private gl!: WebGL2RenderingContext;
  private passes!: Passes;
  private spritePass!: SpritePass;
  private renderer!: ASSRenderer;
  private canvas!: OffscreenCanvas;
  private fullSize = { width: 0, height: 0 };
  private size = { width: 0, height: 0 };
  /**
   * The size that libass draws the text at.
   */
  private textSize = { width: 0, height: 0 };
  /**
   * `front` and `back` are swapped after each stage, and so are `text` and `textBack`
   * after each text shader. `background` is the background before any effect.
   */
  private targets: Record<"front" | "back" | "text" | "textBack" | "background", Target> | null =
    null;
  /**
   * The leaving lines. It is a single transparent pixel while the subtitles don't have them.
   */
  private leaving: { target: Target; width: number; height: number } | null = null;
  private input: CompositorInput | null = null;
  /**
   * The normal subtitles, drawn while no effect uses sprites.
   */
  private subtitles = "";
  /**
   * What libass has loaded: the normal subtitles or the sprite document.
   */
  private loadedTrack = "";
  private effects: RunningEffect[] = [];
  private color = "#000000";
  private fit: BackgroundFit = "fill";
  private media: { texture: WebGLTexture; width: number; height: number } | null = null;
  /**
   * The target that holds the last frame.
   */
  private lastFrame: Target | null = null;
  /**
   * The time of the text in the text target, which libass doesn't have to draw again.
   */
  private textTime: number | null = null;

  /**
   * The sandboxes of the plugins in use, by the plugin's source.
   */
  private readonly sandboxes = new Map<string, SandboxedEffect>();

  private onEffectError!: RendererOptions["onEffectError"];
  private onRunning!: RendererOptions["onRunning"];
  private running: string[] = [];

  async init({
    canvas,
    wasmUrl,
    subContent,
    fonts,
    defaultFont,
    onEffectError,
    onRunning,
    onContextLost,
  }: RendererOptions) {
    this.canvas = canvas;
    this.onEffectError = onEffectError;
    this.onRunning = onRunning;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) {
      throw new Error("WebGL2 isn't available");
    }
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", onContextLost);
    this.passes = new Passes(gl);
    this.spritePass = new SpritePass(gl);
    this.subtitles = subContent;
    this.loadedTrack = subContent;
    // JASSUB's renderer uses the canvas's existing context, and draws into the bound framebuffer.
    this.renderer = await new ASSRenderer(
      {
        wasmUrl,
        width: canvas.width,
        height: canvas.height,
        subUrl: undefined,
        subContent,
        fonts,
        availableFonts: {},
        defaultFont,
        debug: false,
        libassMemoryLimit: 0,
        libassGlyphLimit: 0,
        queryFonts: false,
      },
      async () => undefined,
      canvas,
    );
    if ((this.renderer._gpurender as WebGL2Renderer).gl !== gl) {
      throw new Error("JASSUB's renderer doesn't draw on the compositor's context");
    }
  }

  async addFonts(fonts: string[]) {
    await this.renderer.addFonts(fonts);
    this.textTime = null;
  }

  setTrack(content: string) {
    this.subtitles = content;
    this.loadTrack();
  }

  /**
   * Loads into libass what the current input needs.
   */
  private loadTrack() {
    this.loadedTrack = this.input?.sprites?.ass ?? this.subtitles;
    this.renderer.setTrack(this.loadedTrack);
    this.textTime = null;
  }

  async setInput(input: CompositorInput | null) {
    this.deletePrograms(this.effects);
    this.effects = [];
    this.input = input;
    if ((input?.sprites?.ass ?? this.subtitles) !== this.loadedTrack) {
      this.loadTrack();
    }
    if (input) {
      const { scene, layout } = input;
      this.passes.setSyllables(syllableTable(scene, layout), scene.syllables.length);
    }
    const used = new Set(input?.effects.map(({ source }) => source));
    for (const [source, sandboxed] of this.sandboxes) {
      if (!used.has(source)) {
        sandboxed.dispose();
        this.sandboxes.delete(source);
      }
    }
    for (const compositorEffect of input?.effects ?? []) {
      try {
        const running = await this.start(compositorEffect, input!);
        if (running) this.effects.push(running);
      } catch (error) {
        this.onEffectError(compositorEffect.id, messageOf(error));
        this.dropSandbox(compositorEffect.source);
      }
      this.setRunning([]);
    }
  }

  private setRunning(plugins: string[]) {
    if (plugins.length > 0 || this.running.length > 0) {
      this.running = plugins;
      this.onRunning(plugins);
    }
  }

  /**
   * Prepares an effect for drawing. Returns null when the app doesn't have it.
   */
  private async start(
    { id, options, features, source }: CompositorEffect,
    { scene, layout }: CompositorInput,
  ): Promise<RunningEffect | null> {
    const effect =
      source === undefined
        ? EFFECTS.find((candidate) => candidate.id === id)
        : await this.sandboxedEffect(id, source);
    if (!effect) {
      return null;
    }
    const prepared = effect.prepare({
      scene,
      layout,
      options: options as OptionValues<OptionSchema>,
      features,
    });
    const programs = effect.shaders
      ? this.passes.compileEffect(
          effect.shaders,
          features,
          featureTable,
          effect.instances?.(prepared) ?? null,
          (message) => this.onEffectError(id, `a shader doesn't compile: ${message}`),
        )
      : null;
    return { id, effect, prepared, programs, source };
  }

  /**
   * Gets a plugin's effect from its sandbox.
   * The sandbox is kept until the plugin fails or is no longer used.
   * The plugin counts as running from here on.
   */
  private async sandboxedEffect(
    id: string,
    source: string,
  ): Promise<Effect<OptionSchema, unknown>> {
    let sandboxed = this.sandboxes.get(source);
    if (!sandboxed) {
      const { loadSandboxedEffect } = await import("@/lib/effects/sandbox/quickjsEffect");
      this.setRunning([id]);
      sandboxed = await loadSandboxedEffect(source);
      this.sandboxes.set(source, sandboxed);
    }
    this.setRunning([id]);
    return sandboxed.effect as Effect<OptionSchema, unknown>;
  }

  /**
   * Removes the sandbox of a plugin that failed, since the sandbox may be broken.
   * The next input loads the plugin again.
   */
  private dropSandbox(source: string | undefined) {
    if (source !== undefined) {
      this.sandboxes.get(source)?.dispose();
      this.sandboxes.delete(source);
    }
  }

  private deletePrograms(effects: RunningEffect[]) {
    for (const { programs } of effects) {
      if (programs) this.passes.deleteEffect(programs);
    }
  }

  /**
   * Runs every effect at a time.
   * An effect that fails is stopped until the next input, so that the others can still draw.
   */
  private frameOutputs(time: number): FrameOutput[] {
    const failed: RunningEffect[] = [];
    const outputs = this.effects.flatMap((running) => {
      if (running.source !== undefined) {
        this.setRunning([running.id]);
      }
      try {
        return [running.effect.frame(time, running.prepared)];
      } catch (error) {
        failed.push(running);
        this.onEffectError(running.id, messageOf(error));
        this.dropSandbox(running.source);
        return [];
      }
    });
    this.deletePrograms(failed);
    this.effects = this.effects.filter((running) => !failed.includes(running));
    // The GPU runs the plugins' shaders until the frame is read back.
    const drawing = this.effects.filter(({ source, programs }) => source !== undefined && programs);
    this.setRunning(drawing.map(({ id }) => id));
    return outputs;
  }

  setBackground(color: string, fit: BackgroundFit, image: ImageBitmap | null) {
    this.color = color;
    this.fit = fit;
    this.setMedia(image, true);
  }

  private setMedia(source: MediaFrame | null, still: boolean) {
    if (!source) {
      if (this.media) this.gl.deleteTexture(this.media.texture);
      this.media = null;
      return;
    }
    const [width, height] =
      "displayWidth" in source
        ? [source.displayWidth, source.displayHeight]
        : [source.width, source.height];
    const texture = this.passes.uploadMedia(source, this.media?.texture ?? null, still);
    this.media = { texture, width, height };
    source.close();
  }

  resize(width: number, height: number) {
    this.fullSize = { width, height };
  }

  /**
   * Resizes the canvas and the targets to a share of the full resolution.
   */
  private resizeTo(scale: number) {
    const width = Math.max(1, Math.round(this.fullSize.width * scale));
    const height = Math.max(1, Math.round(this.fullSize.height * scale));
    if (!this.targets || width !== this.size.width || height !== this.size.height) {
      this.size = { width, height };
      this.canvas.width = width;
      this.canvas.height = height;
      for (const target of Object.values(this.targets ?? {})) {
        this.passes.deleteTarget(target);
      }
      const target = () => this.passes.createTarget(width, height);
      this.targets = {
        front: target(),
        back: target(),
        text: target(),
        textBack: target(),
        background: target(),
      };
      // The canvas already has its new size, so JASSUB's renderer won't update its own uniform.
      const { program, u_resolution } = this.renderer._gpurender as WebGL2Renderer;
      this.gl.useProgram(program);
      this.gl.uniform2f(u_resolution, width, height);
      this.textTime = null;
    }
    const leavingSize = this.input?.sprites?.hasLeaving ? this.size : { width: 1, height: 1 };
    if (
      !this.leaving ||
      leavingSize.width !== this.leaving.width ||
      leavingSize.height !== this.leaving.height
    ) {
      if (this.leaving) this.passes.deleteTarget(this.leaving.target);
      const target = this.passes.createTarget(leavingSize.width, leavingSize.height);
      this.leaving = { target, ...leavingSize };
    }
    const enlarged = this.input?.sprites?.scale ?? 1;
    const textSize = { width: Math.round(width * enlarged), height: Math.round(height * enlarged) };
    if (textSize.width !== this.textSize.width || textSize.height !== this.textSize.height) {
      this.textSize = textSize;
      this.renderer._wasm.resizeCanvas(textSize.width, textSize.height, 0, 0);
      this.textTime = null;
    }
  }

  private drawText(time: number, target: Target, outputs: FrameOutput[]) {
    if (this.input?.sprites) {
      this.drawSprites(time, target, this.input, outputs);
    } else {
      this.drawSubtitles(time, target);
    }
  }

  /**
   * Draws the lyrics with libass, unless the target already holds them.
   * JASSUB's renderer only sets its WebGL state once, so that state is restored first.
   */
  private drawSubtitles(time: number, target: Target) {
    if (time === this.textTime) {
      return;
    }
    const { gl } = this;
    const { program, vao, texArray } = this.renderer._gpurender as WebGL2Renderer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.size.width, this.size.height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.renderer._draw(time, this.textTime === null);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.textTime = time;
  }

  /**
   * Draws the lyrics with each syllable where the effects place it, and the leaving lines apart.
   * libass draws every frame, so that the highlight and the fades match the normal subtitles.
   */
  private drawSprites(
    time: number,
    target: Target,
    { scene, layout, sprites }: CompositorInput,
    outputs: FrameOutput[],
  ) {
    const images: ASSImage[] = this.renderer._wasm.rawRender(time, 1) ?? [];
    const placed = placements(
      outputs.map((output) => output.sprites),
      layout,
    );
    const isLeaving = ({ color }: ASSImage) => decodeSpriteColor(color >>> 8).leaving;
    const draw = (drawn: ASSImage[], into: Target) =>
      this.spritePass.draw(
        drawn,
        // JASSUB's worker keeps its memory here. The buffer changes when the memory grows.
        (self as unknown as { WASMMEMORY: WebAssembly.Memory }).WASMMEMORY.buffer,
        sprites!.colors,
        placed,
        scene.canvas,
        this.textSize,
        into,
        this.size,
      );
    if (sprites!.hasLeaving) {
      draw(
        images.filter((image) => !isLeaving(image)),
        target,
      );
      draw(images.filter(isLeaving), this.leaving!.target);
    } else {
      draw(images, target);
    }
    this.textTime = null;
  }

  render({ time, repaint = false, scale = 1, frame = null }: RenderedFrame) {
    if (frame) {
      this.setMedia(frame, false);
    }
    if (this.fullSize.width === 0 || this.fullSize.height === 0) {
      return;
    }
    if (repaint) {
      this.textTime = null;
    }
    this.resizeTo(scale);
    const { passes, size, input } = this;
    const { text, textBack, background } = this.targets!;
    let { front, back } = this.targets!;
    const swap = () => ([front, back] = [back, front]);

    const outputs = this.frameOutputs(time);
    this.drawText(time, text, outputs);
    passes.drawBackground(this.media, this.color, this.fit !== "fit", background, size);
    passes.drawCopy(background.texture, front, size, false);

    let lyrics = text;
    if (input) {
      const inputs: FrameInputs = {
        ...size,
        time,
        scene: input.scene,
        background: background.texture,
        text: text.texture,
        leaving: this.leaving!.target.texture,
      };
      const { canvas } = input.scene;
      const each = (draw: (running: RunningEffect, index: number) => void) =>
        this.effects.forEach(draw);
      const stage = (name: "background" | "final") =>
        each(({ programs }, i) => {
          if (programs?.[name]) {
            const uniforms = outputs[i].uniforms ?? {};
            passes.drawStage(programs[name], programs, front.texture, back, inputs, uniforms);
            swap();
          }
        });
      stage("background");
      each((_, i) => passes.drawShapes(outputs[i].underlay ?? [], canvas, front, size));
      // The first text shader reads the picture that libass drew, which is kept for the next frame.
      let spare = [textBack, back];
      for (const i of textShaderOrder(this.effects.map(({ effect }) => effect))) {
        const { programs } = this.effects[i];
        if (programs?.text) {
          const [target] = spare;
          const uniforms = outputs[i].uniforms ?? {};
          passes.drawStage(programs.text, programs, lyrics.texture, target, inputs, uniforms);
          spare = [...spare.slice(1), target];
          lyrics = target;
        }
      }
      passes.drawCopy(lyrics.texture, front, size, true);
      each(({ programs }, i) => {
        passes.drawShapes(outputs[i].overlay ?? [], canvas, front, size);
        if (programs) {
          passes.drawOverlay(programs, front, inputs, outputs[i].uniforms ?? {});
        }
      });
      stage("final");
    } else {
      passes.drawCopy(lyrics.texture, front, size, true);
    }
    passes.drawCopy(front.texture, null, size, false);
    this.lastFrame = front;
  }

  /**
   * Reads back the last frame in NV12 format, for an encoder.
   */
  readNv12(): Uint8Array<ArrayBuffer> {
    const bytes = this.passes.readNv12(this.lastFrame!.texture, this.size);
    this.setRunning([]);
    return bytes;
  }

  /**
   * Waits until the GPU has drawn the frame.
   */
  async finish(): Promise<void> {
    const { gl } = this;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    // A blocking wait, such as readPixels, freezes the page for 10 seconds in Firefox
    // when the browser takes a picture of the canvas in the meantime.
    while (
      fence &&
      !gl.isContextLost() &&
      gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    gl.deleteSync(fence);
    this.setRunning([]);
  }
}
