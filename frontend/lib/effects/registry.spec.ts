import { describe, expect, it } from "vitest";
import { choice, color, number, resolveOptions, toggle } from ".";

describe("resolveOptions", () => {
  const schema = {
    size: number({ label: "Size", min: 1, max: 8, default: 3 }),
    tint: color({ label: "Tint", default: "#ffffff" }),
    soft: toggle({ label: "Soft", default: true }),
    shape: choice({ label: "Shape", choices: { round: "Round", star: "Star" }, default: "round" }),
  };
  const defaults = { size: 3, tint: "#ffffff", soft: true, shape: "round" };

  it("keeps valid values, clamps numbers and falls back to defaults", () => {
    expect(
      resolveOptions(schema, { size: 5, tint: "#00ff00", soft: false, shape: "star" }),
    ).toEqual({ size: 5, tint: "#00ff00", soft: false, shape: "star" });
    expect(
      resolveOptions(schema, { size: 20, tint: "green", soft: "no", shape: "toString" }),
    ).toEqual({ ...defaults, size: 8 });
    expect(resolveOptions(schema)).toEqual(defaults);
  });
});
