// The messages between the page and the compositor's worker.

import type { BackgroundFit } from "@/lib/timing";
import type { CompositorInput } from "./inputs";

export type MediaFrame = ImageBitmap | VideoFrame;

export type ToCompositor =
  | {
      type: "init";
      canvas: OffscreenCanvas;
      wasmUrl: string;
      subContent: string;
      fonts: string[];
      defaultFont: string;
    }
  | { type: "fonts"; id: number; fonts: string[] }
  | { type: "track"; content: string }
  | { type: "input"; input: CompositorInput | null }
  | { type: "background"; color: string; fit: BackgroundFit; image: ImageBitmap | null }
  | { type: "resize"; width: number; height: number }
  // `scale` is the share of the full resolution to draw at.
  // `frame` is the background video's frame.
  | { type: "render"; time: number; repaint: boolean; scale: number; frame: MediaFrame | null };

export type FromCompositor =
  | { type: "ready" }
  | { type: "fonts"; id: number }
  // The time it took to draw the frame, including the GPU's work.
  | { type: "rendered"; milliseconds: number }
  // The effect failed and is stopped until the next input,
  // or one of its shaders doesn't compile and is left out.
  | { type: "effectError"; effect: string; message: string }
  // The plugins that are now running, any of which could hang. The list is empty when none is.
  | { type: "running"; plugins: string[] }
  // The compositor can't continue, for example because the GPU context was lost.
  | { type: "failed"; message: string };
