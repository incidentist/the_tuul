import { describe, expect, it } from "vitest";
import type { Circle } from "@/lib/effects";
import { circleData, textShaderOrder } from "./passes";

const circle = (change: Partial<Circle>): Circle => ({
  kind: "circle",
  key: "dot",
  x: 10,
  y: 20,
  radius: 3,
  fill: "#ff0000",
  outline: "#0000ff",
  outlineWidth: 0.5,
  opacity: 0.5,
  ...change,
});

describe("circleData", () => {
  it("stores each circle's position, colors and opacity", () => {
    expect([...circleData([circle({})])]).toEqual([10, 20, 3, 0.5, 1, 0, 0, 0.5, 0, 0, 1]);
  });

  it("leaves out transparent circles", () => {
    expect(circleData([circle({ opacity: 0 })])).toHaveLength(0);
  });
});

describe("textShaderOrder", () => {
  it("starts with the effects that draw the leaving lines", () => {
    expect(textShaderOrder([{}, { exitTime: 3 }, {}, { exitTime: 1 }])).toEqual([1, 3, 0, 2]);
  });
});
