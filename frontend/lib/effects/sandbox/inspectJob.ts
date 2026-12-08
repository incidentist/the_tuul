// Runs a plugin's module once in the sandbox, to read its manifest.

import { loadSandboxedEffect } from "./quickjsEffect";

export interface InspectRequest {
  source: string;
}

export type InspectResult = { manifest: unknown } | { error: string };

const DEADLINE_MS = 2000;

export async function onMessage({ data }: MessageEvent<InspectRequest>): Promise<void> {
  let result: InspectResult;
  try {
    const { effect, dispose } = await loadSandboxedEffect(data.source, { deadlineMs: DEADLINE_MS });
    // JSON leaves out the effect's functions, which can't be sent to the page.
    result = { manifest: JSON.parse(JSON.stringify(effect)) };
    dispose();
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(result);
}
