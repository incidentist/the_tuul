import { choice, color, defineEffect, number } from "@/lib/effects";
import { ballLandings, ballPath, ballsAt } from "./path";

export default defineEffect({
  id: "bouncing-ball",
  version: "1.0.0",
  name: "Bouncing Ball",
  description:
    "A ball bounces over the lyrics and lands on each syllable as it is sung. Each voice has its own ball.",
  options: {
    landOn: choice({
      label: "Lands On",
      help: "Whether the ball lands on every syllable or only once per word.",
      choices: { syllable: "Each syllable", word: "Each word" },
      default: "syllable",
    }),
    radius: number({ label: "Size", min: 1, max: 8, step: 0.5, default: 3 }),
    maxHeight: number({ label: "Bounce Height", min: 2, max: 20, step: 1, default: 12 }),
    fill: color({ label: "Color", default: "#ffffff" }),
  },
  prepare: ({ scene, layout, options }) => ({
    voices: ballLandings(scene, layout, options.radius, options.landOn).map((landings) =>
      ballPath(landings, options.maxHeight),
    ),
    radius: options.radius,
    fill: options.fill,
  }),
  // The start and the end of every move are sampled, so that no move is cut short.
  keyTimes: ({ voices }) => voices.flat().flatMap((move) => [move.from, move.until]),
  frame: (t, { voices, radius, fill }) => ({
    overlay: voices.flatMap((moves, voice) =>
      ballsAt(moves, t).map(({ phrase, x, y, opacity }) => ({
        kind: "circle" as const,
        key: `${voice}:${phrase}`,
        x,
        y,
        radius,
        fill,
        outline: "#202020",
        outlineWidth: 0.6,
        opacity,
      })),
    ),
  }),
});
