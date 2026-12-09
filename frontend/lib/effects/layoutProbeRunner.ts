// Runs a layout probe in hidden JASSUB renderers.

import JASSUB from "jassub";
import { DEFAULT_FONT } from "@/lib/rendererFonts";
import type { Box } from ".";
import {
  coverageMismatch,
  idBoxes,
  LayoutProbeDocument,
  probeTimes,
  toScriptUnits,
} from "./layoutProbe";

export interface LayoutProbeResult {
  // Indexed like the document's syllables. A box is null for a syllable that draws nothing.
  boxes: (Box | null)[];
  renders: number;
  milliseconds: number;
  // The number of pixels that only one of the two documents covers.
  // It is 0 when the id colors didn't change the layout.
  mismatchedPixels: number;
  inkedPixels: number;
  // The furthest that any syllable's box moved between two renders, in script units.
  drift: number;
}

// A probe this slow has most likely hung, and the export would wait for it forever.
// The longest song measured took under 2 s.
const PROBE_TIMEOUT_MS = 60_000;

interface Capture {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Create an off-screen renderer that draws at exactly width by height pixels.
 * The renderer takes its size from its canvas's CSS box, so the box is set to match.
 */
async function createHiddenRenderer(
  subContent: string,
  fonts: string[],
  width: number,
  height: number,
  created: JASSUB[],
): Promise<JASSUB> {
  const canvas = document.createElement("canvas");
  const ratio = window.devicePixelRatio || 1;
  Object.assign(canvas.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    width: `${width / ratio}px`,
    height: `${height / ratio}px`,
    visibility: "hidden",
    pointerEvents: "none",
  });
  document.body.appendChild(canvas);
  const renderer = new JASSUB({
    canvas,
    subContent,
    fonts,
    defaultFont: DEFAULT_FONT,
    availableFonts: {},
    queryFonts: false,
  });
  created.push(renderer);
  await renderer.ready;
  // The renderer takes its aspect ratio from the last manualRender.
  // Without one, a resize from its ResizeObserver gives libass an empty frame,
  // and every capture comes back empty.
  await renderer.manualRender(
    { mediaTime: 0, width, height, expectedDisplayTime: performance.now() },
    true,
  );
  await renderer.resize(false, width, height);
  return renderer;
}

async function capture(renderer: JASSUB, time: number): Promise<Capture> {
  // _drawCapture is a test hook of JASSUB's worker, so any release may change it.
  const result = await renderer.renderer._drawCapture(time);
  if (!result) {
    throw new Error("The renderer returned no capture");
  }
  return result as Capture;
}

/**
 * Measure where libass draws each syllable of the document.
 * Throws when the renderer fails or the probe takes too long.
 */
export async function runLayoutProbe(
  document: LayoutProbeDocument,
  fonts: string[],
  width = 1280,
  height = 720,
): Promise<LayoutProbeResult> {
  const renderers: JASSUB[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The layout probe took over ${PROBE_TIMEOUT_MS / 1000} s`)),
      PROBE_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([measure(document, fonts, width, height, renderers), timeout]);
  } finally {
    clearTimeout(timer);
    // destroy() waits until the renderer is ready, so it never returns for a renderer that hung.
    for (const renderer of renderers) {
      renderer.destroy().catch(() => {});
    }
  }
}

/**
 * Run the probe.
 * Each renderer is added to `renderers` as soon as it exists, so that the caller can destroy it
 * even if the probe hangs.
 */
async function measure(
  document: LayoutProbeDocument,
  fonts: string[],
  width: number,
  height: number,
  renderers: JASSUB[],
): Promise<LayoutProbeResult> {
  const started = performance.now();
  const { syllables } = document;
  const times = probeTimes(syllables);
  const byId = new Map<number, number[]>();
  syllables.forEach((syllable, index) => {
    byId.set(syllable.id, [...(byId.get(syllable.id) ?? []), index]);
  });
  const countInIds = new Set(syllables.filter((s) => s.countIn).map((s) => s.id));
  const boxes: (Box | null)[] = syllables.map(() => null);
  let mismatchedPixels = 0;
  let inkedPixels = 0;
  let drift = 0;

  const [probe, reference] = await Promise.all([
    createHiddenRenderer(document.probe, fonts, width, height, renderers),
    createHiddenRenderer(document.reference, fonts, width, height, renderers),
  ]);
  for (const time of times) {
    const probeCapture = await capture(probe, time);
    const referenceCapture = await capture(reference, time);
    const mismatch = coverageMismatch(probeCapture.data, referenceCapture.data, (id) =>
      countInIds.has(id),
    );
    mismatchedPixels += mismatch.mismatched;
    inkedPixels += mismatch.inked;
    for (const [id, pixelBox] of idBoxes(probeCapture.data, probeCapture.width)) {
      const index = byId
        .get(id)
        ?.find((i) => syllables[i].shownFrom <= time && time < syllables[i].shownUntil);
      if (index === undefined) {
        continue;
      }
      const box = toScriptUnits(pixelBox, probeCapture.width);
      const seen = boxes[index];
      if (seen) {
        drift = Math.max(
          drift,
          Math.abs(seen.x0 - box.x0),
          Math.abs(seen.y0 - box.y0),
          Math.abs(seen.x1 - box.x1),
          Math.abs(seen.y1 - box.y1),
        );
      } else {
        boxes[index] = box;
      }
    }
  }
  return {
    boxes,
    renders: times.length,
    milliseconds: Math.round(performance.now() - started),
    mismatchedPixels,
    inkedPixels,
    drift,
  };
}
