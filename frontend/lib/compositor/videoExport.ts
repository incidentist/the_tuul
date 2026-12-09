// The page's side of the export. A worker draws and encodes the video without sound.

import JASSUB from "jassub";
import modernWasmUrl from "jassub/dist/wasm/jassub-worker-modern.wasm?url";
import wasmUrl from "jassub/dist/wasm/jassub-worker.wasm?url";
import { backgroundKind } from "@/lib/background";
import { startEffectsWorker } from "@/lib/effectsWorker";
import { DEFAULT_FONT, fontFilesFor } from "@/lib/rendererFonts";
import type { BackgroundFit } from "@/lib/timing";
import { PICTURE_CODECS, PictureCodec, PictureFormat } from "./exportFrames";
import type { FromExport, ToExport } from "./exportProtocol";
import type { CompositorInput } from "./inputs";
import { PluginWatchdog } from "./pluginWatchdog";

export interface CompositorScene {
  input: CompositorInput;
  // They don't include the effects' events, because the compositor draws the effects.
  subtitles: string;
}

// An encoder that takes longer has most likely hung.
const PROBE_TIMEOUT_MS = 10_000;

// A plugin that runs for this long has most likely hung.
const HANG_TIMEOUT_MS = 60_000;

// An effect failed, so the video can't be made while it is enabled.
export class EffectError extends Error {
  name = "EffectError";

  constructor(
    message: string,
    readonly effectIds: string[],
  ) {
    super(message);
  }
}

function startWorker(): Worker {
  return startEffectsWorker("export");
}

/**
 * Check whether the browser can encode the format with the codec, by trying it.
 * Throws when the worker can't be loaded, since that says nothing about the encoder.
 */
function canEncode(format: PictureFormat, codec: PictureCodec): Promise<boolean> {
  const worker = startWorker();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<boolean>((resolve, reject) => {
    worker.onerror = () =>
      timer === undefined
        ? reject(new Error("The video encoder couldn't be loaded."))
        : resolve(false);
    worker.onmessage = ({ data }: MessageEvent<FromExport>) => {
      switch (data.type) {
        case "probing":
          timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS);
          return;
        case "probed":
          return resolve(true);
        case "failed":
          console.warn(`This browser can't encode ${codec}: ${data.message}`);
          return resolve(false);
      }
    };
    worker.postMessage({ type: "probe", format, codec } satisfies ToExport);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

const codecsByFormat = new Map<string, Promise<PictureCodec | null>>();

/**
 * Find the first codec that the browser can encode the format with, or null when there is none.
 * Throws when this can't be determined, and the next call tries again.
 */
export function findSupportedCodec(
  format: PictureFormat,
  canEncodeFormat: typeof canEncode = canEncode,
): Promise<PictureCodec | null> {
  const key = JSON.stringify(format);
  const cached = codecsByFormat.get(key);
  if (cached) {
    return cached;
  }
  const found = (async () => {
    for (const codec of PICTURE_CODECS) {
      if (await canEncodeFormat(format, codec)) {
        return codec;
      }
    }
    return null;
  })();
  codecsByFormat.set(key, found);
  found.catch(() => codecsByFormat.delete(key));
  return found;
}

export const CANNOT_ENCODE_MESSAGE = "This browser can't encode this video. Try another one.";
export const VP9_FALLBACK_MESSAGE = "This browser can't encode H.264, so the video will be in VP9.";

export interface RenderPictureOptions extends CompositorScene {
  format: PictureFormat;
  durationSeconds: number;
  // Every font the subtitles use, by family name.
  fonts: Record<string, string>;
  backgroundColor: string;
  backgroundFit: BackgroundFit;
  background: Blob | null;
  onProgress: (share: number) => void;
  signal?: AbortSignal;
}

export interface Picture {
  // An MP4 without sound.
  video: Uint8Array;
  codec: PictureCodec;
}

/**
 * Draw and encode the video without sound.
 */
export async function renderPicture({
  input,
  subtitles,
  format,
  durationSeconds,
  fonts,
  backgroundColor,
  backgroundFit,
  background,
  onProgress,
  signal,
}: RenderPictureOptions): Promise<Picture> {
  const codec = await findSupportedCodec(format);
  if (!codec) {
    throw new Error(CANNOT_ENCODE_MESSAGE);
  }
  const isImage = background !== null && backgroundKind(background) === "image";
  const [image, fontFiles] = await Promise.all([
    isImage ? createImageBitmap(background) : null,
    fontFilesFor(subtitles, fonts),
  ]);
  signal?.throwIfAborted();
  JASSUB._test();
  const wasm = JASSUB._supportsSIMD ? modernWasmUrl : wasmUrl;
  const worker = startWorker();
  let abort = () => {};
  let stopWatching = () => {};
  try {
    return await new Promise<Picture>((resolve, reject) => {
      abort = () => reject(signal!.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const watchdog = new PluginWatchdog(HANG_TIMEOUT_MS, (message, plugins) =>
        reject(new EffectError(message, plugins)),
      );
      stopWatching = () => watchdog.stop();
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessage = ({ data }: MessageEvent<FromExport>) => {
        switch (data.type) {
          case "progress":
            return onProgress(data.share);
          case "effectError":
            return reject(new EffectError(data.message, [data.effect]));
          case "running":
            return watchdog.watch(data.plugins);
          case "done":
            return resolve({ video: new Uint8Array(data.buffer), codec });
          case "failed":
            return reject(new Error(data.message));
        }
      };
      const message: ToExport = {
        type: "render",
        format,
        codec,
        durationSeconds,
        input,
        wasmUrl: new URL(wasm, import.meta.url).href,
        subContent: subtitles,
        fonts: fontFiles.map((url) => new URL(url, location.href).href),
        defaultFont: DEFAULT_FONT,
        background: {
          color: backgroundColor,
          fit: backgroundFit,
          image,
          video: isImage ? null : background,
        },
      };
      worker.postMessage(message, image ? [image] : []);
    });
  } finally {
    stopWatching();
    signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}
