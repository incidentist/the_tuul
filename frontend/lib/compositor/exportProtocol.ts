// The messages between the page and the export's worker.

import type { BackgroundFit } from "@/lib/timing";
import type { PictureCodec, PictureFormat } from "./exportFrames";
import type { CompositorInput } from "./inputs";

export type ToExport =
  // Checks whether the browser can encode the format with the codec.
  | { type: "probe"; format: PictureFormat; codec: PictureCodec }
  | {
      type: "render";
      format: PictureFormat;
      codec: PictureCodec;
      durationSeconds: number;
      input: CompositorInput;
      wasmUrl: string;
      subContent: string;
      fonts: string[];
      defaultFont: string;
      background: {
        color: string;
        fit: BackgroundFit;
        image: ImageBitmap | null;
        video: Blob | null;
      };
    };

export type FromExport =
  // The worker has loaded, and is trying the encoder.
  | { type: "probing" }
  | { type: "probed" }
  | { type: "progress"; share: number }
  | { type: "effectError"; effect: string; message: string }
  // The plugins that are now running, any of which could hang. The list is empty when none is.
  | { type: "running"; plugins: string[] }
  | { type: "done"; buffer: ArrayBuffer }
  | { type: "failed"; message: string };
