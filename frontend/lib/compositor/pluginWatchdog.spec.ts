import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginWatchdog } from "./pluginWatchdog";

describe("PluginWatchdog", () => {
  const onHang = vi.fn();
  const watchdog = new PluginWatchdog(1000, onHang);

  beforeEach(() => {
    vi.useFakeTimers();
    onHang.mockClear();
  });

  afterEach(() => {
    watchdog.stop();
    vi.useRealTimers();
  });

  it("names the plugin that hasn't returned within the limit", () => {
    watchdog.watch(["discs"]);
    vi.advanceTimersByTime(999);
    expect(onHang).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(onHang).toHaveBeenCalledExactlyOnceWith("The plugin hung.", ["discs"]);
  });

  it("gives each plugin the whole limit", () => {
    watchdog.watch(["discs"]);
    vi.advanceTimersByTime(800);
    watchdog.watch(["sparks", "throb"]);
    vi.advanceTimersByTime(800);
    expect(onHang).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);

    expect(onHang).toHaveBeenCalledExactlyOnceWith("One of the plugins hung.", ["sparks", "throb"]);
  });

  it("never times out while no plugin is running", () => {
    watchdog.watch(["discs"]);
    watchdog.watch([]);
    vi.advanceTimersByTime(100_000);

    expect(onHang).not.toHaveBeenCalled();
  });
});
