// Runs the preview, the export or the inspection of a plugin, depending on the worker's name.
// They are one worker so that the code they share, such as the sandbox, is only built once.

import type { WorkerJob } from "@/lib/effectsWorker";

const JOBS: Record<WorkerJob, () => Promise<{ onMessage: (event: MessageEvent) => void }>> = {
  preview: () => import("./previewJob"),
  export: () => import("./exportJob"),
  inspect: () => import("@/lib/effects/sandbox/inspectJob"),
};

// These messages arrived before the job was loaded.
const early: MessageEvent[] = [];
self.onmessage = (event) => early.push(event);

const { onMessage } = await JOBS[self.name as WorkerJob]();
self.onmessage = onMessage;
early.forEach(onMessage);
