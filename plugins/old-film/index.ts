import { defineEffect, noise, number } from "@/lib/effects";
import filmShader from "./film.frag?raw";
import { HAIRS, SCAN_WIDTH } from "./hairs";

// The app's videos have 20 or 30 frames per second, so some film frames last longer at 20.
const FILM_RATE = 15;

// Float error can place a time just before the film frame that starts then.
const MARGIN = 1e-6;

// At most one scratch starts in each window of this many film frames.
const SCRATCH_WINDOW = 30;

// The lifetimes of scratches, in film frames. They are shorter than the window,
// so that at most two scratches are visible at once.
const SCRATCH_LIFE = { min: 3, max: 8 };

// The distance that a scratch moves sideways in a film frame, in script units.
const MAX_DRIFT = 0.4;

// The number of points that the shader reads.
const HAIR_POINTS = 16;

// The share of film frames with a hair, at the maximum setting.
const MAX_HAIRS = 0.15;

// The scans are of still photos, which are 36 mm wide. A movie frame is 22 mm wide,
// so the same hair looks larger on it.
const HAIR_ENLARGEMENT = 36 / 22;

// The blur's radius at the maximum setting, in script units.
const MAX_SOFTNESS = 1.6;

// The longest distances that the picture moves at the maximum setting, in script units.
// The slow movement and the jitter from one film frame to the next add up.
const MAX_SHAKE = { slow: { x: 0.4, y: 0.6 }, jitter: { x: 0.12, y: 0.22 } };

// The slow movement passes through this many random positions per second.
const SHAKE_RATE = 2;

// The largest change of brightness at the maximum setting.
// The slow change and the change from one film frame to the next add up.
const MAX_FLICKER = { slow: 0.03, jitter: 0.03 };

// The slow change of brightness passes through this many random values per second.
const FLICKER_RATE = 3;

// The largest change of the vignette at the maximum unsteadiness, as a share of the vignette.
const MAX_VIGNETTE_CHANGE = 0.3;

// The share of scratches and hairs that are dark. Dark marks only show on light backgrounds.
const DARK = 0.3;

interface Canvas {
  width: number;
  height: number;
}

export interface Scratch {
  x: number;
  top: number;
  bottom: number;
  // From -1 for an opaque dark mark to 1 for an opaque light mark.
  strength: number;
}

export interface Hair {
  // x and y pairs in script units.
  points: number[];
  // As for a scratch.
  strength: number;
}

// Each random choice has its own number, so that choices made from the same seed differ.
// A new choice goes last, because moving the others would change the marks of existing projects.
const CHOICES = [
  "scratch",
  "start",
  "life",
  "x",
  "drift",
  "top",
  "bottom",
  "strength",
  "shade",
  "hair",
  "shape",
  "hairX",
  "hairY",
  "angle",
  "flip",
  "hairStrength",
  "hairShade",
  "shakeX",
  "shakeY",
  "jitterX",
  "jitterY",
  "flicker",
  "flickerJitter",
  "vignette",
] as const;

type Choice = (typeof CHOICES)[number];

// CHOICES must stay shorter than this, so that a seed's numbers never reach the next seed's.
const MAX_CHOICES = 64;

/**
 * Get a number from 0 to 1 for a choice. A whole seed gives each choice a different number.
 */
function random(choice: Choice, seed: number): number {
  return noise(seed + CHOICES.indexOf(choice) / MAX_CHOICES);
}

/**
 * Get the number `share` of the way from `from` to `to`.
 */
function between(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

/**
 * Get a number from -1 to 1 for a choice.
 */
function randomChange(choice: Choice, seed: number): number {
  return 2 * random(choice, seed) - 1;
}

/**
 * Get a number from -1 to 1 that changes smoothly with x, with a new random value at each whole x.
 */
function smoothChange(choice: Choice, x: number): number {
  const step = Math.floor(x);
  const share = x - step;
  const eased = share * share * (3 - 2 * share);
  return between(randomChange(choice, step), randomChange(choice, step + 1), eased);
}

export function filmFrame(t: number): number {
  return Math.floor(t * FILM_RATE + MARGIN);
}

/**
 * Get how far a film frame is from its normal place, in script units.
 */
export function shakeAt(frame: number, amount: number): [number, number] {
  const { slow, jitter } = MAX_SHAKE;
  const x = (frame / FILM_RATE) * SHAKE_RATE;
  return [
    amount * (slow.x * smoothChange("shakeX", x) + jitter.x * randomChange("jitterX", frame)),
    amount * (slow.y * smoothChange("shakeY", x) + jitter.y * randomChange("jitterY", frame)),
  ];
}

/**
 * Get the brightness of a film frame, where 1 is normal.
 */
export function brightnessAt(frame: number, amount: number): number {
  const slow = smoothChange("flicker", (frame / FILM_RATE) * FLICKER_RATE);
  const jitter = randomChange("flickerJitter", frame);
  return 1 + amount * (MAX_FLICKER.slow * slow + MAX_FLICKER.jitter * jitter);
}

/**
 * Get the vignette of a film frame, which changes slowly like the light of an old lamp.
 */
export function vignetteAt(frame: number, amount: number, unsteadiness: number): number {
  const change = smoothChange("vignette", frame / FILM_RATE);
  return amount * (1 + MAX_VIGNETTE_CHANGE * unsteadiness * change);
}

/**
 * List the scratches that are visible in a film frame.
 * A scratch starts partway down its first frame, and ends partway down its last frame.
 */
export function scratchesAt(frame: number, amount: number, canvas: Canvas): Scratch[] {
  const current = Math.floor(frame / SCRATCH_WINDOW);
  return [current - 1, current].flatMap((window): Scratch[] => {
    if (random("scratch", window) >= amount) {
      return [];
    }
    const start = Math.floor((window + random("start", window)) * SCRATCH_WINDOW);
    const { min, max } = SCRATCH_LIFE;
    const life = min + Math.floor(random("life", window) * (max - min + 1));
    const age = frame - start;
    if (age < 0 || age >= life) {
      return [];
    }
    const drift = between(-MAX_DRIFT, MAX_DRIFT, random("drift", window));
    const strength = between(0.35, 0.6, random("strength", window)) * between(0.7, 1, amount);
    return [
      {
        x: canvas.width * between(0.04, 0.96, random("x", window)) + drift * age,
        top: age === 0 ? canvas.height * random("top", window) : 0,
        bottom: age === life - 1 ? canvas.height * random("bottom", window) : canvas.height,
        strength: random("shade", window) < DARK ? -strength : strength,
      },
    ];
  });
}

/**
 * Get the hair of a film frame, or null when it has none.
 */
export function hairAt(frame: number, amount: number, canvas: Canvas): Hair | null {
  if (random("hair", frame) >= amount * MAX_HAIRS) {
    return null;
  }
  const line = HAIRS[Math.floor(random("shape", frame) * HAIRS.length)];
  const scale = (canvas.width / SCAN_WIDTH) * HAIR_ENLARGEMENT;
  const flip = random("flip", frame) < 0.5 ? -1 : 1;
  const angle = 2 * Math.PI * random("angle", frame);
  const [cos, sin] = [scale * Math.cos(angle), scale * Math.sin(angle)];
  const x = canvas.width * random("hairX", frame);
  const y = canvas.height * random("hairY", frame);
  const points: number[] = [];
  for (let i = 0; i < line.length; i += 2) {
    const [dx, dy] = [flip * line[i], line[i + 1]];
    points.push(x + cos * dx - sin * dy, y + sin * dx + cos * dy);
  }
  const strength = between(0.3, 0.5, random("hairStrength", frame));
  return { points, strength: random("hairShade", frame) < DARK ? -strength : strength };
}

/**
 * Get a hair's uniforms. Unused points repeat the last one, which adds nothing to the line.
 */
function hairUniforms(hair: Hair | null): Record<string, number | number[]> {
  const points = hair?.points ?? [0, 0];
  const last = points.slice(-2);
  const padded = Array.from({ length: HAIR_POINTS }, (_, i) =>
    2 * i < points.length ? points.slice(2 * i, 2 * i + 2) : last,
  ).flat();
  const xs = padded.filter((_, i) => i % 2 === 0);
  const ys = padded.filter((_, i) => i % 2 === 1);
  return {
    hairStrength: hair?.strength ?? 0,
    hairBox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    ...Object.fromEntries(
      Array.from({ length: HAIR_POINTS / 2 }, (_, i) => [
        `hair${i}`,
        padded.slice(4 * i, 4 * i + 4),
      ]),
    ),
  };
}

function scratchUniform(scratch: Scratch | undefined): number[] {
  return scratch ? [scratch.x, scratch.top, scratch.bottom, scratch.strength] : [0, 0, 0, 0];
}

export default defineEffect({
  id: "old-film",
  version: "1.0.0",
  name: "Old Film",
  description:
    "Makes the video look like an old film, with soft edges, faded colors, dark corners, a slight shake, grain, dust, scratches and hairs.",
  options: {
    softness: number({
      label: "Softness",
      help: "How blurry the picture is.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    fade: number({
      label: "Fade",
      help: "How much black turns gray and white turns cream.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    vignette: number({
      label: "Vignette",
      help: "How dark the corners are.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    unsteadiness: number({
      label: "Unsteadiness",
      help: "How much the picture moves and its brightness changes.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    grain: number({ label: "Grain", min: 0, max: 1, step: 0.1, default: 0.3 }),
    dust: number({ label: "Dust", min: 0, max: 1, step: 0.1, default: 0.3 }),
    scratches: number({
      label: "Scratches",
      help: "How often a thin vertical line appears.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
    }),
    hairs: number({
      label: "Hairs",
      help: "How often a small curved hair appears.",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.2,
    }),
  },
  shaders: { final: filmShader },
  prepare: ({ scene, options }) => ({ canvas: scene.canvas, ...options }),
  frame: (t, { canvas, softness, fade, vignette, unsteadiness, grain, dust, ...marks }) => {
    const frame = filmFrame(t);
    const [first, second] = scratchesAt(frame, marks.scratches, canvas);
    return {
      uniforms: {
        frame,
        softness: softness * MAX_SOFTNESS,
        fade,
        shake: shakeAt(frame, unsteadiness),
        brightness: brightnessAt(frame, unsteadiness),
        vignette: vignetteAt(frame, vignette, unsteadiness),
        grain,
        dust,
        scratch0: scratchUniform(first),
        scratch1: scratchUniform(second),
        ...hairUniforms(hairAt(frame, marks.hairs, canvas)),
      },
    };
  },
});
