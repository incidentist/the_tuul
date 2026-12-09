import { get, update } from "idb-keyval";
import { defineStore } from "pinia";
import { computed } from "vue";
import {
  InstalledEffect,
  installedEffects,
  InstalledPlugin,
  toInstalledEffect,
} from "@/lib/effects/installed";
import { readManifest } from "@/lib/effects/pluginManifest";
import { sortInPlaces } from "@/lib/effects/settings";
import { useSettingsStore } from "./settings";

const PLUGINS_KEY = "plugins.installed";

/**
 * Validate a saved plugin. Returns null when it can't be used anymore.
 */
function readStoredPlugin(stored: unknown): InstalledPlugin | null {
  const { manifest, source } = (stored ?? {}) as Partial<InstalledPlugin>;
  if (typeof source !== "string") {
    return null;
  }
  try {
    return { manifest: readManifest(manifest), source };
  } catch (error) {
    console.error("An installed plugin can't be used", error);
    return null;
  }
}

// The plugins installed in this browser. Projects don't include them.
export const usePluginsStore = defineStore("plugins", () => {
  // In the order that the project applies them.
  // Those that it doesn't use have their places in this browser's order.
  const installed = computed<InstalledEffect[]>(() => {
    const used = useSettingsStore().videoOptions.visualEffects.map(({ id }) => id);
    return sortInPlaces([...installedEffects.values()], used, ({ id }) => id);
  });

  async function load(): Promise<void> {
    try {
      const stored = (await get<unknown[]>(PLUGINS_KEY)) ?? [];
      for (const plugin of stored.map(readStoredPlugin)) {
        if (plugin) {
          installedEffects.set(plugin.manifest.id, toInstalledEffect(plugin));
        }
      }
    } catch (error) {
      console.error("Failed to load the installed plugins", error);
    }
  }

  /**
   * Applies a change to the saved plugins, which another tab may have changed in the meantime.
   */
  async function save(change: (plugins: InstalledPlugin[]) => InstalledPlugin[]): Promise<void> {
    await update<unknown[]>(PLUGINS_KEY, (stored) =>
      change((stored ?? []).map(readStoredPlugin).filter((plugin) => plugin !== null)),
    );
  }

  /**
   * Installs a plugin. It replaces any plugin with the same id.
   */
  async function install(plugin: InstalledPlugin): Promise<void> {
    const { id, version } = plugin.manifest;
    await save((plugins) =>
      plugins.some(({ manifest }) => manifest.id === id)
        ? plugins.map((other) => (other.manifest.id === id ? plugin : other))
        : [...plugins, plugin],
    );
    installedEffects.set(id, toInstalledEffect(plugin));
    const { videoOptions } = useSettingsStore();
    if (videoOptions.visualEffects.some((setting) => setting.id === id)) {
      videoOptions.visualEffects = videoOptions.visualEffects.map((setting) =>
        setting.id === id ? { ...setting, version } : setting,
      );
    }
  }

  /**
   * Removes a plugin. The project keeps its settings, in case it is installed again.
   */
  async function remove(id: string): Promise<void> {
    await save((plugins) => plugins.filter(({ manifest }) => manifest.id !== id));
    installedEffects.delete(id);
  }

  /**
   * Moves a plugin to another place in the list, for this project and in this browser.
   */
  async function move(id: string, place: number): Promise<void> {
    const order = installed.value.map((effect) => effect.id).filter((other) => other !== id);
    order.splice(place, 0, id);
    const { videoOptions } = useSettingsStore();
    videoOptions.visualEffects = sortInPlaces(videoOptions.visualEffects, order, ({ id }) => id);
    const effects = order.map((other) => installedEffects.get(other)!);
    installedEffects.clear();
    effects.forEach((effect) => installedEffects.set(effect.id, effect));
    await save((plugins) => sortInPlaces(plugins, order, ({ manifest }) => manifest.id));
  }

  return { installed, load, install, remove, move };
});
