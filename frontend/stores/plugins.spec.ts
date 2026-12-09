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
    localStorage.clear();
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

  describe("the order of the plugins", () => {
    const setting = (id: string) => ({ id, version: "1.0.0", enabled: true, options: {} });
    const ids = (items: { id: string }[]) => items.map(({ id }) => id).join(" ");
    const savedIds = () =>
      ids((saved.get(KEY) as InstalledPlugin[]).map(({ manifest }) => manifest));

    const installAll = async () => {
      const store = usePluginsStore();
      for (const id of ["ball", "bloom", "smoke"]) {
        await store.install(plugin({ id }));
      }
      return store;
    };

    it("is the project's, and this browser's for the plugins that the project doesn't use", async () => {
      const store = await installAll();
      useSettingsStore().videoOptions.visualEffects = [setting("smoke"), setting("ball")];

      expect(ids(store.installed)).toBe("smoke bloom ball");
    });

    it("changes for the project and this browser when a plugin is moved", async () => {
      const store = await installAll();
      const { videoOptions } = useSettingsStore();
      videoOptions.visualEffects = ["ball", "gone", "smoke"].map(setting);
      await store.move("smoke", 0);

      expect(ids(store.installed)).toBe("smoke ball bloom");
      expect(ids(videoOptions.visualEffects)).toBe("smoke gone ball");
      expect(savedIds()).toBe("smoke ball bloom");
    });

    it("stays the same when a plugin is replaced", async () => {
      const store = await installAll();
      await store.install(plugin({ id: "ball", version: "2.0.0" }));

      expect(ids(store.installed)).toBe("ball bloom smoke");
      expect(savedIds()).toBe("ball bloom smoke");
    });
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
