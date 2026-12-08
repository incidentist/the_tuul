import {
  Box,
  boxesOverlap,
  boxUnion,
  defineEffect,
  Layout,
  number,
  Scene,
  Sprite,
  SyllableKind,
} from "@/lib/effects";
import fadeShader from "./fade.frag?raw";

// The number of lines that the shader can fade at once, shown and leaving together.
const MAX_LINES = 16;

const MAX_DELAY = 1.5;
const MAX_DURATION = 1.5;

// A letter swept as its line's fade-out would start is gone after the longest delay and duration.
const EXIT_TIME = MAX_DELAY + MAX_DURATION;

// The kinds that fade as they are swept.
// An instrumental bar is swept too, but it shows the time left.
const SWEPT_KINDS: SyllableKind[] = ["sung", "countIn"];

export interface FadingLine {
  // The line has `count` syllables, consecutive in the scene from `first`.
  first: number;
  count: number;
  // The syllables that draw something.
  inked: number[];
  // The box around their ink.
  box: Box;
  // The times are rounded to the centisecond, like the subtitles' timecodes.
  shownFrom: number;
  shownUntil: number;
  // When the line's fade-out would start. The line is in `u_leaving` from then on.
  exitStart: number;
  fadeOut: number;
  // When libass stops drawing the line in `u_leaving`.
  leftAt: number;
  // When another line appears in the same place,
  // the ink that is left fades out for `cut.length` seconds from `cut.start`.
  // Without such a line, `cut.start` is the end and `cut.length` is 0.
  cut: { start: number; length: number };
  // When the last of the line's ink is gone.
  end: number;
}

const centiseconds = (t: number) => Math.round(t * 100) / 100;

/**
 * List the lines that draw something, with the time that each one takes to fade out.
 */
export function fadingLines(
  scene: Scene,
  layout: Layout,
  delay: number,
  duration: number,
): FadingLine[] {
  const lines = scene.lines.flatMap((line) => {
    const syllables = line.rows.flatMap((row) => row.syllables);
    const inked = syllables.filter((syllable) => layout.boxes[syllable]);
    if (inked.length === 0) {
      return [];
    }
    const exitStart = line.shownUntil - line.fadeOut;
    const sweptEnds = inked
      .map((syllable) => scene.syllables[syllable])
      .filter(({ kind, start }) => SWEPT_KINDS.includes(kind) && start < exitStart)
      .map(({ end }) => Math.min(end, exitStart));
    const fadedAt = Math.max(
      exitStart + line.fadeOut,
      ...sweptEnds.map((end) => end + delay + duration),
    );
    return [
      {
        first: syllables[0],
        count: syllables.length,
        inked,
        box: boxUnion(inked.map((syllable) => layout.boxes[syllable]!)),
        shownFrom: centiseconds(line.shownFrom),
        shownUntil: centiseconds(line.shownUntil),
        exitStart: centiseconds(exitStart),
        fadeOut: line.fadeOut,
        leftAt: centiseconds(exitStart + EXIT_TIME),
        fadeIn: line.fadeIn,
        fadedAt: centiseconds(fadedAt),
      },
    ];
  });
  return lines.map(({ fadeIn, fadedAt, ...line }): FadingLine => {
    const next = lines
      .filter(
        (other) =>
          other.shownFrom >= line.exitStart &&
          other.shownFrom < fadedAt &&
          boxesOverlap(other.box, line.box),
      )
      .sort((a, b) => a.shownFrom - b.shownFrom)[0];
    const cut = next
      ? { start: next.shownFrom, length: next.fadeIn }
      : { start: fadedAt, length: 0 };
    return { ...line, cut, end: Math.min(fadedAt, cut.start + cut.length, line.leftAt) };
  });
}

export default defineEffect({
  id: "sweep-fade",
  version: "1.0.0",
  name: "Sweep Fade",
  description:
    "Each letter fades out soon after the sweep reaches it, instead of the whole line at once.",
  options: {
    delay: number({
      label: "Delay (seconds)",
      help: "How long a letter stays after the sweep reaches it.",
      min: 0,
      max: MAX_DELAY,
      step: 0.1,
      default: 0.5,
    }),
    duration: number({
      label: "Duration (seconds)",
      help: "How long a letter takes to fade out.",
      min: 0.1,
      max: MAX_DURATION,
      step: 0.1,
      default: 0.5,
    }),
  },
  exitTime: EXIT_TIME,
  usesSprites: true,
  shaders: { text: fadeShader },
  prepare: ({ scene, layout, options: { delay, duration } }) => ({
    lines: fadingLines(scene, layout, delay, duration),
    delay,
    duration,
  }),
  frame: (t, { lines, delay, duration }) => {
    const shown = lines
      .filter(({ shownFrom, shownUntil }) => shownFrom <= t && t < shownUntil)
      .slice(0, MAX_LINES);
    const leaving = lines.filter(({ exitStart, leftAt }) => exitStart <= t && t < leftAt);
    const drawn = leaving.filter(({ end }) => t < end).slice(0, MAX_LINES - shown.length);
    const places = [...shown, ...drawn].map(
      ({ box, first, count, exitStart, fadeOut, cut }, i): [string, number[]][] => [
        [`box${i}`, [box.x0, box.y0, box.x1, box.y1]],
        [`line${i}`, [first, count, exitStart, fadeOut]],
        [`cut${i}`, [cut.start, cut.length]],
      ],
    );
    return {
      uniforms: {
        count: shown.length,
        leavingCount: drawn.length,
        delay,
        duration,
        ...Object.fromEntries(places.flat()),
      },
      // libass draws a leaving line until `leftAt`.
      // Where a line that is gone lies near a line that is still leaving, the shader would show it.
      sprites: leaving
        .filter((line) => !drawn.includes(line))
        .flatMap(({ inked }) => inked.map((syllable): Sprite => ({ syllable, opacity: 0 }))),
    };
  },
});
