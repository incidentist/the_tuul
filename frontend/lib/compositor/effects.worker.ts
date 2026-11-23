// Runs the job that the worker is named after.

import type { WorkerJob } from "@/lib/effectsWorker";

const JOBS: Record<WorkerJob, () => Promise<{ onMessage: (event: MessageEvent) => void }>> = {
  preview: () => import("./previewJob"),
};

// These messages arrived before the job was loaded.
const early: MessageEvent[] = [];
self.onmessage = (event) => early.push(event);

const { onMessage } = await JOBS[self.name as WorkerJob]();
self.onmessage = onMessage;
early.forEach(onMessage);
