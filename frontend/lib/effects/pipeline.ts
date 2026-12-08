// Measures where the lyrics are drawn, and prepares the effects that are drawn over them.

import { fontFilesFor } from "@/lib/rendererFonts";
import type { Effect, Layout, Scene } from ".";
import { assEvents, EffectEvents } from "./assBackend";
import type { CompositorInput } from "@/lib/compositor/inputs";
import { TEXT_SCALE } from "@/lib/compositor/sprites";
import { EffectFeatures, featureTracks } from "./features";
import { isInstalledPlugin } from "./installed";
import type { LayoutOverlay } from "./layoutOverlay";
import type { LayoutProbeDocument } from "./layoutProbe";
import { LayoutProbeResult, runLayoutProbe } from "./layoutProbeRunner";
import type { ActiveEffect } from "./settings";

// Set this in local storage to draw each syllable's box over the Submit preview.
const LAYOUT_BOXES_KEY = "toul:layout-boxes";

// Set in local storage while the Submit preview draws each voice's pages and lanes.
const LAYOUT_PAGES_KEY = "toul:layout-pages";

// Set this in local storage to show the debugging effects on the Submit tab.
const DEBUG_EFFECTS_KEY = "toul:debug-effects";

// Effects are sampled until this long after the last row disappears.
const TAIL_SECONDS = 1;

// Set this in local storage to draw the preview with the compositor even if no effect needs it.
const COMPOSITOR_KEY = "toul:compositor";

// Each effect's overlay has its own layer, above the lyrics.
const FIRST_EFFECT_LAYER = 10;

const NO_EVENTS: EffectEvents = { underlay: [], overlay: [] };

function hasLocalStorageKey(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function showsLayoutBoxes(): boolean {
  return hasLocalStorageKey(LAYOUT_BOXES_KEY);
}

export function showsLayoutPages(): boolean {
  return hasLocalStorageKey(LAYOUT_PAGES_KEY);
}

/**
 * Remember whether the Submit preview draws each voice's pages and lanes, in this browser.
 */
export function rememberShowsLayoutPages(shows: boolean) {
  try {
    if (shows) {
      localStorage.setItem(LAYOUT_PAGES_KEY, "1");
    } else {
      localStorage.removeItem(LAYOUT_PAGES_KEY);
    }
  } catch {
    // Without local storage, the choice lasts until the page is reloaded.
  }
}

export function showsDebugEffects(): boolean {
  return hasLocalStorageKey(DEBUG_EFFECTS_KEY);
}

export function forcesCompositor(): boolean {
  return hasLocalStorageKey(COMPOSITOR_KEY);
}

export interface ProbedLayout {
  document: LayoutProbeDocument;
  // The font files that the probe used, by family name.
  fonts: Record<string, string>;
  probe: LayoutProbeResult;
}

/**
 * Measure where libass draws each syllable of the document.
 */
export async function probeLayout(
  document: LayoutProbeDocument,
  fonts: Record<string, string>,
): Promise<ProbedLayout> {
  const probe = await runLayoutProbe(document, await fontFilesFor(document.probe, fonts));
  const probed = { document, fonts, probe };
  console.info(`Layout probe: ${probeCaption(probed)}`);
  return probed;
}

/**
 * Check whether a probe is also valid for another document and its fonts.
 */
export function probeMatches(
  probed: Pick<ProbedLayout, "document" | "fonts">,
  document: LayoutProbeDocument,
  fonts: Record<string, string>,
): boolean {
  const families = Object.keys(fonts);
  return (
    probed.document.probe === document.probe &&
    families.length === Object.keys(probed.fonts).length &&
    families.every((family) => probed.fonts[family] === fonts[family])
  );
}

/**
 * Get the probed layout for the document if the probe is valid for it, otherwise null.
 * The document's times may differ from the probe's by less than the centisecond ASS rounds to,
 * so the result has the new document.
 */
export function reuseProbe(
  probed: ProbedLayout | null,
  document: LayoutProbeDocument,
  fonts: Record<string, string>,
): ProbedLayout | null {
  return probed && probeMatches(probed, document, fonts) ? { ...probed, document } : null;
}

export interface AssBackendInputs {
  scene: Scene;
  layout: Layout;
  // Effects are sampled until this time.
  until: number;
  style: string;
}

/**
 * Get what the ASS backend needs to draw effects over the probed layout.
 */
export function assBackendInputs({ document, probe }: ProbedLayout): AssBackendInputs {
  const until =
    document.syllables.reduce((end, s) => Math.max(end, s.shownUntil), 0) + TAIL_SECONDS;
  // Effect events override every style property, so any style works.
  const style = /^Style:\s*([^,]+),/m.exec(document.probe)?.[1]?.trim() ?? "Default";
  return { scene: document.scene, layout: { boxes: probe.boxes }, until, style };
}

/**
 * Write every effect's ASS events, with the features loaded so far.
 */
export function effectEvents(
  probed: ProbedLayout,
  effects: ActiveEffect[],
  loaded: EffectFeatures = {},
): EffectEvents {
  if (effects.length === 0) {
    return NO_EVENTS;
  }
  const { scene, layout, until, style } = assBackendInputs(probed);
  return effects.reduce((events, { effect, options }, i) => {
    // Plugin code never runs on the page.
    if (isInstalledPlugin(effect)) {
      return events;
    }
    const features = featureTracks(effect, loaded, scene.timeMap);
    const prepared = effect.prepare({ scene, layout, options, features });
    const own = assEvents(effect, prepared, { until, style, layer: FIRST_EFFECT_LAYER + i });
    return {
      underlay: events.underlay.concat(own.underlay),
      overlay: events.overlay.concat(own.overlay),
    };
  }, NO_EVENTS);
}

/**
 * Check whether the effect can only be drawn by the compositor, not as ASS events.
 */
export function needsCompositor(effect: Effect): boolean {
  return Boolean(effect.shaders || effect.usesSprites || isInstalledPlugin(effect));
}

export interface CompositorInputOptions {
  // True to use the compositor even if ASS events can draw every effect.
  // False to use it only if an effect needs it.
  force: boolean;
  // True when the probe measured the current subtitles. False when it measured older subtitles,
  // whose outdated text must not be drawn as sprites.
  isProbeCurrent: boolean;
}

/**
 * Build the compositor's input, or return null when the compositor isn't needed.
 */
export function compositorInput(
  { document, probe }: ProbedLayout,
  effects: ActiveEffect[],
  loaded: EffectFeatures,
  { force, isProbeCurrent }: CompositorInputOptions,
): CompositorInput | null {
  if (!force && !effects.some(({ effect }) => needsCompositor(effect))) {
    return null;
  }
  const { scene } = document;
  const exitTime = Math.max(0, ...effects.map(({ effect }) => effect.exitTime ?? 0));
  const usesSprites = exitTime > 0 || effects.some(({ effect }) => effect.usesSprites);
  return {
    scene,
    layout: { boxes: probe.boxes },
    sprites:
      isProbeCurrent && usesSprites
        ? { ...document.sprites(exitTime), scale: TEXT_SCALE, hasLeaving: exitTime > 0 }
        : null,
    effects: effects.map(({ effect, options }) => ({
      id: effect.id,
      options,
      features: featureTracks(effect, loaded, scene.timeMap),
      ...(isInstalledPlugin(effect) && { source: effect.source }),
    })),
  };
}

/**
 * Create a version of `effectEvents` that reuses its last result while its inputs are unchanged.
 * The preview calls it on every change to the subtitles, such as each step of a color picker,
 * and the effects of a long song take tens of milliseconds to run.
 */
export function memoizedEffectEvents(): (
  probed: ProbedLayout,
  effects: ActiveEffect[],
  loaded?: EffectFeatures,
) => EffectEvents {
  let lastProbe: LayoutProbeResult | null = null;
  let lastLoaded: EffectFeatures | undefined;
  let lastKey = "";
  let lastEvents = NO_EVENTS;
  return (probed, effects, loaded) => {
    const key = JSON.stringify([
      probed.document.probe,
      probed.document.scene,
      effects.map(({ effect, options }) => [effect.id, effect.version, options]),
    ]);
    if (probed.probe !== lastProbe || loaded !== lastLoaded || key !== lastKey) {
      lastEvents = effectEvents(probed, effects, loaded);
      lastProbe = probed.probe;
      lastLoaded = loaded;
      lastKey = key;
    }
    return lastEvents;
  };
}

/**
 * Summarize the probe's diagnostics on one line.
 */
function probeCaption({ document, probe }: ProbedLayout): string {
  const boxed = probe.boxes.filter(Boolean).length;
  return (
    `${probe.renders} renders, ${probe.milliseconds} ms, ` +
    `${probe.mismatchedPixels}/${probe.inkedPixels} px differ, ` +
    `drift ${probe.drift.toFixed(2)}, ${boxed}/${document.syllables.length} boxed`
  );
}

/**
 * Get each syllable's box and the probe's diagnostics, for the debug overlay.
 */
export function layoutOverlay(probed: ProbedLayout): LayoutOverlay {
  const { scene, syllables } = probed.document;
  const boxes = probed.probe.boxes.flatMap((box, i) => {
    const { start, end } = scene.syllables[i];
    const { shownFrom, shownUntil, countIn } = syllables[i];
    return box ? [{ ...box, start, end, shownFrom, shownUntil, countIn }] : [];
  });
  return { boxes, pages: [], caption: probeCaption(probed) };
}

/**
 * Insert the underlay before the subtitles' own events, and the overlay after them.
 */
export function withEffectEvents(subtitles: string, { underlay, overlay }: EffectEvents): string {
  if (!subtitles || (underlay.length === 0 && overlay.length === 0)) {
    return subtitles;
  }
  const lines = (events: string[]) => events.map((event) => `${event}\n`).join("");
  const first = subtitles.search(/^Dialogue:/m);
  if (first < 0) {
    return `${subtitles.replace(/\n*$/, "\n")}${lines(underlay)}${lines(overlay)}`;
  }
  const withUnderlay = subtitles.slice(0, first) + lines(underlay) + subtitles.slice(first);
  return `${withUnderlay.replace(/\n*$/, "\n")}${lines(overlay)}`;
}
