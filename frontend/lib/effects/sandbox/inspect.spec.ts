import { describe, expect, it, vi } from "vitest";
import { PluginError } from "../pluginManifest";
import { inspectPlugin } from "./inspect";

vi.mock("../registry", () => ({ EFFECTS: [{ id: "built-in" }] }));

const SOURCE = "export default {}";

const manifest = (change = {}) => ({
  id: "sparkle",
  version: "1.0.0",
  name: "Sparkle",
  description: "Sparkles.",
  ...change,
});

describe("inspectPlugin", () => {
  it("returns the plugin with its code", async () => {
    const plugin = await inspectPlugin(SOURCE, async () => manifest());

    expect(plugin).toEqual({
      manifest: { ...manifest(), options: {}, features: {} },
      source: SOURCE,
    });
  });

  it("refuses empty or overlong code without running it", async () => {
    const read = () => Promise.reject(new Error("it ran"));

    await expect(inspectPlugin("  ", read)).rejects.toThrow("There is no code.");
    await expect(inspectPlugin("x".repeat(1_000_001), read)).rejects.toThrow(/too long/);
  });

  it("refuses an invalid manifest and the id of a built-in effect", async () => {
    await expect(
      inspectPlugin(SOURCE, async () => manifest({ version: undefined })),
    ).rejects.toThrow(PluginError);
    await expect(inspectPlugin(SOURCE, async () => manifest({ id: "built-in" }))).rejects.toThrow(
      /already used by a built-in effect/,
    );
  });
});
