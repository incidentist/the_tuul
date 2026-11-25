import { describe, expect, it, vi } from "vitest";
import { DEFAULT_KARAOKE_OPTIONS } from "@/lib/timing";
import { TimedSegment } from "@/lib/timedSegments";
import { createLayoutProbe, LayoutProbeDocument } from "./layoutProbe";
import {
  compositorInput,
  effectEvents,
  memoizedEffectEvents,
  ProbedLayout,
  reuseProbe,
  withEffectEvents,
} from "./pipeline";
import type { EffectFeatures } from "./features";
import { activeEffects } from "./settings";

// Built-in effects of every kind.
vi.mock("./registry", async () => {
  const modules = await Promise.all([
    import("../../../plugins/bouncing-ball"),
    import("../../../plugins/lyric-smoke"),
    import("../../../plugins/syllable-sparks"),
    import("../../../plugins/vocal-level"),
    import("../../../plugins/vocal-pulse"),
    import("../../../plugins/vocal-swell"),
  ]);
  return { EFFECTS: modules.map((module) => module.default) };
});

const SEGMENTS: TimedSegment[] = [
  { text: "Bra/", start: 4, end: 4.3 },
  { text: "zo_", start: 4.3, end: 4.8 },
  { text: "lum", start: 5, end: 5.6 },
];

function document(segments = SEGMENTS): LayoutProbeDocument {
  const options = DEFAULT_KARAOKE_OPTIONS;
  return createLayoutProbe([{ voice: "", segments, options }], 20, "Title", "Artist")!;
}

/**
 * Fake a probe of the document that found its syllables side by side on one row.
 */
function probed(probeDocument = document()): ProbedLayout {
  const boxes = probeDocument.syllables.map((_, i) => ({
    x0: 100 + 60 * i,
    y0: 300,
    x1: 150 + 60 * i,
    y1: 330,
  }));
  const probe = {
    boxes,
    renders: 1,
    milliseconds: 0,
    mismatchedPixels: 0,
    inkedPixels: 0,
    drift: 0,
  };
  return { document: probeDocument, fonts: FONTS, probe };
}

const FONTS = { "Trebuchet MS": "blob:trebuchet" };

const BALL = activeEffects([{ id: "bouncing-ball", version: "1.0.0", enabled: true, options: {} }]);
const METER = activeEffects([{ id: "vocal-level", version: "1.0.0", enabled: true, options: {} }]);
const SWELL = activeEffects([{ id: "vocal-swell", version: "1.0.0", enabled: true, options: {} }]);
const PULSE = activeEffects([{ id: "vocal-pulse", version: "1.0.0", enabled: true, options: {} }]);

// The meter's loudness, as if it was computed from the song.
const LOADED: EffectFeatures = {
  "vocal-level": {
    level: {
      kind: "loudness",
      source: "song",
      rate: 50,
      width: 1,
      data: Float32Array.from({ length: 500 }, (_, i) => (i % 50) / 50),
    },
    bands: null,
  },
};

describe("reuseProbe", () => {
  it("reuses a probe for a document that draws the same, with that document's scene", () => {
    const earlier = probed();
    const later = document();
    later.scene.syllables[0] = { ...later.scene.syllables[0], start: 4.001 };

    expect(reuseProbe(earlier, later, { ...FONTS })).toEqual({ ...earlier, document: later });
  });

  it("drops a probe for a document that draws something else", () => {
    const moved = document([{ ...SEGMENTS[0], start: 3.5 }, ...SEGMENTS.slice(1)]);

    expect(reuseProbe(probed(), moved, FONTS)).toBeNull();
    expect(reuseProbe(null, moved, FONTS)).toBeNull();
  });

  it("drops a probe that used other font files", () => {
    expect(reuseProbe(probed(), document(), { "Trebuchet MS": "blob:replaced" })).toBeNull();
    expect(reuseProbe(probed(), document(), { ...FONTS, Georgia: "blob:georgia" })).toBeNull();
  });
});

describe("effectEvents", () => {
  it("draws each effect's overlay on a layer of its own, named after it", () => {
    const { underlay, overlay } = effectEvents(probed(), BALL);

    expect(underlay).toEqual([]);
    expect(overlay.length).toBeGreaterThan(0);
    for (const event of overlay) {
      expect(event).toMatch(/^Dialogue: 10,[^,]+,[^,]+,[^,]+,bouncing-ball,/);
    }
  });

  it("draws each effect's underlay on the lyrics' layer", () => {
    const { underlay, overlay } = effectEvents(probed(), PULSE);

    expect(overlay).toEqual([]);
    expect(underlay.length).toBeGreaterThan(0);
    for (const event of underlay) {
      expect(event).toMatch(/^Dialogue: 0,[^,]+,[^,]+,[^,]+,vocal-pulse,/);
    }
  });

  it("draws nothing without effects", () => {
    expect(effectEvents(probed(), [])).toEqual({ underlay: [], overlay: [] });
  });

  it("passes each effect the features loaded so far", () => {
    expect(effectEvents(probed(), METER).overlay).toEqual([]);
    const { overlay } = effectEvents(probed(), METER, LOADED);
    expect(overlay.length).toBeGreaterThan(0);
    expect(overlay[0]).toMatch(/^Dialogue: 10,[^,]+,[^,]+,[^,]+,vocal-level,/);
  });
});

describe("compositorInput", () => {
  const NEEDED = { force: false, isProbeCurrent: true };
  const SPARKS = activeEffects([
    { id: "syllable-sparks", version: "1.0.0", enabled: true, options: {} },
  ]);

  it("is null when no effect needs the compositor, unless it is forced", () => {
    const always = { force: true, isProbeCurrent: true };

    expect(compositorInput(probed(), BALL, {}, NEEDED)).toBeNull();
    expect(compositorInput(probed(), BALL, {}, always)?.effects.map(({ id }) => id)).toEqual([
      "bouncing-ball",
    ]);
  });

  it("includes every effect and its features when one of them has shaders", () => {
    const input = compositorInput(probed(), [...METER, ...SPARKS], LOADED, NEEDED)!;

    expect(input.effects.map(({ id }) => id)).toEqual(["vocal-level", "syllable-sparks"]);
    expect(input.effects[0].features.level).toMatchObject({ kind: "loudness", start: 4 });
    expect(input.effects[1].features).toEqual({});
    expect(input.layout.boxes).toHaveLength(input.scene.syllables.length);
    expect(input.sprites).toBeNull();
  });

  it("includes the sprites when an effect uses them", () => {
    const probedLayout = probed();
    const { sprites } = compositorInput(probedLayout, SWELL, {}, NEEDED)!;

    expect(sprites).toEqual({
      ...probedLayout.document.sprites(),
      scale: 2,
      hasLeaving: false,
    });
    expect(sprites!.colors).toHaveLength(4 * probedLayout.document.scene.syllables.length);
  });

  it("includes the leaving lines when an effect replaces the fade-outs", () => {
    const probedLayout = probed();
    const smoke = activeEffects([
      { id: "lyric-smoke", version: "1.0.0", enabled: true, options: {} },
    ]);
    const { sprites } = compositorInput(probedLayout, [...SWELL, ...smoke], {}, NEEDED)!;

    expect(sprites).toEqual({
      ...probedLayout.document.sprites(3),
      scale: 2,
      hasLeaving: true,
    });
    expect(sprites!.ass).not.toBe(probedLayout.document.sprites().ass);
  });

  it("leaves out the sprites of an outdated document", () => {
    const older = { force: false, isProbeCurrent: false };

    expect(compositorInput(probed(), SWELL, {}, older)).toMatchObject({ sprites: null });
  });
});

describe("memoizedEffectEvents", () => {
  it("only runs the effects again when their inputs change", () => {
    const events = memoizedEffectEvents();
    const earlier = probed();
    const first = events(earlier, BALL);

    expect(events(reuseProbe(earlier, document(), FONTS)!, BALL)).toBe(first);
    const bigger = activeEffects([
      { id: "bouncing-ball", version: "1.0.0", enabled: true, options: { radius: 5 } },
    ]);
    expect(events(earlier, bigger)).not.toEqual(first);
    expect(events(earlier, BALL)).toEqual(first);
  });

  it("runs the effects again once their features are loaded", () => {
    const events = memoizedEffectEvents();
    const earlier = probed();

    expect(events(earlier, METER, {}).overlay).toEqual([]);
    expect(events(earlier, METER, LOADED).overlay.length).toBeGreaterThan(0);
  });
});

describe("withEffectEvents", () => {
  it("puts the underlay before the subtitles' own events, and the overlay after them", () => {
    const events = (underlay: string[], overlay: string[]) => ({ underlay, overlay });

    expect(withEffectEvents("[Events]\nDialogue: a\n\n", events([], ["Dialogue: b"]))).toBe(
      "[Events]\nDialogue: a\nDialogue: b\n",
    );
    expect(
      withEffectEvents(
        "[Events]\nFormat: x\nDialogue: a\nDialogue: b\n",
        events(["Dialogue: u"], ["Dialogue: o"]),
      ),
    ).toBe("[Events]\nFormat: x\nDialogue: u\nDialogue: a\nDialogue: b\nDialogue: o\n");
    expect(withEffectEvents("[Events]\n", events(["Dialogue: u"], []))).toBe(
      "[Events]\nDialogue: u\n",
    );
    expect(withEffectEvents("[Events]\n", events([], []))).toBe("[Events]\n");
    expect(withEffectEvents("", events([], ["Dialogue: b"]))).toBe("");
  });
});
