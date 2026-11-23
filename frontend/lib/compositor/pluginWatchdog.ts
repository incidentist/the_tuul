// Detects plugins that hang. The sandbox stops most of them,
// but not one that hangs in a single native QuickJS call or on the GPU.

export class PluginWatchdog {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly limitMs: number,
    private readonly onHang: (message: string, plugins: string[]) => void,
  ) {}

  /**
   * Restarts the time limit for the plugins that are now running.
   * An empty list means that none is.
   */
  watch(plugins: string[]) {
    this.stop();
    if (plugins.length > 0) {
      const message = plugins.length > 1 ? "One of the plugins hung." : "The plugin hung.";
      this.timer = setTimeout(() => this.onHang(message, plugins), this.limitMs);
    }
  }

  stop() {
    clearTimeout(this.timer);
  }
}
