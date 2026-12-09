// Draws an effect's shapes as ASS events, so that they show wherever the subtitles do.

import { floatToTimecode, LYRICS_LAYER } from "@/lib/timing";
import type { Effect, OptionSchema, Shape } from ".";

export interface AssBackendOptions {
  // Shapes are sampled from 0 until this time, in seconds.
  until: number;
  style: string;
  // The overlay's ASS layer.
  layer: number;
  // The time between two samples, in seconds.
  step?: number;
}

const DEFAULT_STEP = 0.04;

// A shape between two samples. It moves and fades linearly from `a` to `b`.
interface Segment {
  from: number;
  until: number;
  a: Shape;
  b: Shape;
}

/**
 * List the sample times in centiseconds: a regular grid, plus the effect's key times.
 * ASS timecodes are in centiseconds, so every event starts and ends exactly on a sample.
 */
function sampleTimes(keyTimes: number[], until: number, step: number): number[] {
  const end = Math.round(until * 100);
  const grid = Math.max(1, Math.round(step * 100));
  const times = new Set<number>();
  for (let t = 0; t <= end; t += grid) {
    times.add(t);
  }
  for (const t of keyTimes) {
    const centiseconds = Math.round(t * 100);
    if (centiseconds >= 0 && centiseconds <= end) {
      times.add(centiseconds);
    }
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * Round the values that an event writes, so that unchanged samples compare equal.
 */
function roundShape(shape: Shape): Shape {
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    ...shape,
    x: round(shape.x),
    y: round(shape.y),
    radius: round(shape.radius),
    outlineWidth: round(shape.outlineWidth),
    opacity: Math.round(Math.min(1, Math.max(0, shape.opacity)) * 255) / 255,
  };
}

function isSameShape(a: Shape, b: Shape): boolean {
  return (Object.keys(a) as (keyof Shape)[]).every((key) => a[key] === b[key]);
}

/**
 * Merge consecutive segments in which a shape doesn't change.
 */
function mergeUnchanged(segments: Segment[]): Segment[] {
  const merged: Segment[] = [];
  const last = new Map<string, Segment>();
  for (const segment of segments) {
    const previous = last.get(segment.a.key);
    if (
      previous &&
      previous.until === segment.from &&
      isSameShape(previous.a, previous.b) &&
      isSameShape(segment.a, segment.b) &&
      isSameShape(previous.a, segment.a)
    ) {
      previous.until = segment.until;
      continue;
    }
    merged.push(segment);
    last.set(segment.a.key, segment);
  }
  return merged;
}

/**
 * Draw a circle whose bounding box starts at 0.
 * libass aligns a drawing by the size of its bounding box but draws it at its own coordinates,
 * so a circle centered on 0 would be drawn a radius too far up and to the left.
 */
function circlePath(radius: number): string {
  const round = (n: number) => Math.round(n * 100) / 100;
  const at = (x: number, y: number) => `${round(radius + x)} ${round(radius + y)}`;
  const r = radius;
  const k = radius * 0.5523;
  return (
    `m ${at(0, -r)} b ${at(k, -r)} ${at(r, -k)} ${at(r, 0)} ` +
    `b ${at(r, k)} ${at(k, r)} ${at(0, r)} b ${at(-k, r)} ${at(-r, k)} ${at(-r, 0)} ` +
    `b ${at(-r, -k)} ${at(-k, -r)} ${at(0, -r)}`
  );
}

function assColor(rgb: string): string {
  return `&H${rgb.slice(5, 7)}${rgb.slice(3, 5)}${rgb.slice(1, 3)}&`.toUpperCase();
}

function assAlpha(opacity: number): string {
  const hex = Math.round((1 - opacity) * 255)
    .toString(16)
    .padStart(2, "0");
  return `&H${hex.toUpperCase()}&`;
}

function dialogueEvent(
  effectId: string,
  { from, until, a, b }: Segment,
  style: string,
  layer: number,
) {
  const position =
    a.x === b.x && a.y === b.y ? `\\pos(${a.x},${a.y})` : `\\move(${a.x},${a.y},${b.x},${b.y})`;
  const fade =
    a.opacity === b.opacity
      ? `\\alpha${assAlpha(a.opacity)}`
      : `\\alpha${assAlpha(a.opacity)}\\t(\\alpha${assAlpha(b.opacity)})`;
  const look =
    `\\an5\\bord${a.outlineWidth}\\shad0\\blur0.4` +
    `\\1c${assColor(a.fill)}\\3c${assColor(a.outline)}`;
  return (
    `Dialogue: ${layer},${floatToTimecode(from)},${floatToTimecode(until)},` +
    `${style},${effectId},0,0,0,,{${look}${position}${fade}\\p1}` +
    `${circlePath(a.radius)}{\\p0}`
  );
}

export type EffectEvents = Record<"underlay" | "overlay", string[]>;

/**
 * Builds segments from the shapes sampled at each time.
 */
class ShapeSampler {
  private open = new Map<string, { t: number; shape: Shape }>();
  segments: Segment[] = [];

  sample(t: number, shapes: Shape[]) {
    const byKey = new Map(shapes.map((shape) => [shape.key, roundShape(shape)]));
    for (const [key, previous] of this.open) {
      const shape = byKey.get(key);
      this.segments.push({
        from: previous.t,
        until: t,
        a: previous.shape,
        b: shape ?? previous.shape,
      });
      if (!shape) {
        this.open.delete(key);
      }
    }
    for (const [key, shape] of byKey) {
      this.open.set(key, { t, shape });
    }
  }
}

/**
 * Write the effect's underlay and overlay as Dialogue events.
 * The underlay shares the lyrics' layer. libass draws a layer's events in file order,
 * so the underlay's events must come before the lyrics'.
 * A shape moves in a straight line between two samples. libass interpolates it to the millisecond,
 * so the motion is smooth at any frame rate.
 * A shape that disappears keeps its last state until the next sample.
 */
export function assEvents<P>(
  effect: Effect<OptionSchema, P>,
  prepared: P,
  options: AssBackendOptions,
): EffectEvents {
  const times = sampleTimes(
    effect.keyTimes?.(prepared) ?? [],
    options.until,
    options.step ?? DEFAULT_STEP,
  );
  const underlay = new ShapeSampler();
  const overlay = new ShapeSampler();
  for (const centiseconds of times) {
    const t = centiseconds / 100;
    const output = effect.frame(t, prepared);
    underlay.sample(t, output.underlay ?? []);
    overlay.sample(t, output.overlay ?? []);
  }
  // A segment that stays transparent draws nothing.
  const events = (sampler: ShapeSampler, layer: number) =>
    mergeUnchanged(sampler.segments)
      .filter(({ a, b }) => a.opacity > 0 || b.opacity > 0)
      .map((segment) => dialogueEvent(effect.id, segment, options.style, layer));
  return { underlay: events(underlay, LYRICS_LAYER), overlay: events(overlay, options.layer) };
}
