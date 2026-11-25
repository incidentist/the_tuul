import { afterEach, describe, expect, it, vi } from "vitest";
import { SEPARATION_MODELS } from "@/lib/separationModels";
import { number } from ".";
import { installedEffects, toInstalledEffect } from "./installed";
import {
  activeEffects,
  EffectSetting,
  effectSetting,
  findEffect,
  missingPlugins,
  readEffectStack,
  sortInPlaces,
  withEffectSetting,
} from "./settings";

// Built-in effects, including one with another kind of option.
vi.mock("./registry", async () => {
  const modules = await Promise.all([
    import("../../../plugins/bouncing-ball"),
    import("../../../plugins/lyric-bloom"),
    import("../../../plugins/vocal-level"),
    import("../../../plugins/vocal-pulse"),
  ]);
  const { defineEffect, toggle } = await import(".");
  const glow = defineEffect({
    id: "glow",
    version: "1.0.0",
    name: "Glow",
    description: "A glow.",
    options: { soft: toggle({ label: "Soft", default: true }) },
    prepare: () => null,
    frame: () => ({}),
  });
  return { EFFECTS: [...modules.map((module) => module.default), glow] };
});

const BALL = findEffect("bouncing-ball")!;
const DEFAULTS = { landOn: "syllable", radius: 3, maxHeight: 12, fill: "#ffffff" };

const ball = (change: Partial<EffectSetting> = {}): EffectSetting => ({
  id: "bouncing-ball",
  version: BALL.version,
  enabled: true,
  options: { landOn: "word", radius: 4.5, maxHeight: 10, fill: "#ffcc00" },
  ...change,
});

const glow = (change: Partial<EffectSetting> = {}): EffectSetting => ({
  id: "glow",
  version: "1.0.0",
  enabled: true,
  options: { soft: false },
  ...change,
});

describe("the effect stack", () => {
  it("lists the enabled effects with their options resolved", () => {
    const [active] = activeEffects([ball({ options: { radius: 50, landOn: "line" } })]);

    expect(active.effect).toBe(BALL);
    expect(active.options).toEqual({ ...DEFAULTS, radius: 8 });
    expect(activeEffects([ball({ enabled: false })])).toEqual([]);
    expect(activeEffects([{ ...ball(), id: "gone" }])).toEqual([]);
  });

  it("returns disabled defaults for an effect that isn't in the stack", () => {
    expect(effectSetting([], BALL)).toEqual({
      id: "bouncing-ball",
      version: BALL.version,
      enabled: false,
      options: DEFAULTS,
    });
    expect(effectSetting([ball()], BALL)).toEqual(ball());
  });

  it("replaces an effect's entry where it is, and adds a new one at the end", () => {
    const off = glow({ enabled: false });

    expect(withEffectSetting([ball(), off], ball({ enabled: false }))).toEqual([
      ball({ enabled: false }),
      off,
    ]);
    expect(withEffectSetting([off], ball())).toEqual([off, ball()]);
  });

  it("adds a new entry where the order places it", () => {
    const gone = glow({ id: "gone" });
    const add = (order: string[]) =>
      withEffectSetting([gone, glow()], ball(), order).map(({ id }) => id);

    expect(add(["bouncing-ball", "glow"])).toEqual(["gone", "bouncing-ball", "glow"]);
    expect(add(["glow", "bouncing-ball"])).toEqual(["gone", "glow", "bouncing-ball"]);
    expect(add(["bouncing-ball", "other"])).toEqual(["gone", "glow", "bouncing-ball"]);
    expect(add(["glow"])).toEqual(["gone", "glow", "bouncing-ball"]);
  });

  it("sorts the items that are in the order, and leaves the others where they are", () => {
    const sort = (items: string, order: string) =>
      sortInPlaces([...items], [...order], (item) => item).join("");

    expect(sort("abc", "cab")).toBe("cab");
    expect(sort("axbyc", "cba")).toBe("cxbya");
    expect(sort("abc", "czx")).toBe("abc");
    expect(sort("abc", "")).toBe("abc");
  });

  it("leaves the other effects on when one is turned on", () => {
    expect(withEffectSetting([glow(), ball({ enabled: false })], ball())).toEqual([glow(), ball()]);
  });
});

describe("readEffectStack", () => {
  it("reads what the settings file writes", () => {
    const warnings: string[] = [];

    expect(readEffectStack([ball(), glow({ enabled: false })], "effects", warnings)).toEqual([
      ball(),
      glow({ enabled: false }),
    ]);
    expect(warnings).toEqual([]);
  });

  it("fills in the fields that a hand-written entry leaves out", () => {
    const warnings: string[] = [];

    expect(
      readEffectStack([{ id: "bouncing-ball", version: "1.0.0" }], "effects", warnings),
    ).toEqual([ball({ options: DEFAULTS })]);
    expect(warnings).toEqual([]);
  });

  it("skips each invalid value with a warning", () => {
    const warnings: string[] = [];
    const stack = readEffectStack(
      [
        "bouncing-ball",
        { id: "Sparkles", version: "1.0.0" },
        { id: "vocal-level" },
        { id: "vocal-pulse", version: "latest" },
        {
          id: "bouncing-ball",
          version: "1.0.0",
          enabled: "yes",
          speed: 2,
          options: { radius: 50, fill: "white", landOn: "line", spin: 1 },
        },
        { id: "bouncing-ball", version: "1.0.0" },
        { id: "glow", version: "1.0.0", options: { soft: "yes" } },
      ],
      "effects",
      warnings,
    );

    expect(stack).toEqual([ball({ options: DEFAULTS }), glow({ options: { soft: true } })]);
    expect(warnings).toEqual([
      "effects[0]: expected a mapping, ignoring it",
      'effects[1].id: no effect is named "Sparkles", ignoring it',
      "effects[2].version: expected a version like 1.0.0, ignoring the effect",
      "effects[3].version: expected a version like 1.0.0, ignoring the effect",
      "effects[4].speed: unknown setting, ignoring it",
      'effects[4].enabled: expected true or false, ignoring "yes"',
      "effects[4].options.radius: expected a number from 1 to 8, ignoring 50",
      'effects[4].options.fill: expected a color like "#ff00ff", ignoring "white"',
      'effects[4].options.landOn: expected syllable, word, ignoring "line"',
      "effects[4].options.spin: unknown option, ignoring it",
      "effects[5]: bouncing-ball is already listed, ignoring it",
      'effects[6].options.soft: expected true or false, ignoring "yes"',
    ]);
  });

  it("reads the tracks picked for an effect's features", () => {
    const warnings: string[] = [];
    const stack = readEffectStack(
      [
        {
          id: "vocal-pulse",
          version: "1.0.0",
          tracks: { level: "file:vocals/mine.wav", beat: "full" },
        },
        { id: "vocal-level", version: "1.0.0", tracks: { level: "full", bands: "somewhere" } },
        { id: "bouncing-ball", version: "1.0.0", tracks: "full" },
        { id: "lyric-bloom", version: "1.0.0", tracks: { level: "full", bands: "full" } },
      ],
      "effects",
      warnings,
    )!;

    expect(stack.map(({ tracks }) => tracks)).toEqual([
      { level: "file:vocals/mine.wav" },
      { level: "full" },
      undefined,
      { level: "full" },
    ]);
    expect(warnings).toEqual([
      "effects[0].tracks.beat: unknown feature, ignoring it",
      'effects[1].tracks.bands: expected full, a separation model or an uploaded file, ignoring "somewhere"',
      "effects[2].tracks: expected a mapping, ignoring it",
      "effects[3].tracks.bands: uses the track of level, ignoring it",
    ]);
    expect(activeEffects(stack).map(({ tracks }) => tracks)).toEqual([
      { level: "file:vocals/mine.wav" },
      { level: "full" },
      {},
      { level: "full" },
    ]);
  });

  it("reads a picked model with the kind of its stem", () => {
    const warnings: string[] = [];
    const tracks = { level: `backing:${SEPARATION_MODELS[0]}` };
    const stack = readEffectStack(
      [{ id: "vocal-pulse", version: "1.0.0", tracks }],
      "effects",
      warnings,
    )!;

    expect(stack[0].tracks).toEqual(tracks);
    expect(warnings).toEqual([]);
    readEffectStack(
      [{ id: "vocal-pulse", version: "1.0.0", tracks: { level: "backing:x" } }],
      "effects",
      warnings,
    );
    expect(warnings).toEqual([
      'effects[0].tracks.level: expected full, a separation model or an uploaded file, ignoring "backing:x"',
    ]);
  });

  describe("with plugins", () => {
    const sparkle = (change: Partial<EffectSetting> = {}): EffectSetting => ({
      id: "sparkle",
      version: "1.2.3",
      enabled: true,
      options: { size: 4 },
      tracks: { level: "full" },
      ...change,
    });
    const read = (entries: unknown[]) => {
      const warnings: string[] = [];
      return { stack: readEffectStack(entries, "effects", warnings)!, warnings };
    };
    const install = (version = "1.2.3") =>
      installedEffects.set(
        "sparkle",
        toInstalledEffect({
          manifest: {
            id: "sparkle",
            version,
            name: "Sparkle",
            description: "Sparkles.",
            options: { size: number({ label: "Size", min: 1, max: 5, default: 2 }) },
            features: { level: { kind: "loudness", from: ["vocals", "song"] } },
          },
          source: "export default {}",
        }),
      );

    afterEach(() => installedEffects.clear());

    it("keeps the entry of a plugin that isn't installed, without running it", () => {
      const { stack, warnings } = read([sparkle()]);

      expect(stack).toEqual([sparkle()]);
      expect(warnings).toEqual([
        "effects[0]: the plugin sparkle isn't installed, so it draws nothing",
      ]);
      expect(activeEffects(stack)).toEqual([]);
      expect(missingPlugins(stack)).toEqual(stack);
    });

    it("checks the entry of an installed plugin against its options", () => {
      install();
      const { stack, warnings } = read([sparkle({ options: { size: 9 } })]);

      expect(stack).toEqual([sparkle({ options: { size: 2 } })]);
      expect(warnings).toEqual([
        "effects[0].options.size: expected a number from 1 to 5, ignoring 9",
      ]);
      expect(activeEffects(stack)[0].effect.name).toBe("Sparkle");
      expect(missingPlugins(stack)).toEqual([]);
    });

    it("runs a kept entry once its plugin is installed, with valid options", () => {
      const { stack } = read([sparkle({ options: { size: 9 } })]);
      install();

      expect(activeEffects(stack)[0].options).toEqual({ size: 5 });
    });

    it("warns when the project was made with an incompatible version", () => {
      install("2.0.0");
      const { stack, warnings } = read([sparkle()]);

      expect(stack[0].version).toBe("2.0.0");
      expect(warnings).toEqual([
        "effects[0]: made with version 1.2.3 of the plugin sparkle, which may not be compatible with the installed version 2.0.0",
      ]);
    });

    it("doesn't warn when the installed version is compatible", () => {
      install("1.3.0");

      expect(read([sparkle()]).warnings).toEqual([]);
    });

    it("reads a whole number as a major version, as older settings saved it", () => {
      expect(read([{ ...sparkle(), version: 2 }]).stack).toEqual([sparkle({ version: "2.0.0" })]);
    });

    it("drops an entry that can't belong to a plugin", () => {
      for (const entry of [
        { ...sparkle(), version: undefined },
        sparkle({ version: "two" }),
        sparkle({ id: "../sparkle" }),
        sparkle({ id: "s".repeat(41) }),
      ]) {
        expect(read([entry]).stack).toEqual([]);
      }
    });

    it("only keeps plain options and track choices of a plugin that isn't installed", () => {
      const { stack } = read([
        {
          ...sparkle(),
          options: { size: 4, on: true, text: "a", list: [1], none: null, "a b": 1 },
          tracks: { level: "full", other: "somewhere" },
          source: "export default {}",
        },
      ]);

      expect(stack).toEqual([
        sparkle({
          options: { size: 4, on: true, text: "a" },
          tracks: { level: "full" },
        }),
      ]);
    });

    it("saves the version of an installed plugin when it is first enabled", () => {
      install();
      const effect = findEffect("sparkle")!;

      expect(effectSetting([], effect)).toMatchObject({ id: "sparkle", version: "1.2.3" });
    });

    it("never runs a plugin on the page", () => {
      install();
      const effect = findEffect("sparkle")!;

      expect(() => effect.prepare(null as never)).toThrow(/sandbox/);
      expect(() => effect.frame(0, null)).toThrow(/sandbox/);
    });
  });

  it("returns undefined without a stack, and warns about one that isn't a list", () => {
    const warnings: string[] = [];

    expect(readEffectStack(undefined, "effects", warnings)).toBeUndefined();
    expect(readEffectStack({ id: "bouncing-ball" }, "effects", warnings)).toBeUndefined();
    expect(warnings).toEqual(["effects: expected a list of effects, ignoring it"]);
  });
});
