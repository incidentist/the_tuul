// The built-in effects: every folder under frontend/effects with an index.ts.

import type { Effect } from ".";

const modules = import.meta.glob<{ default: Effect }>("../../effects/*/index.ts", {
  eager: true,
});

export const EFFECTS: Effect[] = Object.values(modules)
  .map((module) => module.default)
  .sort((a, b) => a.id.localeCompare(b.id));
