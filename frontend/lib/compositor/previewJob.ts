// Draws the preview's frames on the page's canvas.

import { FrameRenderer } from "./frameRenderer";
import type { FromCompositor, ToCompositor } from "./protocol";

const post = (message: FromCompositor) => self.postMessage(message);

const renderer = new FrameRenderer();
// Messages are handled one at a time, because some wait for fonts to download.
let queue: Promise<void> = Promise.resolve();

async function handle(data: ToCompositor): Promise<void> {
  switch (data.type) {
    case "init":
      await renderer.init({
        ...data,
        onEffectError: (effect, message) => post({ type: "effectError", effect, message }),
        onRunning: (plugins) => post({ type: "running", plugins }),
        onContextLost: () =>
          post({ type: "failed", message: "The compositor's GPU context was lost" }),
      });
      return post({ type: "ready" });
    case "fonts":
      await renderer.addFonts(data.fonts);
      return post({ type: "fonts", id: data.id });
    case "track":
      return renderer.setTrack(data.content);
    case "input":
      return renderer.setInput(data.input);
    case "background":
      return renderer.setBackground(data.color, data.fit, data.image);
    case "resize":
      return renderer.resize(data.width, data.height);
    case "render": {
      const started = performance.now();
      renderer.render(data);
      await renderer.finish();
      return post({ type: "rendered", milliseconds: performance.now() - started });
    }
  }
}

export function onMessage({ data }: MessageEvent<ToCompositor>): void {
  queue = queue
    .then(() => handle(data))
    .catch((error) =>
      post({ type: "failed", message: error instanceof Error ? error.message : String(error) }),
    );
}
