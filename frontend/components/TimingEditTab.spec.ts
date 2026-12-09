import { describe, it, expect, beforeEach } from "vitest";
import { shallowMount } from "@vue/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { createPinia, setActivePinia } from "pinia";
import TimingEditTab from "@/components/TimingEditTab.vue";
import { useLyricsStore } from "@/stores/lyrics";
import { useTimingsStore } from "@/stores/timings";
import { useAdvancedStore } from "@/stores/advanced";
import { LYRIC_MARKERS } from "@/constants";
import { DISPLAY_PERIOD_WIDENED } from "@/lib/importWarnings";

const { SEGMENT_START, SEGMENT_END } = LYRIC_MARKERS;

const rows = (...values: string[]) => values.join("\n") + "\n";

function mountTab(lyrics = "hel/lo_world") {
  useLyricsStore().setLyrics(lyrics);
  useTimingsStore().resetTimings([
    [0.5, SEGMENT_START],
    [1, SEGMENT_START],
    [1.5, SEGMENT_START],
    [2, SEGMENT_END],
  ]);
  return shallowMount(TimingEditTab);
}

function editorOf(wrapper: ReturnType<typeof mountTab>): EditorView {
  return EditorView.findFromDOM(wrapper.find(".cm-editor").element as HTMLElement)!;
}

describe("TimingEditTab", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it("shows timings.txt without its signature, and no voice row for a single voice", () => {
    const wrapper = mountTab();
    expect(wrapper.vm.draft).toBe(
      rows(
        "page",
        "",
        "-",
        '"hel"    00:00.50',
        '"lo "    00:01.00',
        '"world"  00:01.50  00:02.00',
        "-",
      ),
    );
  });

  it("applies edited times", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace("00:01.00", "00:01.20");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useTimingsStore().activeSegments.map(({ start }) => start)).toEqual([0.5, 1.2, 1.5]);
    expect(wrapper.vm.draft).toBe(wrapper.vm.current);
  });

  it("keeps the review flags of the segments it leaves unchanged", () => {
    const wrapper = mountTab();
    const timings = useTimingsStore();
    timings.resetSegments([
      { text: "hel/", start: 0.5001, review: "moved" },
      { text: "lo_", start: 1, review: "moved" },
      { text: "world", start: 1.5, end: 2, review: "lost" },
    ]);
    wrapper.vm.draft = wrapper.vm.current.replace("00:01.00", "00:01.20");
    wrapper.vm.apply();

    expect(timings.activeSegments.map(({ review }) => review)).toEqual([
      "moved",
      undefined,
      "lost",
    ]);
  });

  it("names the row of an error, and keeps the timings", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace("00:01.00", "00:00.20");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe(
      "Could not apply timings: Row 5: Timecodes must not go backwards: 00:00.50 is followed by 00:00.20.",
    );
    expect(useTimingsStore().activeSegments[1].start).toBe(1);
  });

  it("drops the error once the draft is back to the current timings", async () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace("00:01.00", "00:00.20");
    wrapper.vm.apply();
    await wrapper.vm.$nextTick();

    wrapper.vm.draft = wrapper.vm.current;
    await wrapper.vm.$nextTick();

    expect(wrapper.vm.error).toBe("");
    expect(wrapper.findAll(".cm-lineNumbers .is-error")).toHaveLength(0);
  });

  it("numbers the rows, and marks the row of an error", async () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace("00:01.00", "00:00.20");
    wrapper.vm.apply();
    await wrapper.vm.$nextTick();

    // The line numbers' first element is a hidden one that only sets the gutter's width.
    const numbers = wrapper.findAll(".cm-lineNumbers .cm-gutterElement").slice(1);
    expect(numbers.map((n) => n.text())).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(wrapper.findAll(".cm-lineNumbers .is-error").map((n) => n.text())).toEqual(["5"]);
  });

  it("edits the draft in the editor, and shows a reloaded draft", () => {
    const wrapper = mountTab();
    const view = editorOf(wrapper);
    const at = view.state.doc.toString().indexOf("00:01.00");

    view.dispatch({ changes: { from: at, to: at + 8, insert: "00:01.20" }, userEvent: "input" });
    expect(wrapper.vm.draft).toContain('"lo "    00:01.20');

    wrapper.vm.reload();
    expect(view.state.doc.toString()).toBe(wrapper.vm.current);
  });

  it("doesn't undo across a reload", () => {
    const wrapper = mountTab();
    const view = editorOf(wrapper);
    const at = view.state.doc.toString().indexOf("00:01.00");
    view.dispatch({ changes: { from: at, to: at + 8, insert: "00:01.20" }, userEvent: "input" });

    wrapper.vm.reload();

    expect(undo(view)).toBe(false);
    expect(view.state.doc.toString()).toBe(wrapper.vm.current);
  });

  it("rejects the signature of a timings file", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = "Toul timings 4\n" + wrapper.vm.draft;
    wrapper.vm.apply();

    expect(wrapper.vm.error).toContain("Row 1: This is the first row of timings.txt");
  });

  it("lists what the parser changed", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace(/^-$/m, "00:01.00");
    wrapper.vm.apply();

    expect(wrapper.vm.warnings).toEqual([DISPLAY_PERIOD_WIDENED]);
    expect(useTimingsStore().activeSegments[0].displayStart).toBe(0.5);
  });

  it("applies a mute bound in the second column of a time row", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace(/^-$/m, "-  00:00.25");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useTimingsStore().activeSegments[0].muteStart).toBe(0.25);
    expect(wrapper.vm.draft).toMatch(/^-  00:00\.25$/m);
  });

  it("writes changed words back to the lyrics of a single voice", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace('"world"', '"there"');
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("hel/lo_there");
  });

  it("writes changed words back to the lyrics when the song has several voices", () => {
    const wrapper = mountTab("[Anna]\nhel/lo_world\n[Ben]\nother_words");
    wrapper.vm.draft = wrapper.vm.draft.replace('"world"', '"there"');
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("[Anna]\nhel/lo_there\n[Ben]\nother_words");
    expect(useTimingsStore().segmentsByVoice.Anna[2]).toEqual({
      text: "there",
      start: 1.5,
      end: 2,
    });
  });

  it("shows every voice's lines in the order of the lyrics, each line under its voice row", () => {
    const wrapper = mountTab("[Anna]\nhel/lo_world\n[Ben]\nother_words");

    expect(wrapper.vm.draft).toMatch(/^voice "Anna"\n\npage\n\n-\n"hel"/);
    expect(wrapper.vm.draft).toContain('voice "Ben"\n\n-\n"other "\n"words"\n-\n');
  });

  it("keeps the lyrics as they were written when only times change", () => {
    const wrapper = mountTab("[Anna] hel/lo_world\n[Ben] other_words");
    wrapper.vm.draft = wrapper.vm.draft.replace("00:01.00", "00:01.20");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("[Anna] hel/lo_world\n[Ben] other_words");
    expect(useTimingsStore().segmentsByVoice.Anna[1].start).toBe(1.2);
  });

  it("moves a line past another voice's line, keeping every voice's timings", () => {
    const wrapper = mountTab("[Anna]\nhel/lo\nworld\n[Ben]\nother_words");
    const world = '-\n"world"  00:01.50  00:02.00\n-\n';
    const ben = 'voice "Ben"\n\n-\n"other "\n"words"\n-\n';
    expect(wrapper.vm.draft).toContain(`${world}\n${ben}`);
    wrapper.vm.draft = wrapper.vm.draft.replace(
      `${world}\n${ben}`,
      `${ben}\nvoice "Anna"\n\n${world}`,
    );
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("[Anna]\nhel/lo\n[Ben]\nother_words\n[Anna]\nworld");
    expect(useTimingsStore().segmentsByVoice.Anna.map(({ start }) => start)).toEqual([0.5, 1, 1.5]);
    expect(wrapper.vm.draft).toBe(wrapper.vm.current);
  });

  it("refuses a timed line moved above an earlier line of the same voice, naming the row", () => {
    const wrapper = mountTab("[Anna]\nhel/lo\nworld\n[Ben]\nother_words");
    const hello = '-\n"hel"  00:00.50\n"lo"   00:01.00\n-\n';
    const world = '-\n"world"  00:01.50  00:02.00\n-\n';
    expect(wrapper.vm.draft).toContain(`${hello}\n${world}`);
    wrapper.vm.draft = wrapper.vm.draft.replace(`${hello}\n${world}`, `${world}\n${hello}`);
    wrapper.vm.apply();

    expect(wrapper.vm.error).toContain("Timecodes must not go backwards");
    expect(wrapper.vm.errorRow).toBe(10);
    expect(useLyricsStore().lyricText).toBe("[Anna]\nhel/lo\nworld\n[Ben]\nother_words");
  });

  it("gives a line to the voice row above the line, with the line's timings and review flags", () => {
    const wrapper = mountTab("[Anna]\nhel/lo\nworld\n\n[Ben]\nother_words");
    useTimingsStore().resetVoiceSegments({
      Anna: [
        { text: "hel/", start: 0.5 },
        { text: "lo\n", start: 1 },
        { text: "world", start: 1.5, end: 2, review: "moved" },
      ],
    });
    wrapper.vm.draft = wrapper.vm.current.replace('-\n"world"', 'voice "Ben"\n\n-\n"world"');
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("[Anna]\nhel/lo\n[Ben]\nworld\n\nother_words");
    const { Anna, Ben } = useTimingsStore().segmentsByVoice;
    expect(Anna.map(({ start }) => start)).toEqual([0.5, 1]);
    expect(Ben[0]).toEqual({ text: "world\n\n", start: 1.5, end: 2, review: "moved" });
    expect(wrapper.vm.draft).toBe(wrapper.vm.current);
  });

  it("refuses a voice the lyrics don't name, and a voice left with no line", () => {
    const wrapper = mountTab("[Anna]\nhel/lo_world\n[Ben]\nother_words");
    wrapper.vm.draft = wrapper.vm.current.replace('voice "Ben"', 'voice "Cleo"');
    wrapper.vm.apply();
    expect(wrapper.vm.error).toContain('The lyrics have no voice "Cleo"');
    expect(wrapper.vm.errorRow).toBe(11);

    wrapper.vm.draft = wrapper.vm.current.replace(/voice "Ben"[^]*$/, "");
    wrapper.vm.apply();
    expect(wrapper.vm.error).toContain('The voice "Ben" has no line left');
    expect(useLyricsStore().lyricText).toBe("[Anna]\nhel/lo_world\n[Ben]\nother_words");
  });

  it("only requires times in order in the voices that changed", () => {
    const wrapper = mountTab("[Anna]\nhel/lo_world\n[Ben]\nother_words");
    useTimingsStore().resetVoiceSegments({
      Ben: [
        { text: "other_", start: 5 },
        { text: "words", start: 4 },
      ],
    });
    wrapper.vm.draft = wrapper.vm.current.replace("00:01.00", "00:01.20");
    wrapper.vm.apply();
    expect(wrapper.vm.error).toBe("");

    wrapper.vm.draft = wrapper.vm.current.replace("00:05.00", "00:04.50");
    wrapper.vm.apply();
    expect(wrapper.vm.error).toContain("Timecodes must not go backwards");
    expect(useTimingsStore().segmentsByVoice.Ben[0].start).toBe(5);
  });

  it("writes a new spacer back to the lyrics, keeping the timings", () => {
    const wrapper = mountTab();
    wrapper.vm.draft = wrapper.vm.draft.replace("page\n\n", "page\n\n-\n-\n\n");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("/\nhel/lo_world");
    expect(useTimingsStore().activeSegments[0]).toEqual({
      text: "hel/",
      start: 0.5,
      spacersBefore: 1,
    });
  });

  it("writes a new spacer back to the lyrics when the song has several voices", () => {
    const wrapper = mountTab("[Anna]\nhel/lo_world\n[Ben]\nother_words");
    wrapper.vm.draft = wrapper.vm.draft.replace("page\n\n", "page\n\n-\n-\n\n");
    wrapper.vm.apply();

    expect(wrapper.vm.error).toBe("");
    expect(useLyricsStore().lyricText).toBe("[Anna]\n/\nhel/lo_world\n[Ben]\nother_words");
    expect(useTimingsStore().segmentsByVoice.Anna[0].spacersBefore).toBe(1);
  });

  it("is only visible in advanced mode", async () => {
    const wrapper = mountTab();
    expect(wrapper.attributes("visible")).toBe("false");

    useAdvancedStore().isAdvanced = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.attributes("visible")).toBe("true");
  });
});
