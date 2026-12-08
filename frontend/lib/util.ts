import type { SnackbarProgrammatic } from "buefy";

export function readFileAsync(file: File): Promise<string | ArrayBuffer> {
  return new Promise((resolve, reject) => {
    let reader = new FileReader();

    reader.onload = () => {
      if (reader.result === null) {
        reject(new Error("File could not be read"));
        return;
      }
      resolve(reader.result);
    };

    reader.onerror = reject;

    reader.readAsArrayBuffer(file);
  });
}

// Rejects as soon as the signal aborts. The work itself is left running:
// the caller is giving up on it, which is not the same as calling it off.
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

// A broken render logs the same errors on every edit.
// So each message gets at most one notice, and a message logged soon after a notice gets none.
const ERROR_NOTICE_INTERVAL_MS = 10_000;
let errorSnackbar: SnackbarProgrammatic | null = null;
const noticedErrors = new Set<string>();
let lastErrorNoticeAt = -Infinity;

/**
 * Show a notice for the errors logged from now on.
 */
export function noticeErrorsWith(snackbar: SnackbarProgrammatic) {
  errorSnackbar = snackbar;
}

/**
 * Tell the user that an error was logged, once per message.
 */
function noticeError(message: string) {
  if (!errorSnackbar || noticedErrors.has(message)) {
    return;
  }
  noticedErrors.add(message);
  const now = Date.now();
  if (now - lastErrorNoticeAt < ERROR_NOTICE_INTERVAL_MS) {
    return;
  }
  // The time is set before opening, so an error raised by the notice itself gets no notice.
  lastErrorNoticeAt = now;
  errorSnackbar.open({
    message: "Something went wrong and was logged. The browser console has the details.",
    type: "is-danger",
    position: "is-bottom",
    duration: 8000,
  });
}

export function setupErrorHandling() {
  const LOG_ERRORS_TO_SERVER = true;
  const originalConsoleError = console.error;

  if (!LOG_ERRORS_TO_SERVER) {
    return originalConsoleError;
  }

  function logError(error: Error | string, vm: any, info: string) {
    // Convert string errors to Error objects to get stack traces
    const err = error instanceof Error ? error : new Error(error);

    // Extract file and line information from stack trace
    const stackLines = err.stack?.split("\n") || [];
    const errorLocation = stackLines[1]?.match(/\((.*):(\d+):(\d+)\)/) || [];
    const [, filePath, lineNumber, columnNumber] = errorLocation;
    originalConsoleError(err);
    noticeError(err.message);

    // Send the error to the server
    fetch("/log_error", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: err.message,
        stack: err.stack,
        file: filePath?.split("/").slice(-2).join("/") || "unknown", // Last two parts of path
        line: lineNumber ? parseInt(lineNumber, 10) : null,
        column: columnNumber ? parseInt(columnNumber, 10) : null,
        type: err.name,
        info,
        userAgent: navigator.userAgent,
        timestamp: new Date().toISOString(),
        vue: vm
          ? {
              component: vm.$options?.name || "unknown",
              props: vm.$props,
            }
          : undefined,
      }),
    }).catch((e) => {
      // Fallback to original console if server logging fails
      originalConsoleError("Failed to log error to server:", e);
    });
  }

  console.error = function (...args: any[]) {
    try {
      originalConsoleError.apply(console, args);

      // Handle different types of error arguments
      const error = args.find((arg) => arg instanceof Error) || new Error(args.join(" "));
      logError(error, null, args.join(" "));
    } catch (error) {
      originalConsoleError.apply(console, [error]);
    }
  };
  window.addEventListener("error", (event) => {
    // Browsers report a ResizeObserver loop as an error, though nothing failed.
    if (event.message?.startsWith("ResizeObserver loop")) {
      return;
    }
    logError(event.error instanceof Error ? event.error : event.message, null, "uncaught error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason instanceof Error ? event.reason : String(event.reason);
    logError(reason, null, "unhandled rejection");
  });
  return logError;
}
