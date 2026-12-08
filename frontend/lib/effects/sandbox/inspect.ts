// Reads a plugin's manifest before it is installed. Its code runs in the sandbox, in a worker.

import { startEffectsWorker } from "@/lib/effectsWorker";
import type { InstalledPlugin } from "../installed";
import { PluginError, readManifest } from "../pluginManifest";
import { EFFECTS } from "../registry";
import type { InspectRequest, InspectResult } from "./inspectJob";

// In characters.
const MAX_SOURCE_LENGTH = 1_000_000;

// A worker that takes longer has most likely hung. It may have to download the sandbox first.
const TIMEOUT_MS = 20_000;

/**
 * Run the code in the sandbox to get its manifest, which isn't validated yet.
 */
function readRawManifest(source: string): Promise<unknown> {
  const worker = startEffectsWorker("inspect");
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<unknown>((resolve, reject) => {
    timer = setTimeout(
      () => reject(new PluginError("The plugin took too long and was stopped.")),
      TIMEOUT_MS,
    );
    worker.onerror = () => reject(new PluginError("The plugin couldn't be read."));
    worker.onmessage = ({ data }: MessageEvent<InspectResult>) =>
      "error" in data ? reject(new PluginError(data.error)) : resolve(data.manifest);
    worker.postMessage({ source } satisfies InspectRequest);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

/**
 * Create a plugin that can be installed, or throw a PluginError that says what is wrong with it.
 */
export async function inspectPlugin(
  source: string,
  read: typeof readRawManifest = readRawManifest,
): Promise<InstalledPlugin> {
  if (source.trim() === "") {
    throw new PluginError("There is no code.");
  }
  if (source.length > MAX_SOURCE_LENGTH) {
    throw new PluginError("The code is too long for a plugin.");
  }
  const manifest = readManifest(await read(source));
  if (EFFECTS.some(({ id }) => id === manifest.id)) {
    throw new PluginError(`The id ${manifest.id} is already used by a built-in effect.`);
  }
  return { manifest, source };
}
