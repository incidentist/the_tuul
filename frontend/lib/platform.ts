// The operating system the browser runs on, for behavior that differs between them.

const PLATFORM = typeof navigator !== "undefined" ? navigator.platform : "";

// macOS and iOS, where shortcuts use Cmd rather than Ctrl.
export const IS_MAC = /Mac|iPhone|iPad/.test(PLATFORM);

// Windows, where apps expect CRLF line breaks on the clipboard.
export const IS_WINDOWS = /^Win/.test(PLATFORM);
