import { startModuleWorker } from "@/lib/moduleWorker";
import workerUrl from "./compositor/effects.worker.ts?worker&url";

export type WorkerJob = "preview" | "export";

export function startEffectsWorker(job: WorkerJob): Worker {
  return startModuleWorker(new URL(workerUrl, import.meta.url), job);
}
