import { describe, expect, it } from "vitest";
import type { FeatureTrack, Scene, SceneSyllable } from "@/lib/effects";
import { featureTable, shaderHeader, SYLLABLE_TEXELS, syllableTable, TABLE_WIDTH } from "./inputs";

const syllable = (change: Partial<SceneSyllable>): SceneSyllable => ({
  segment: 0,
  kind: "sung",
  text: "la",
  start: 1,
  end: 2,
  voice: 0,
  screen: 0,
  line: 0,
  row: 0,
  ...change,
});

const scene = (syllables: SceneSyllable[]) => ({ syllables }) as Scene;

describe("syllableTable", () => {
  it("stores each syllable's box, times, kind and position", () => {
    const { data } = syllableTable(
      scene([syllable({}), syllable({ kind: "countIn", voice: 1, line: 3, row: 2, screen: 4 })]),
      { boxes: [null, { x0: 10, y0: 20, x1: 30, y1: 40 }] },
    );

    expect([...data.subarray(0, 12)]).toEqual([0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 0]);
    expect([...data.subarray(12, 24)]).toEqual([10, 20, 30, 40, 1, 2, 1, 1, 3, 2, 4, 1]);
  });

  it("continues on more rows", () => {
    const count = Math.ceil(TABLE_WIDTH / SYLLABLE_TEXELS) + 1;
    const table = syllableTable(scene(Array.from({ length: count }, () => syllable({}))), {
      boxes: [],
    });

    expect(table.height).toBe(2);
    expect(table.data).toHaveLength(TABLE_WIDTH * 2 * 4);
  });
});

describe("featureTable", () => {
  it("keeps the values in order over several rows", () => {
    const data = Float32Array.from({ length: TABLE_WIDTH + 2 }, (_, i) => i);
    const track: FeatureTrack = {
      kind: "bands",
      source: "song",
      rate: 50,
      width: 2,
      start: 0,
      data,
    };
    const table = featureTable(track);

    expect(table.height).toBe(2);
    expect([...table.data.subarray(0, data.length)]).toEqual([...data]);
  });
});

describe("shaderHeader", () => {
  it("declares a reader for each feature", () => {
    expect(shaderHeader(["bass"])).toContain("float feature_bass(float t, int channel)");
    expect(shaderHeader([])).not.toContain("feature_");
    expect(shaderHeader([])).toMatch(/^#version 300 es\n/);
  });
});
