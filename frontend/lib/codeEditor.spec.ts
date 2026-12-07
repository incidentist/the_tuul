import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { toCrLf, windowsLineBreaksOnCopy } from "@/lib/codeEditor";

/**
 * The text that copying `text` puts on the clipboard, after the editor's output filters.
 */
function copied(isWindows: boolean, text: string): string {
  const state = EditorState.create({ doc: text, extensions: [windowsLineBreaksOnCopy(isWindows)] });
  return state
    .facet(EditorView.clipboardOutputFilter)
    .reduce((out, filter) => filter(out, state), text);
}

describe("toCrLf", () => {
  it("turns LF and CRLF line breaks into CRLF", () => {
    expect(toCrLf("one\ntwo\r\nthree")).toBe("one\r\ntwo\r\nthree");
  });

  it("keeps blank lines", () => {
    expect(toCrLf("a/b\n\nc_d\n")).toBe("a/b\r\n\r\nc_d\r\n");
  });
});

describe("windowsLineBreaksOnCopy", () => {
  it("copies with CRLF on Windows", () => {
    expect(copied(true, "Hel/lo\nworld")).toBe("Hel/lo\r\nworld");
  });

  it("leaves the copy alone elsewhere", () => {
    expect(copied(false, "Hel/lo\nworld")).toBe("Hel/lo\nworld");
  });
});
