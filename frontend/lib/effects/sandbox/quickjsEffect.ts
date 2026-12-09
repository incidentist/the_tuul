// Runs a plugin in QuickJS, with the same interface as a built-in effect.

import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import {
  newQuickJSWASMModuleFromVariant,
  QuickJSHandle,
  shouldInterruptAfterDeadline,
} from "quickjs-emscripten-core";
import type { Effect, OptionSchema } from "..";
import contractSource from "../index.ts?plugin-source";
import { PluginError, readManifest } from "../pluginManifest";
import { readFrameOutput, readInstances } from "../pluginOutput";

// The only module that a plugin can import.
const CONTRACT_MODULE = "@/lib/effects";

// This is far more than the prepared data of a song needs.
const MEMORY_LIMIT = 64 * 1024 * 1024;

// Above about 512 KB, the browser's own stack overflows before this limit stops the plugin,
// which breaks the sandbox.
const STACK_LIMIT = 128 * 1024;

// The longest result that a call can return, in characters.
const MAX_RESULT_LENGTH = 8_000_000;

// A call is stopped after this long, so that an endless loop can't hang the worker.
const CALL_DEADLINE_MS = 5000;

// Frames get less time than other calls, because up to 60 are drawn each second.
const FRAME_DEADLINE_MS = 500;

// The prepared data stays in the sandbox, so that only each frame's output has to be copied out.
const BRIDGE = `globalThis.__bridge = {
  meta() {
    const {
      id, version, name, description, options, features, shaders, usesSprites, exitTime, ...rest
    } = plugin.default;
    const calls = ["prepare", "frame", "keyTimes", "instances"].filter(
      (call) => typeof rest[call] === "function",
    );
    return JSON.stringify({
      calls,
      manifest: {
        id, version, name, description, options, features, shaders, usesSprites, exitTime,
      },
    });
  },
  prepare(input) {
    globalThis.__prepared = plugin.default.prepare(JSON.parse(input));
  },
  keyTimes() {
    return JSON.stringify(plugin.default.keyTimes(globalThis.__prepared));
  },
  instances() {
    return JSON.stringify(plugin.default.instances(globalThis.__prepared));
  },
  frame(t) {
    return JSON.stringify(plugin.default.frame(t, globalThis.__prepared));
  },
};`;

export interface SandboxedEffect {
  // prepare() returns null, because the prepared data stays in the sandbox.
  effect: Effect<OptionSchema, null>;
  dispose(): void;
}

/**
 * Convert an error from the sandbox to one with a message for the user.
 */
function toPluginError(error: unknown): PluginError {
  if (error instanceof PluginError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /interrupted/i.test(message)
    ? new PluginError("The plugin took too long and was stopped.")
    : new PluginError(`The plugin failed: ${message.slice(0, 300)}`);
}

/**
 * Load a plugin's ES module, whose default export is the effect.
 * The sandbox has no network, storage or DOM.
 * The plugin only receives what the plugin API passes in, and its output is validated.
 */
export async function loadSandboxedEffect(
  source: string,
  { deadlineMs = CALL_DEADLINE_MS, frameDeadlineMs = FRAME_DEADLINE_MS } = {},
): Promise<SandboxedEffect> {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(STACK_LIMIT);
  runtime.setModuleLoader((name) =>
    name === CONTRACT_MODULE
      ? contractSource
      : { error: new Error(`a plugin can only import "${CONTRACT_MODULE}", not "${name}"`) },
  );
  const vm = runtime.newContext();
  const functions = new Map<string, QuickJSHandle>();
  let bridge: QuickJSHandle | null = null;
  const dispose = () => {
    try {
      functions.forEach((handle) => handle.dispose());
      bridge?.dispose();
      vm.dispose();
      runtime.dispose();
    } catch (error) {
      // A plugin that broke its sandbox can't be freed from inside.
      // Each plugin has its own WebAssembly instance, which is freed with its last reference.
      console.warn("A plugin's sandbox couldn't be freed", error);
    }
  };

  const withDeadline = <T>(work: () => T, milliseconds = deadlineMs): T => {
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + milliseconds));
    try {
      return work();
    } finally {
      runtime.removeInterruptHandler();
    }
  };

  /**
   * Call a bridge function and return its result as JSON.
   */
  const callBridge = (name: string, arg?: string | number, milliseconds?: number): string => {
    if (!functions.has(name)) {
      functions.set(name, vm.getProp(bridge!, name));
    }
    const args =
      arg === undefined ? [] : [typeof arg === "number" ? vm.newNumber(arg) : vm.newString(arg)];
    try {
      const result = withDeadline(
        () => vm.callFunction(functions.get(name)!, vm.undefined, ...args),
        milliseconds,
      );
      const handle = vm.unwrapResult(result);
      const text = vm.typeof(handle) === "string" ? vm.getString(handle) : "null";
      handle.dispose();
      if (text.length > MAX_RESULT_LENGTH) {
        throw new PluginError(`The plugin's ${name}() returned too much.`);
      }
      return text;
    } catch (error) {
      throw toPluginError(error);
    } finally {
      args.forEach((handle) => handle.dispose());
    }
  };

  try {
    const module = vm.unwrapResult(
      withDeadline(() => vm.evalCode(source, "plugin.js", { type: "module" })),
    );
    vm.setProp(vm.global, "plugin", module);
    module.dispose();
    vm.unwrapResult(withDeadline(() => vm.evalCode(BRIDGE, "bridge.js"))).dispose();
    bridge = vm.getProp(vm.global, "__bridge");
    const { manifest, calls } = JSON.parse(callBridge("meta")) as {
      manifest: unknown;
      calls: string[];
    };
    if (!calls.includes("prepare") || !calls.includes("frame")) {
      throw new PluginError("The plugin's default export needs a prepare() and a frame().");
    }
    const effect: Effect<OptionSchema, null> = {
      ...readManifest(manifest),
      prepare: (input) => {
        // A feature track's data may be a typed array, which JSON would write as an object.
        const plain = (_: string, value: unknown) =>
          ArrayBuffer.isView(value) ? Array.from(value as Float32Array) : value;
        callBridge("prepare", JSON.stringify(input, plain));
        return null;
      },
      ...(calls.includes("keyTimes") && {
        keyTimes: () => JSON.parse(callBridge("keyTimes")) as number[],
      }),
      ...(calls.includes("instances") && {
        instances: () => readInstances(JSON.parse(callBridge("instances"))),
      }),
      frame: (t) => readFrameOutput(JSON.parse(callBridge("frame", t, frameDeadlineMs))),
    };
    return { effect, dispose };
  } catch (error) {
    dispose();
    throw toPluginError(error);
  }
}
