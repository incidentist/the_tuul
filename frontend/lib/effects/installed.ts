// The plugins installed in this browser.
// Their code only runs in the sandbox, in the compositor's workers.

import { shallowReactive } from "vue";
import type { Effect } from ".";
import type { PluginManifest } from "./pluginManifest";

export interface InstalledPlugin {
  manifest: PluginManifest;
  source: string;
}

export interface InstalledEffect extends Effect {
  source: string;
}

// The plugins by id, in the order of this browser. A project can have them in another order.
export const installedEffects = shallowReactive(new Map<string, InstalledEffect>());

export function isInstalledPlugin(effect: Effect): effect is InstalledEffect {
  return "source" in effect;
}

/**
 * Make an effect from a plugin. The page can list and configure it, but not run it.
 */
export function toInstalledEffect({ manifest, source }: InstalledPlugin): InstalledEffect {
  const onlyInSandbox = (): never => {
    throw new Error("A plugin can only run in its sandbox");
  };
  return {
    ...manifest,
    prepare: onlyInSandbox,
    frame: onlyInSandbox,
    source,
  };
}
