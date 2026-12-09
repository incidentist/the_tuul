import { describe, expect, it } from "vitest";
import { range } from "lodash-es";
import { Box, Layout, resolveOptions, Scene, SceneLine, SceneSyllable } from "@/lib/effects";
import ball from "./index";
import {
  ballLandings,
  BallMove,
  ballPath,
  ballsAt,
  Hop,
  hopPosition,
  Landing,
  TIMING,
} from "./path";

const landing = (x: number, start: number, end: number, shownFrom = 0): Landing => ({
  x,
  y: 50,
  start,
  end,
  shownFrom,
  shownUntil: 30,
});

const hops = (moves: BallMove[]) => moves.filter((move): move is Hop => move.kind === "hop");

// A syllable, and the times of its line if it is the line's first syllable.
type Placed = Partial<SceneSyllable> & Partial<Pick<SceneLine, "shownFrom" | "shownUntil">>;

function scene(rows: [Placed, Box | null][]): [Scene, Layout] {
  const syllables = rows.map(([{ shownFrom, shownUntil, ...syllable }], i) => ({
    segment: i,
    kind: "sung" as const,
    text: "la",
    start: i,
    end: i + 0.5,
    voice: 0,
    screen: 0,
    line: 0,
    row: 0,
    ...syllable,
  }));
  const lines = range(Math.max(...syllables.map(({ line }) => line)) + 1).map((line) => {
    const placed: Placed = rows.find(([syllable]) => (syllable.line ?? 0) === line)?.[0] ?? {};
    return {
      voice: 0,
      screen: 0,
      shownFrom: placed.shownFrom ?? 0,
      shownUntil: placed.shownUntil ?? 30,
      fadeIn: 0,
      fadeOut: 0,
      rows: [],
    };
  });
  return [
    {
      canvas: { width: 512, height: 288 },
      timeMap: { songDelay: 0, backgroundOffset: 0 },
      voices: [{ name: "" }],
      screens: [{ kind: "lyrics", voice: 0, start: 0, end: 30, lane: null }],
      lines,
      syllables,
    },
    { boxes: rows.map(([, box]) => box) },
  ];
}

describe("ballLandings", () => {
  it("centers each landing on its ink, above the highest ink of its row", () => {
    const [s, layout] = scene([
      [{}, { x0: 10, y0: 40, x1: 30, y1: 60 }],
      [{}, { x0: 40, y0: 44, x1: 50, y1: 60 }],
      [{ row: 1 }, { x0: 10, y0: 80, x1: 20, y1: 100 }],
    ]);

    expect(ballLandings(s, layout, 3)[0].map(({ x, y }) => [x, y])).toEqual([
      [20, 40 - TIMING.gap - 3],
      [45, 40 - TIMING.gap - 3],
      [15, 80 - TIMING.gap - 3],
    ]);
  });

  it("skips count-in marks, even one that sweeps before the previous line ends", () => {
    const [s, layout] = scene([
      [
        { text: "sa", start: 1, end: 2 },
        { x0: 10, y0: 40, x1: 30, y1: 60 },
      ],
      [
        { text: "vet", start: 2, end: 2.4 },
        { x0: 30, y0: 40, x1: 50, y1: 60 },
      ],
      [
        { kind: "countIn", start: 1.99, end: 2.5, line: 1 },
        { x0: 10, y0: 80, x1: 16, y1: 86 },
      ],
      [
        { text: "Di", start: 2.5, end: 3, line: 1 },
        { x0: 20, y0: 80, x1: 40, y1: 100 },
      ],
    ]);

    expect(ballLandings(s, layout, 3)[0].map(({ x, start }) => [x, start])).toEqual([
      [20, 1],
      [40, 2],
      [30, 2.5],
    ]);
  });

  it("can land once per word, at the word's start and over its middle", () => {
    const [s, layout] = scene([
      [
        { text: "Hel", start: 1, end: 1.2 },
        { x0: 10, y0: 40, x1: 30, y1: 60 },
      ],
      [
        { text: "lo ", start: 1.5, end: 2 },
        { x0: 30, y0: 42, x1: 50, y1: 60 },
      ],
      [
        { text: "moon", start: 2, end: 3 },
        { x0: 60, y0: 40, x1: 90, y1: 60 },
      ],
      [
        { text: "next", start: 4, end: 5, row: 1 },
        { x0: 10, y0: 80, x1: 40, y1: 100 },
      ],
    ]);
    const [words] = ballLandings(s, layout, 3, "word");

    expect(words.map(({ x, start, end }) => [x, start, end])).toEqual([
      [30, 1, 2],
      [75, 2, 3],
      [25, 4, 5],
    ]);
    expect(ballLandings(s, layout, 3, "syllable")[0]).toHaveLength(4);
  });

  it("skips titles, bars and syllables that draw nothing", () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const [s, layout] = scene([
      [{ kind: "title" }, box],
      [{ kind: "bar" }, box],
      [{}, null],
    ]);

    expect(ballLandings(s, layout, 3)).toEqual([]);
  });

  it("lands on a segment shown twice where it is shown while it is sung", () => {
    const [s, layout] = scene([
      [
        { segment: 0, start: 5, line: 0, shownFrom: 0, shownUntil: 4 },
        { x0: 0, y0: 0, x1: 10, y1: 10 },
      ],
      [
        { segment: 0, start: 5, line: 1, shownFrom: 4, shownUntil: 9 },
        { x0: 20, y0: 0, x1: 40, y1: 10 },
      ],
    ]);

    expect(ballLandings(s, layout, 3)[0].map(({ x }) => x)).toEqual([30]);
  });
});

describe("ballPath", () => {
  it("enters, lands on each syllable as it starts, and fades out after the last", () => {
    const moves = ballPath([landing(10, 2, 2.2), landing(20, 2.3, 2.9), landing(30, 3.5, 4.5)], 12);

    expect(moves.map((move) => move.kind)).toEqual([
      "hop",
      "hop",
      "rest",
      "hop",
      "rest",
      "fadeOut",
    ]);
    expect(hops(moves).map((hop) => [hop.until, hop.x1])).toEqual([
      [2, 10],
      [2.3, 20],
      [3.5, 30],
    ]);
    expect(moves.at(-2)).toMatchObject({ kind: "rest", from: 3.5, until: 4.5 });
  });

  it("rests through a held note and hops at the end of it", () => {
    const [, rest, hop] = ballPath([landing(10, 1, 3), landing(20, 3, 3.5)], 12);

    expect(rest).toMatchObject({ kind: "rest", from: 1, until: 3 - TIMING.maxFlight });
    expect(hop).toMatchObject({ kind: "hop", from: 3 - TIMING.maxFlight, until: 3 });
  });

  it("starts a new phrase across a long gap", () => {
    const moves = ballPath([landing(10, 1, 1.5), landing(20, 5, 5.5)], 12);

    expect(moves.map((move) => [move.kind, move.phrase])).toEqual([
      ["hop", 0],
      ["rest", 0],
      ["fadeOut", 0],
      ["hop", 1],
      ["rest", 1],
      ["fadeOut", 1],
    ]);
  });

  it("never enters before the row is shown", () => {
    const [entry] = ballPath([landing(10, 1, 1.5, 0.8)], 12);

    expect(entry).toMatchObject({ kind: "hop", from: 0.8, until: 1 });
  });

  it("keeps hops under the bounce height", () => {
    const moves = ballPath([landing(10, 1, 1.2), landing(20, 3, 3.2)], 5);

    expect(hops(moves).every((hop) => hop.height <= 5)).toBe(true);
  });
});

describe("ballsAt", () => {
  const moves = ballPath([landing(10, 1, 1.2), landing(20, 1.4, 1.6)], 12);
  const [entry, hop] = hops(moves);

  it("peaks halfway through a hop, its height above the line between the ends", () => {
    expect(hopPosition(hop, (hop.from + hop.until) / 2)).toEqual({ x: 15, y: 50 - hop.height });
  });

  it("fades the ball in as it enters, and out after the last landing", () => {
    expect(ballsAt(moves, entry.from)[0].opacity).toBe(0);
    expect(ballsAt(moves, (entry.from + entry.until) / 2)[0].opacity).toBe(1);
    const fadeOut = moves.at(-1)!;
    expect(ballsAt(moves, (fadeOut.from + fadeOut.until) / 2)[0].opacity).toBeCloseTo(0.5);
    expect(ballsAt(moves, fadeOut.until)).toEqual([]);
  });

  it("shows a phrase's ball fading out while the next one enters", () => {
    const close = ballPath([landing(10, 1, 1.2), landing(20, 2.5, 3)], 12);
    const fadeOut = close.find((move) => move.kind === "fadeOut")!;
    // Pull the second entry back over the first fade-out.
    const overlapping = close.map((move) =>
      move.phrase === 1 && move.kind === "hop" ? { ...move, from: fadeOut.from + 0.05 } : move,
    );

    expect(ballsAt(overlapping, fadeOut.from + 0.1).map((state) => state.phrase)).toEqual([0, 1]);
  });
});

describe("the effect", () => {
  it("draws one circle per voice and phrase, with its options", () => {
    const [s, layout] = scene([
      [
        { start: 1, end: 2 },
        { x0: 10, y0: 40, x1: 30, y1: 60 },
      ],
      [
        { start: 1, end: 2, voice: 1, line: 1 },
        { x0: 60, y0: 40, x1: 80, y1: 60 },
      ],
    ]);
    const options = { ...resolveOptions(ball.options), radius: 4, fill: "#ff0000" };
    const prepared = ball.prepare({ scene: s, layout, options, features: {} });

    expect(ball.frame(1.1, prepared).overlay).toEqual([
      expect.objectContaining({ key: "0:0", x: 20, radius: 4, fill: "#ff0000", opacity: 1 }),
      expect.objectContaining({ key: "1:0", x: 70, radius: 4, fill: "#ff0000", opacity: 1 }),
    ]);
  });

  it("gives every landing as a key time", () => {
    const [s, layout] = scene([
      [{}, { x0: 10, y0: 40, x1: 30, y1: 60 }],
      [{}, { x0: 40, y0: 40, x1: 60, y1: 60 }],
    ]);
    const options = resolveOptions(ball.options);
    const prepared = ball.prepare({ scene: s, layout, options, features: {} });

    expect(ball.keyTimes!(prepared)).toEqual(expect.arrayContaining([0, 1]));
  });
});
