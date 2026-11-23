/**
 * Start a module worker. The worker can read its name.
 */
export function startModuleWorker(url: URL, name?: string): Worker {
  if (url.origin === location.origin) {
    return new Worker(url, { type: "module", name });
  }
  // A worker must share the page's origin, but the scripts have another one
  // when FastAPI serves the page and Vite serves the scripts.
  const loader = new Blob([`import ${JSON.stringify(url.href)};`], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(loader), { type: "module", name });
}
