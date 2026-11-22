import { describe, expect, it } from "vitest";
import { Circle, defineEffect } from ".";
import { assEvents } from "./assBackend";

const circle = (x: number, y: number, opacity = 1): Circle => ({
  kind: "circle",
  key: "dot",
  x,
  y,
  radius: 2,
  fill: "#ff8000",
  outline: "#000000",
  outlineWidth: 0.5,
  opacity,
});

// A dot shown from `from` to `until`, at `at(t)`, with the given key times.
function dot(from: number, until: number, at: (t: number) => Circle, keyTimes: number[] = []) {
  return defineEffect({
    id: "dot",
    version: "1.0.0",
    name: "Dot",
    description: "A dot.",
    options: {},
    prepare: () => null,
    keyTimes: () => keyTimes,
    frame: (t) => ({ overlay: from <= t && t < until ? [at(t)] : [] }),
  });
}

const OPTIONS = { until: 3, style: "Default", layer: 10 };

/**
 * The overlay's events, from a dot that draws no underlay.
 */
function overlayEvents(effect: ReturnType<typeof dot>): string[] {
  const { underlay, overlay } = assEvents(effect, null, OPTIONS);
  expect(underlay).toEqual([]);
  return overlay;
}

function parse(event: string) {
  const fields = event.split(",");
  const [, move] = event.match(/\\move\(([^)]*)\)/) ?? [];
  const [, pos] = event.match(/\\pos\(([^)]*)\)/) ?? [];
  const values = (move ?? `${pos},${pos}`).split(",").map(Number);
  return {
    layer: fields[0],
    start: fields[1],
    end: fields[2],
    name: fields[4],
    first: values.slice(0, 2),
    last: values.slice(2, 4),
  };
}

describe("assEvents", () => {
  it("follows a moving shape with moves that join end to start", () => {
    const effect = dot(1, 2, (t) => circle(100 * t, 50 + 10 * Math.sin(t * 5)));
    const events = overlayEvents(effect).map(parse);

    expect(events.length).toBeGreaterThan(20);
    for (let i = 1; i < events.length; i++) {
      expect(events[i].start).toBe(events[i - 1].end);
      expect(events[i].first).toEqual(events[i - 1].last);
    }
    expect(events.every(({ layer, name }) => layer === "Dialogue: 10" && name === "dot")).toBe(
      true,
    );
  });

  it("writes a still shape as one positioned event", () => {
    const events = overlayEvents(dot(0.5, 2.5, () => circle(10, 20)));

    expect(events).toHaveLength(1);
    expect(events[0]).toContain(",0:00:00.52,0:00:02.52,");
    expect(events[0]).toContain("\\pos(10,20)");
  });

  it("starts and ends the shape on its key times", () => {
    const events = overlayEvents(dot(0.53, 1.27, () => circle(10, 20), [0.53, 1.27]));

    expect(events.map(parse).map(({ start, end }) => [start, end])).toEqual([
      ["0:00:00.53", "0:00:01.27"],
    ]);
  });

  it("samples a key time off the grid, so a turn is never cut off", () => {
    // The dot falls until 1.23, then rises.
    const at = (t: number) => circle(10, 50 - 100 * Math.abs(t - 1.23));
    const events = overlayEvents(dot(1, 1.5, at, [1, 1.23, 1.5])).map(parse);

    expect(events.some(({ last }) => last[1] === 50)).toBe(true);
  });

  it("fades with an alpha transform", () => {
    // Fully faded in by 1.04, then shown until 1.2.
    const [event] = overlayEvents(
      dot(1, 1.2, (t) => circle(10, 20, Math.min(1, (t - 1) * 25)), [1]),
    );

    expect(event).toContain(",0:00:01.00,0:00:01.04,");
    expect(event).toContain("\\alpha&HFF&\\t(\\alpha&H00&)");
  });

  it("draws circles whose bounding box starts at 0", () => {
    const [event] = overlayEvents(dot(1, 2, () => circle(10, 20)));
    const path = event.match(/\\p1\}([^{]*)\{/)![1];
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);

    expect(Math.min(...numbers)).toBe(0);
    expect(Math.max(...numbers)).toBe(4);
  });

  it("draws the underlay on the lyrics' layer, and the overlay on its own", () => {
    const effect = defineEffect({
      id: "both",
      version: "1.0.0",
      name: "Both",
      description: "",
      options: {},
      prepare: () => null,
      frame: (t) => (t < 1 ? { underlay: [circle(10, 20)], overlay: [circle(30, 20)] } : {}),
    });
    const { underlay, overlay } = assEvents(effect, null, OPTIONS);

    expect(underlay.map(parse)).toEqual([expect.objectContaining({ layer: "Dialogue: 0" })]);
    expect(underlay[0]).toContain("\\pos(10,20)");
    expect(overlay.map(parse)).toEqual([expect.objectContaining({ layer: "Dialogue: 10" })]);
  });

  it("writes nothing for a shape while it is transparent", () => {
    // The dot fades out until 1.2, then stays transparent until 2.
    const at = (t: number) => circle(10, 20, Math.max(0, 1 - (t - 1) * 5));
    const events = overlayEvents(dot(1, 2, at, [1, 1.2])).map(parse);

    expect(events.at(-1)?.end).toBe("0:00:01.20");
  });
});
