// The page's side of the compositor. The preview can use it in place of JASSUB.

import JASSUB from "jassub";
import modernWasmUrl from "jassub/dist/wasm/jassub-worker-modern.wasm?url";
import wasmUrl from "jassub/dist/wasm/jassub-worker.wasm?url";
import { startEffectsWorker } from "@/lib/effectsWorker";
import type { BackgroundFit } from "@/lib/timing";
import { FULL_QUALITY, QUALITY_STEPS, updateGovernor } from "./governor";
import type { CompositorInput } from "./inputs";
import { PluginWatchdog } from "./pluginWatchdog";
import type { FromCompositor, MediaFrame, ToCompositor } from "./protocol";

export interface CompositorOptions {
  canvas: HTMLCanvasElement;
  subContent: string;
  fonts: string[];
  defaultFont: string;
  // Returns the background video's current frame, or null when the background isn't a video.
  videoFrame: () => Promise<MediaFrame | null>;
  // Called when an effect fails. The other effects are still drawn.
  onEffectError: (effect: string, message: string) => void;
  // Called when the compositor can't continue, with the plugins that caused the failure.
  // The list is empty when the cause isn't known.
  onFailed: (message: string, plugins: string[]) => void;
}

// A plugin that runs for this long has most likely hung.
const HANG_TIMEOUT_MS = 30_000;

// The worker may be loaded from a blob URL, and relative URLs can't be resolved against one.
const toAbsoluteUrls = (urls: string[]) => urls.map((url) => new URL(url, location.href).href);

export class Compositor {
  /**
   * Resolves once the first frame can be drawn.
   */
  readonly ready: Promise<void>;
  /**
   * The calls that the preview makes to JASSUB's worker.
   */
  readonly renderer = {
    addFonts: (fonts: string[]): Promise<void> => this.addFonts(fonts),
    setTrack: async (content: string): Promise<void> => this.post({ type: "track", content }),
  };

  private readonly worker: Worker;
  private readonly observer: ResizeObserver;
  private readonly fontCalls = new Map<number, () => void>();
  private lastFontCallId = 0;
  private governor = FULL_QUALITY;
  private isDrawing = false;
  /**
   * The frame to draw next, requested while another one was being drawn or too soon after it.
   */
  private pendingFrame: { time: number; repaint: boolean } | null = null;
  private frameTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Identifies the current background, so that frames and images of an earlier one are ignored.
   */
  private backgroundId = 0;
  private lastStarted = 0;
  private lastTime = 0;
  private destroyed = false;
  private readonly watchdog: PluginWatchdog;

  constructor(private readonly options: CompositorOptions) {
    const { canvas, subContent, fonts, defaultFont, onFailed } = options;
    const offscreen = canvas.transferControlToOffscreen();
    this.worker = startEffectsWorker("preview");
    let reject: (error: Error) => void = () => {};
    const fail = (message: string, plugins: string[] = []) => {
      reject(new Error(message));
      if (!this.destroyed) {
        this.destroy();
        onFailed(message, plugins);
      }
    };
    this.watchdog = new PluginWatchdog(HANG_TIMEOUT_MS, fail);
    this.ready = new Promise((resolve, rejectReady) => {
      reject = rejectReady;
      this.worker.onerror = (event) => fail(event.message);
      this.worker.onmessage = ({ data }: MessageEvent<FromCompositor>) => {
        switch (data.type) {
          case "ready":
            return resolve();
          case "failed":
            return fail(data.message);
          case "fonts":
            this.fontCalls.get(data.id)?.();
            this.fontCalls.delete(data.id);
            return;
          case "effectError":
            console.error(`The effect ${data.effect} failed: ${data.message}`);
            return this.options.onEffectError(data.effect, data.message);
          case "running":
            return this.watchdog.watch(data.plugins);
          case "rendered":
            return this.onFrameRendered(data.milliseconds);
        }
      };
    });
    // Failures are reported to `onFailed`, so nothing has to await this promise.
    this.ready.catch(() => {});
    JASSUB._test();
    const wasm = JASSUB._supportsSIMD ? modernWasmUrl : wasmUrl;
    this.post(
      {
        type: "init",
        canvas: offscreen,
        wasmUrl: new URL(wasm, import.meta.url).href,
        subContent,
        fonts: toAbsoluteUrls(fonts),
        defaultFont,
      },
      [offscreen],
    );
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
  }

  private post(message: ToCompositor, transfer: Transferable[] = []) {
    if (!this.destroyed) {
      this.worker.postMessage(message, transfer);
    }
  }

  private addFonts(fonts: string[]): Promise<void> {
    const id = ++this.lastFontCallId;
    const added = new Promise<void>((resolve) => this.fontCalls.set(id, resolve));
    this.post({ type: "fonts", id, fonts: toAbsoluteUrls(fonts) });
    return added;
  }

  private resize() {
    const { clientWidth, clientHeight } = this.options.canvas;
    const ratio = window.devicePixelRatio || 1;
    this.post({
      type: "resize",
      width: Math.round(clientWidth * ratio),
      height: Math.round(clientHeight * ratio),
    });
    this.draw(this.lastTime, true);
  }

  setInput(input: CompositorInput | null) {
    this.post({ type: "input", input });
    this.draw(this.lastTime, true);
  }

  async setBackground(color: string, fit: BackgroundFit, image: Blob | null) {
    const backgroundId = ++this.backgroundId;
    const bitmap = image ? await createImageBitmap(image) : null;
    if (backgroundId !== this.backgroundId) {
      bitmap?.close();
      return;
    }
    this.post({ type: "background", color, fit, image: bitmap }, bitmap ? [bitmap] : []);
    this.draw(this.lastTime, true);
  }

  async manualRender({ mediaTime }: { mediaTime: number }, repaint = false): Promise<void> {
    this.draw(mediaTime, repaint);
  }

  /**
   * Draws a frame, or keeps it for later while another one is being drawn.
   * Only the latest requested frame is kept.
   */
  private draw(time: number, repaint: boolean) {
    this.lastTime = time;
    this.pendingFrame = { time, repaint: repaint || (this.pendingFrame?.repaint ?? false) };
    if (this.isDrawing || this.frameTimer !== undefined || this.destroyed) {
      return;
    }
    const { frameMs } = QUALITY_STEPS[this.governor.step];
    const wait = this.lastStarted + frameMs - performance.now();
    if (wait > 1) {
      this.frameTimer = setTimeout(() => this.startFrame(), wait);
    } else {
      void this.startFrame();
    }
  }

  private async startFrame() {
    this.frameTimer = undefined;
    this.isDrawing = true;
    const { backgroundId } = this;
    let frame = await this.options.videoFrame().catch(() => null);
    // A frame of a background that has since been replaced would bring that background back.
    if (backgroundId !== this.backgroundId) {
      frame?.close();
      frame = null;
    }
    const { time, repaint } = this.pendingFrame!;
    this.pendingFrame = null;
    this.lastStarted = performance.now();
    const { scale } = QUALITY_STEPS[this.governor.step];
    this.post({ type: "render", time, repaint, scale, frame }, frame ? [frame] : []);
  }

  private onFrameRendered(milliseconds: number) {
    this.governor = updateGovernor(this.governor, milliseconds);
    this.isDrawing = false;
    if (this.pendingFrame) {
      this.draw(this.pendingFrame.time, this.pendingFrame.repaint);
    }
  }

  /**
   * The current step in QUALITY_STEPS. 0 is full quality.
   */
  get qualityStep(): number {
    return this.governor.step;
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    clearTimeout(this.frameTimer);
    this.watchdog.stop();
    this.observer.disconnect();
    this.options.canvas.remove();
    this.worker.terminate();
  }
}
