// Validates what a plugin draws before the compositor draws it.

import type { Circle, FrameOutput, Instances, Sprite, Tint } from ".";
import { PluginError } from "./pluginManifest";

// These limits are above what any effect needs, and low enough for a GPU.
const LIMITS = { shapes: 2000, sprites: 5000, uniforms: 64, instances: 100_000, attributes: 8 };

const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

// An attribute's name may contain underscores, as in a_place.
const ATTRIBUTE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

const COLOR = /^#[0-9a-f]{6}$/i;

type Fields = Record<string, unknown>;

function fail(what: string, expected: string): never {
  throw new PluginError(`${what} should be ${expected}.`);
}

function readObject(value: unknown, what: string): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : fail(what, "an object");
}

function readList(value: unknown, what: string, max: number): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) && value.length <= max
    ? value
    : fail(what, `a list of at most ${max}`);
}

function readNumber(value: unknown, what: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail(what, "a number");
}

function readOptionalNumber(value: unknown, what: string): number | undefined {
  return value === undefined || value === null ? undefined : readNumber(value, what);
}

function readColor(value: unknown, what: string): string {
  return typeof value === "string" && COLOR.test(value)
    ? value
    : fail(what, 'a color like "#ff00ff"');
}

function readCircle(raw: unknown): Circle {
  const shape = readObject(raw, "A shape");
  if (shape.kind !== "circle") {
    fail("A shape's kind", "circle");
  }
  return {
    kind: "circle",
    key: String(shape.key).slice(0, 100),
    x: readNumber(shape.x, "A circle's x"),
    y: readNumber(shape.y, "A circle's y"),
    radius: Math.max(0, readNumber(shape.radius, "A circle's radius")),
    fill: readColor(shape.fill, "A circle's fill"),
    outline: readColor(shape.outline, "A circle's outline"),
    outlineWidth: Math.max(0, readNumber(shape.outlineWidth, "A circle's outlineWidth")),
    opacity: Math.min(1, Math.max(0, readNumber(shape.opacity, "A circle's opacity"))),
  };
}

function readTint(raw: unknown, what: string): Tint | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const tint = readObject(raw, what);
  return {
    color: readColor(tint.color, `${what}'s color`),
    amount: Math.min(1, Math.max(0, readNumber(tint.amount, `${what}'s amount`))),
  };
}

function readSprite(raw: unknown): Sprite {
  const sprite = readObject(raw, "A sprite");
  if (!Number.isInteger(sprite.syllable)) {
    fail("A sprite's syllable", "a scene syllable's index");
  }
  const pivot =
    sprite.pivot === undefined || sprite.pivot === null
      ? undefined
      : readObject(sprite.pivot, "A sprite's pivot");
  return {
    syllable: sprite.syllable as number,
    ...(pivot && {
      pivot: { x: readNumber(pivot.x, "A pivot's x"), y: readNumber(pivot.y, "A pivot's y") },
    }),
    scale: readOptionalNumber(sprite.scale, "A sprite's scale"),
    rotation: readOptionalNumber(sprite.rotation, "A sprite's rotation"),
    dx: readOptionalNumber(sprite.dx, "A sprite's dx"),
    dy: readOptionalNumber(sprite.dy, "A sprite's dy"),
    opacity: readOptionalNumber(sprite.opacity, "A sprite's opacity"),
    fill: readTint(sprite.fill, "A sprite's fill"),
    outline: readTint(sprite.outline, "A sprite's outline"),
    order: readOptionalNumber(sprite.order, "A sprite's order"),
  };
}

function readUniforms(raw: unknown): Record<string, number | number[]> {
  const entries = Object.entries(readObject(raw ?? {}, "uniforms"));
  if (entries.length > LIMITS.uniforms) {
    fail("uniforms", `at most ${LIMITS.uniforms}`);
  }
  return Object.fromEntries(
    entries.map(([name, value]) => {
      if (!NAME.test(name)) {
        fail(`The uniform "${name}"`, "named with letters and digits only");
      }
      if (!Array.isArray(value)) {
        return [name, readNumber(value, `The uniform "${name}"`)];
      }
      if (value.length < 1 || value.length > 4) {
        fail(`The uniform "${name}"`, "a number, or 1 to 4 of them");
      }
      return [name, value.map((item) => readNumber(item, `The uniform "${name}"`))];
    }),
  );
}

/**
 * Read a frame's output, or throw a PluginError that says what is wrong with it.
 */
export function readFrameOutput(raw: unknown): FrameOutput {
  const output = readObject(raw, "What frame() returns");
  return {
    underlay: readList(output.underlay, "underlay", LIMITS.shapes).map(readCircle),
    overlay: readList(output.overlay, "overlay", LIMITS.shapes).map(readCircle),
    sprites: readList(output.sprites, "sprites", LIMITS.sprites).map(readSprite),
    uniforms: readUniforms(output.uniforms),
  };
}

/**
 * Read the overlay shader's instances, or throw a PluginError that says what is wrong with them.
 */
export function readInstances(raw: unknown): Instances {
  const instances = readObject(raw, "What instances() returns");
  const count = readNumber(instances.count, "The instances' count");
  if (!Number.isInteger(count) || count < 0 || count > LIMITS.instances) {
    fail("The instances' count", `a whole number up to ${LIMITS.instances}`);
  }
  const entries = Object.entries(readObject(instances.attributes, "The instances' attributes"));
  if (entries.length > LIMITS.attributes) {
    fail("The instances' attributes", `at most ${LIMITS.attributes}`);
  }
  return {
    count,
    attributes: Object.fromEntries(
      entries.map(([name, value]) => {
        const what = `The attribute "${name}"`;
        if (!ATTRIBUTE.test(name)) {
          fail(what, "named with letters, digits and underscores");
        }
        const { size, data } = readObject(value, what);
        if (size !== 1 && size !== 2 && size !== 3 && size !== 4) {
          return fail(`${what}'s size`, "1, 2, 3 or 4");
        }
        if (!Array.isArray(data) || data.length !== count * size) {
          return fail(`${what}'s data`, `${count * size} numbers`);
        }
        return [name, { size, data: data.map((item) => readNumber(item, `${what}'s data`)) }];
      }),
    ),
  };
}
