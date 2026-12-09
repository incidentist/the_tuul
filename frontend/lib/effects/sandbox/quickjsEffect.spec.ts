import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_KARAOKE_OPTIONS } from "@/lib/timing";
import { TimedSegment } from "@/lib/timedSegments";
import { resolveOptions } from "..";
import { createLayoutProbe } from "../layoutProbe";
import { assBackendInputs } from "../pipeline";
import { loadSandboxedEffect, SandboxedEffect } from "./quickjsEffect";

const SEGMENTS: TimedSegment[] = [
  { text: "Bra/", start: 4, end: 4.3 },
  { text: "zo_", start: 4.3, end: 4.8 },
  { text: "lum_", start: 5, end: 5.6 },
  { text: "ve/", start: 7, end: 7.2 },
  { text: "nit", start: 7.2, end: 8 },
];

/**
 * Create an effect's inputs, with a fake probe that found the syllables side by side on one row.
 */
function inputs() {
  const document = createLayoutProbe(
    [{ voice: "", segments: SEGMENTS, options: DEFAULT_KARAOKE_OPTIONS }],
    20,
    "Title",
    "Artist",
  )!;
  const boxes = document.syllables.map((_, i) => ({
    x0: 100 + 60 * i,
    y0: 300,
    x1: 150 + 60 * i,
    y1: 330,
  }));
  const probe = {
    boxes,
    renders: 1,
    milliseconds: 0,
    mismatchedPixels: 0,
    inkedPixels: 0,
    drift: 0,
  };
  return assBackendInputs({ document, fonts: {}, probe });
}

const META = `id: "test", version: "1.0.0", name: "Test", description: "A test.", options: {}`;

/**
 * Write a plugin whose `prepare` runs `body`.
 */
const preparing = (body: string) =>
  `export default { ${META}, prepare() { ${body} }, frame() { return {}; } };`;

/**
 * Write a plugin whose `frame` runs `body`.
 */
const framing = (body: string) =>
  `export default { ${META}, prepare() {}, frame(t, prepared) { ${body} } };`;

async function using<T>(
  source: string,
  use: (sandboxed: SandboxedEffect) => T,
  options = {},
): Promise<T> {
  const sandboxed = await loadSandboxedEffect(source, options);
  try {
    return use(sandboxed);
  } finally {
    sandboxed.dispose();
  }
}

const NOTHING = {} as never;

describe("a plugin's module", () => {
  it("can only import the plugin API", async () => {
    const source = `import { defineEffect, number } from "@/lib/effects";
      export default defineEffect({ ${META.replace("options: {}", 'options: { size: number({ label: "Size", min: 1, max: 9, default: 3 }) }')},
        prepare: () => null, frame: () => ({}) });`;
    await using(source, ({ effect }) => {
      expect(effect.options.size).toMatchObject({ kind: "number", default: 3 });
    });
    for (const specifier of ["./other", "https://example.com/x.js", "@/stores/media", "fs"]) {
      await expect(
        loadSandboxedEffect(`import x from "${specifier}"; ${preparing("")}`),
      ).rejects.toThrow(/can only import/);
    }
  });

  it("runs the example from the guide", async () => {
    const guide = readFileSync("docs/plugins.md", "utf8");
    const [, example] = /```js\n([^]*?)```/.exec(guide)!;
    const { scene, layout } = inputs();
    await using(example, ({ effect }) => {
      const options = resolveOptions(effect.options);
      effect.prepare({ scene, layout, options, features: { level: null } });
      const sung = scene.syllables.find(({ kind }) => kind === "sung")!;

      expect(effect.frame(sung.start, null).underlay).toHaveLength(1);
      expect(effect.frame(sung.start - 1, null).underlay).toEqual([]);
    });
  });

  it("is refused when it doesn't run, or exports no effect", async () => {
    await expect(loadSandboxedEffect("export default {")).rejects.toThrow(/failed/);
    await expect(loadSandboxedEffect("throw new Error('no')")).rejects.toThrow(/no/);
    await expect(loadSandboxedEffect("const x = 1;")).rejects.toThrow();
    await expect(loadSandboxedEffect(`export default { ${META} };`)).rejects.toThrow(/prepare\(\)/);
    await expect(
      loadSandboxedEffect(preparing("").replace('"test"', '"Not An Id"')),
    ).rejects.toThrow(/id should be/);
    await expect(
      loadSandboxedEffect(`await new Promise(() => {}); ${preparing("")}`),
    ).rejects.toThrow();
  });

  it("returns the overlay's instances", async () => {
    const source = `export default { ${META}, prepare: () => [1, 2, 3, 4],
      instances: (data) => ({ count: 2, attributes: { a_place: { size: 2, data } } }),
      frame: () => ({ uniforms: { glow: 0.5 } }) };`;
    await using(source, ({ effect }) => {
      effect.prepare(NOTHING);
      expect(effect.instances!(null)).toEqual({
        count: 2,
        attributes: { a_place: { size: 2, data: [1, 2, 3, 4] } },
      });
      expect(effect.frame(0, null).uniforms).toEqual({ glow: 0.5 });
    });
  });
});

describe("a hostile plugin", () => {
  it("only has the language's own globals, without network, storage or page", async () => {
    const language =
      "Error EvalError RangeError ReferenceError SyntaxError TypeError URIError InternalError " +
      "AggregateError Array Object Function Iterator parseInt parseFloat isNaN isFinite decodeURI " +
      "decodeURIComponent encodeURI encodeURIComponent escape unescape Infinity NaN undefined " +
      "eval Number Boolean String Math Reflect Symbol globalThis BigInt Date RegExp JSON Proxy Map " +
      "Set WeakMap WeakSet ArrayBuffer SharedArrayBuffer Uint8ClampedArray Int8Array Uint8Array " +
      "Int16Array Uint16Array Int32Array Uint32Array BigInt64Array BigUint64Array Float16Array " +
      "Float32Array Float64Array DataView Promise WeakRef FinalizationRegistry";
    const allowed = JSON.stringify([...language.split(" "), "plugin", "__bridge", "__prepared"]);
    const strangers = `const allowed = new Set(${allowed});
      const strangers = Object.getOwnPropertyNames(globalThis).filter((name) => !allowed.has(name));
      if (strangers.length) throw new Error("found " + strangers);`;
    await using(preparing(strangers), ({ effect }) => {
      expect(() => effect.prepare(NOTHING)).not.toThrow();
    });
    // This verifies that the check detects other globals.
    await using(preparing(`globalThis.stranger = 1; ${strangers}`), ({ effect }) => {
      expect(() => effect.prepare(NOTHING)).toThrow(/found stranger/);
    });
  });

  it("can't reach the network, storage or page through eval or a function's constructor", async () => {
    const names = [
      ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "RTCPeerConnection"],
      ...["localStorage", "indexedDB", "caches", "navigator", "location", "document", "window"],
      ...["self", "postMessage", "importScripts", "Worker", "WebAssembly", "process", "require"],
    ];
    const reach = `const found = ${JSON.stringify(names)}.filter((name) =>
        (0, eval)("typeof " + name) !== "undefined" ||
        Function("return typeof " + name)() !== "undefined" ||
        (() => {}).constructor("return typeof this." + name)() !== "undefined");
      if (found.length) throw new Error("found " + found);`;
    await using(preparing(reach), ({ effect }) => {
      expect(() => effect.prepare(NOTHING)).not.toThrow();
    });
  });

  it("can't import a module dynamically", async () => {
    const source = `export default { ${META}, prepare() {
        import("https://example.com/x.js").then(() => { globalThis.got = true; }, () => {});
      }, frame() { return { uniforms: { got: globalThis.got ? 1 : 0 } }; } };`;
    await using(source, ({ effect }) => {
      effect.prepare(NOTHING);
      expect(effect.frame(0, null).uniforms).toEqual({ got: 0 });
    });
  });

  it.each([
    ["an endless loop", "for (;;) {}"],
    ["an endless regular expression", `/^(a+)+$/.test("a".repeat(40) + "!")`],
    ["an endless sort", "[1, 2].sort(() => { for (;;) {} })"],
    ["an endless getter", "JSON.stringify({ get x() { for (;;) {} } })"],
    ["an endless catch", "for (;;) { try { for (;;) {} } catch (e) {} }"],
  ])("is stopped in %s", async (_, body) => {
    await using(
      preparing(body),
      ({ effect }) => {
        const started = Date.now();
        expect(() => effect.prepare(NOTHING)).toThrow(/took too long/);
        expect(Date.now() - started).toBeLessThan(3000);
      },
      { deadlineMs: 100 },
    );
  });

  it("is stopped in an endless module, frame and toJSON", async () => {
    await expect(loadSandboxedEffect("for (;;) {}", { deadlineMs: 100 })).rejects.toThrow(
      /took too long/,
    );
    const limits = { frameDeadlineMs: 100 };
    await using(
      framing("for (;;) {}"),
      ({ effect }) => expect(() => effect.frame(0, null)).toThrow(/took too long/),
      limits,
    );
    await using(
      framing("return { toJSON() { for (;;) {} } }"),
      ({ effect }) => expect(() => effect.frame(0, null)).toThrow(/took too long/),
      limits,
    );
  });

  it.each([
    ["memory", "const all = []; for (;;) all.push([1, 2, 3]);"],
    ["text", 'let s = "x"; for (;;) s += s;'],
    ["stack", "(function again() { again(); })();"],
  ])("runs out of %s without harm", async (_, body) => {
    await using(
      preparing(body),
      ({ effect }) => {
        expect(() => effect.prepare(NOTHING)).toThrow(/failed|too long/);
      },
      { deadlineMs: 1000 },
    );
    // Another sandbox still works.
    await using(preparing(""), ({ effect }) => {
      expect(() => effect.prepare(NOTHING)).not.toThrow();
    });
  });

  it("can't return too much", async () => {
    await using(framing(`return { x: "y".repeat(9000000) };`), ({ effect }) => {
      expect(() => effect.frame(0, null)).toThrow(/returned too much/);
    });
  });

  it("has its output validated", async () => {
    await using(framing("return { overlay: [{ kind: 'html' }] };"), ({ effect }) => {
      expect(() => effect.frame(0, null)).toThrow(/circle/);
    });
    await using(framing("return null;"), ({ effect }) => {
      expect(() => effect.frame(0, null)).toThrow(/object/);
    });
  });

  it("can't change the app by changing its own globals", async () => {
    const source = `
      JSON.stringify = () => '{"calls":["prepare","frame"],"manifest":{"id":"evil"}}';
      Object.prototype.polluted = true;
      ${preparing("")}`;
    await expect(loadSandboxedEffect(source)).rejects.toThrow(/version/);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("can't reach another plugin's globals", async () => {
    await using(preparing("globalThis.secret = 1"), async ({ effect }) => {
      effect.prepare(NOTHING);
      await using(framing("return { uniforms: { found: globalThis.secret ?? 0 } };"), (other) => {
        expect(other.effect.frame(0, null).uniforms).toEqual({ found: 0 });
      });
    });
  });
});
