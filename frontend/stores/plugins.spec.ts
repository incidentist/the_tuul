import { createPinia, setActivePinia } from "pinia";
import { installedEffects, InstalledPlugin } from "@/lib/effects/installed";
import { usePluginsStore } from "./plugins";
import { useSettingsStore } from "./settings";

const saved = vi.hoisted(() => new Map<string, unknown>());

vi.mock("idb-keyval", () => ({
  get: async (key: string) => saved.get(key),
  set: async (key: string, value: unknown) => void saved.set(key, value),
  del: async (key: string) => void saved.delete(key),
  update: async (key: string, change: (value: unknown) => unknown) =>
    void saved.set(key, change(saved.get(key))),
}));

const KEY = "plugins.installed";

const plugin = (change: { id?: string; version?: string } = {}): InstalledPlugin => ({
  manifest: {
    id: change.id ?? "sparkle",
    version: change.version ?? "1.0.0",
    name: "Sparkle",
    description: "Sparkles.",
    options: {},
    features: {},
  },
  source: "export default {}",
});

describe("the plugins store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    saved.clear();
    installedEffects.clear();
  });

  it("installs a plugin, and loads it the next time", async () => {
    await usePluginsStore().install(plugin());
    installedEffects.clear();
    setActivePinia(createPinia());
    const store = usePluginsStore();

    expect(store.installed).toEqual([]);
    await store.load();
    expect(store.installed.map(({ id, source }) => [id, source])).toEqual([
      ["sparkle", "export default {}"],
    ]);
  });

  it("replaces a plugin with the same id, and updates the project's settings for it", async () => {
    const store = usePluginsStore();
    const { videoOptions } = useSettingsStore();
    await store.install(plugin());
    videoOptions.visualEffects = [
      { id: "sparkle", version: "1.0.0", enabled: true, options: { size: 3 } },
    ];
    await store.install(plugin({ version: "2.0.0" }));

    expect(store.installed).toHaveLength(1);
    expect(saved.get(KEY)).toHaveLength(1);
    expect(videoOptions.visualEffects).toEqual([
      { id: "sparkle", version: "2.0.0", enabled: true, options: { size: 3 } },
    ]);
  });

  it("removes a plugin, and keeps the project's settings for it", async () => {
    const store = usePluginsStore();
    const { videoOptions } = useSettingsStore();
    await store.install(plugin());
    await store.install(plugin({ id: "glow" }));
    const settings = [{ id: "sparkle", version: "1.0.0", enabled: true, options: {} }];
    videoOptions.visualEffects = settings;
    await store.remove("sparkle");

    expect(store.installed.map(({ id }) => id)).toEqual(["glow"]);
    expect(saved.get(KEY)).toHaveLength(1);
    expect(videoOptions.visualEffects).toEqual(settings);
  });

  it("keeps the plugins that another tab installed in the meantime", async () => {
    const store = usePluginsStore();
    saved.set(KEY, [plugin({ id: "glow" })]);
    await store.install(plugin());

    expect((saved.get(KEY) as InstalledPlugin[]).map(({ manifest }) => manifest.id)).toEqual([
      "glow",
      "sparkle",
    ]);
  });

  it("leaves out saved plugins that it can't use", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    saved.set(KEY, [null, {}, { ...plugin(), source: 1 }, { ...plugin(), manifest: {} }, plugin()]);
    const store = usePluginsStore();
    await store.load();

    expect(store.installed.map(({ id }) => id)).toEqual(["sparkle"]);
  });
});
