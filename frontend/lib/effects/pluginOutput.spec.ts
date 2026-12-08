import { describe, expect, it } from "vitest";
import { PluginError } from "./pluginManifest";
import { readFrameOutput, readInstances } from "./pluginOutput";

const CIRCLE = {
  kind: "circle",
  key: "dot",
  x: 10,
  y: 20,
  radius: 3,
  fill: "#ff0000",
  outline: "#0000FF",
  outlineWidth: 0.5,
  opacity: 0.5,
};

describe("readFrameOutput", () => {
  it("reads shapes, sprites and uniforms, and ignores the rest", () => {
    const sprite = {
      ...{ syllable: 2, pivot: { x: 1, y: 2 }, scale: 1.5, rotation: 4, dx: 1, dy: 2 },
      fill: { color: "#ff0000", amount: 0.5 },
      outline: { color: "#00FF00", amount: 1 },
      order: -3,
    };

    expect(
      readFrameOutput({
        underlay: [CIRCLE],
        overlay: [{ ...CIRCLE, extra: 1 }],
        sprites: [{ ...sprite, opacity: 0.5 }, { syllable: 3 }],
        uniforms: { glow: 1, tint: [1, 0, 0] },
        html: "<script>",
      }),
    ).toEqual({
      underlay: [CIRCLE],
      overlay: [CIRCLE],
      sprites: [{ ...sprite, opacity: 0.5 }, { syllable: 3 }],
      uniforms: { glow: 1, tint: [1, 0, 0] },
    });
  });

  it("reads an empty output", () => {
    expect(readFrameOutput({})).toEqual({ underlay: [], overlay: [], sprites: [], uniforms: {} });
  });

  it("clamps opacities, radii and tint amounts", () => {
    const { overlay, sprites } = readFrameOutput({
      overlay: [{ ...CIRCLE, opacity: 7, radius: -1 }],
      sprites: [{ syllable: 1, fill: { color: "#ff0000", amount: 7 } }],
    });

    expect(overlay![0]).toMatchObject({ opacity: 1, radius: 0 });
    expect(sprites![0].fill!.amount).toBe(1);
  });

  it.each([
    [null],
    [[]],
    [{ overlay: {} }],
    [{ overlay: [{ ...CIRCLE, kind: "text" }] }],
    [{ overlay: [{ ...CIRCLE, x: null }] }],
    [{ overlay: [{ ...CIRCLE, x: "10" }] }],
    [{ overlay: [{ ...CIRCLE, fill: "url(x)" }] }],
    [{ overlay: Array(2001).fill(CIRCLE) }],
    [{ sprites: [{ syllable: 1.5 }] }],
    [{ sprites: [{ syllable: 1, pivot: { x: 1 } }] }],
    [{ sprites: [{ syllable: 1, scale: "2" }] }],
    [{ sprites: [{ syllable: 1, fill: "#ff0000" }] }],
    [{ sprites: [{ syllable: 1, fill: { color: "red", amount: 1 } }] }],
    [{ sprites: [{ syllable: 1, outline: { color: "#ff0000" } }] }],
    [{ sprites: [{ syllable: 1, order: "front" }] }],
    [{ uniforms: { "a;b": 1 } }],
    [{ uniforms: { a: [] } }],
    [{ uniforms: { a: [1, 2, 3, 4, 5] } }],
    [{ uniforms: { a: ["1"] } }],
  ])("refuses %j", (raw) => {
    expect(() => readFrameOutput(raw)).toThrow(PluginError);
  });
});

describe("readInstances", () => {
  const instances = (change: object = {}) => ({
    count: 2,
    attributes: { a_place: { size: 2, data: [1, 2, 3, 4] } },
    ...change,
  });

  it("reads each attribute's values", () => {
    expect(readInstances(instances())).toEqual(instances());
    expect(readInstances({ count: 0, attributes: {} })).toEqual({ count: 0, attributes: {} });
  });

  it.each([
    [{ count: 1e9 }],
    [{ count: -1 }],
    [{ count: 1.5 }],
    [{ count: 3 }],
    [{ attributes: null }],
    [{ attributes: { "a b": { size: 2, data: [1, 2, 3, 4] } } }],
    [{ attributes: { a: { size: 5, data: Array(10).fill(1) } } }],
    [{ attributes: { a: { size: 2, data: [1, 2, 3, null] } } }],
  ])("refuses %j", (change) => {
    expect(() => readInstances(instances(change))).toThrow(PluginError);
  });
});
