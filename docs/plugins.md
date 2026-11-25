# Writing an effect plugin

A plugin is a JavaScript module whose default export is an effect. To install one, open the Submit tab
in advanced mode, go to _Plugins_, then choose a file or paste the code.

Plugins run in a sandbox ([QuickJS](https://bellard.org/quickjs/) in WebAssembly, in a worker). They can
use the JavaScript language, but not the network, storage, the page, timers or the console. They receive
the lyrics and timings, the position of each syllable, and the audio features they ask for.

```js
import { color, defineEffect, featureAt, number } from "@/lib/effects";

export default defineEffect({
  id: "discs", // lowercase words joined by hyphens. It must never change.
  version: "1.0.0",
  name: "Discs",
  description: "A disc under each syllable as it is sung.",
  options: {
    size: number({ label: "Size", min: 5, max: 60, step: 5, default: 30 }),
    fill: color({ label: "Color", default: "#ff00aa" }),
  },
  features: {
    level: { kind: "loudness", from: ["vocals", "song"] },
  },
  prepare: ({ scene, layout, options, features }) => ({
    discs: scene.syllables.flatMap(({ kind, start, end }, i) => {
      const box = layout.boxes[i];
      return box && kind === "sung"
        ? [{ start, end, x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }]
        : [];
    }),
    level: features.level,
    ...options,
  }),
  frame: (t, { discs, level, size, fill }) => ({
    underlay: discs
      .filter(({ start, end }) => start <= t && t < end)
      .map(({ x, y, start }) => ({
        kind: "circle",
        key: String(start),
        x,
        y,
        radius: size * (level ? featureAt(level, t) : 0.5),
        fill,
        outline: "#ffffff",
        outlineWidth: 1,
        opacity: 1,
      })),
  }),
});
```

A plugin can only import `@/lib/effects`. Its types are in
[`frontend/lib/effects/index.ts`](../frontend/lib/effects/index.ts).

[`plugins`](../plugins) has more examples, written in TypeScript. Some have several files.
`pnpm run build:plugins` bundles each one into a single file in `plugins/dist`, which you can install.

## The parts of an effect

- **`version`** is required. It has the form `major.minor.patch`, as in
  [semantic versioning](https://semver.org). Raise the major version when projects made with an earlier
  version may look different, the minor version when you add something, and the patch version when you fix
  something. A project opens with a warning when the installed major version is different, or when the
  installed minor version is older.
- **`options`** are the fields on the effect's card: `number()`, `color()`, `toggle()` and `choice()`.
- **`features`** are measurements of the audio. Read one with `featureAt(track, t, channel)`. A feature is
  `null` until it is loaded.
  - `kind` is `loudness`, `bands` (four frequency bands, from bass to treble) or `noisiness` (from 0 for a
    held note to 1 for noise).
  - `from` lists the tracks it can read, in order of preference: `vocals`, `backing` and `song`. The first
    one that the project has is used, unless the user picks another in the track picker on the card.
  - `sameTrackAs` replaces `from` to read the same track as another feature, without a second picker:
    `bands: { kind: "bands", sameTrackAs: "level" }`.
- **`prepare`** runs once each time the project or the options change. Do the slow work here. Its result is
  passed to every call of `frame`.
- **`frame`** returns what to draw at a video time. Its result must only depend on that time, because frames
  are drawn in any order.

Times are in seconds of the video. Lengths are in script units, on a canvas of 512 by 288.

## What `frame` can return

- **`underlay` and `overlay`** are circles drawn under and over the lyrics.
- **`uniforms`** are numbers for the effect's shaders, which read each one as `u_` followed by its name.
- **`sprites`** change how syllables are drawn. The effect must set `usesSprites: true`. Each sprite can
  have:
  - `syllable`: the index of the syllable in the scene. This is the only required field.
  - `scale`, `rotation` (in degrees), `dx`, `dy` and `opacity`.
  - `pivot`: the point that stays in place when the syllable is scaled and rotated.
  - `fill` and `outline`: a tint for the letters and for their outline, such as
    `{ color: "#ffe14d", amount: 0.5 }`. An amount of 0 keeps the original color, and 1 replaces it. On the
    letters, 1 also hides the highlight. Tints from several effects are mixed in the order of the effects.
  - `order`: a syllable is drawn over those with a lower order. The default is 0. With equal orders,
    a line's outlines are all drawn before its letters. So a syllable that grows over its neighbors needs a
    higher order to keep its outline on top.

## Shaders

`shaders` contains GLSL ES 3.00 sources, without `#version` or precision. Colors are premultiplied.

- `background`, `text` and `final` are fragment shaders. They read the current picture as `u_input` at
  `v_uv`, and write to `fragColor`.
- `overlay` has a `vertex` and a `fragment` shader. They draw one quad for each instance returned by
  `instances(prepared)`.

`background`, `text` and `final` can also read `u_leaving`, which has the lines that are leaving (see
_Replacing the fade-outs_).

The shaders of a stage run in the order of the plugins in the _Plugins_ card, where they can be dragged. The
text shaders have one exception (see _Replacing the fade-outs_).

Every shader can use `u_time`, `u_songTime`, `u_resolution`, `u_canvas`, `feature_<name>(t, channel)`,
`syllableBox(i)`, `syllableTimes(i)` and `syllablePlace(i)`.

[`plugins/syllable-sparks`](../plugins/syllable-sparks) and
[`plugins/background-pulse`](../plugins/background-pulse) are examples.

Code from Shadertoy is licensed under CC BY-NC-SA unless its author says otherwise.

## Replacing the fade-outs

A line fades out in 0.15 seconds at most, and nothing draws it after that. An effect that needs more time
sets `exitTime`, the longest time in seconds that it takes to make a line disappear, up to 5.

Lines then don't fade out. When a line's fade-out would start, the line moves from `u_text` to `u_leaving`,
where it stays for `exitTime`, as it looked at that moment. The effect's shaders have to draw it from there.
In the scene, that moment is `shownUntil - fadeOut`.

The next line often appears at the same height while a line is leaving, so a `text` shader should draw
`u_leaving` under its input. Two leaving lines can also be at the same height. To hide the one that is gone,
return sprites with an opacity of 0 for its syllables.

The text shaders of effects with an `exitTime` run before those of the other effects, which then apply to the
leaving lines too.

[`plugins/lyric-smoke`](../plugins/lyric-smoke) is an example.

## Limits

- `prepare` is stopped after 5 seconds, and `frame` after half a second.
- A plugin can use 64 MB of memory.
- A frame can have 2,000 circles and 5,000 sprites. An overlay can have 100,000 instances.
- If a plugin fails in the preview, it is stopped and its card shows the error. The other effects still draw.
- If a plugin fails while a video is being made, no video is made. The error message has a button to disable
  the plugin.
- Plugins are drawn in the preview and the video, but not in the downloaded `.ass` file.
- A project lists the plugins that it uses, but doesn't include their code. Anyone who opens the project has
  to install them too.
