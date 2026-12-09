// What the video shows, as data. The subtitles are written from it, and plugins read it.
// This module must have no imports, because the sandbox gives it to plugins.

// Why a row starts: a `|` in the lyrics, or a line that is too wide for the screen.
// With "wrapInSyllable", the wrap splits a syllable in two.
export type RowStart = "break" | "wrap" | "wrapInSyllable";

export type ScreenKind = "lyrics" | "title" | "instrumental";

export type SyllableKind = "sung" | "countIn" | "title" | "bar";

// How the video's time relates to the song's and the background video's.
export interface TimeMap {
  // How long the video plays before the song starts, for a title screen or a quick-start count-in.
  songDelay: number;
  // The background video's offset from the song. A negative offset skips the start of the video.
  backgroundOffset: number;
}

export const NO_DELAY: TimeMap = { songDelay: 0, backgroundOffset: 0 };

export interface SceneVoice {
  // The name is blank when the song has a single unnamed voice.
  name: string;
}

export interface SceneScreen {
  kind: ScreenKind;
  voice: number;
  // In video time, like every time in the scene. A line can be shown outside these times.
  start: number;
  end: number;
  // The part of the canvas that the screen uses while another voice's screen overlaps it.
  // It is null when the screen uses the whole canvas.
  lane: { top: number; height: number } | null;
}

export interface SceneRow {
  // The row's top in the subtitles. The layout has the box of its ink.
  top: number;
  // It is unset on a line's first row.
  startedBy?: RowStart;
  // Indices into the scene's syllables, in the row's order.
  syllables: number[];
}

export interface SceneLine {
  voice: number;
  screen: number;
  shownFrom: number;
  shownUntil: number;
  // In seconds.
  fadeIn: number;
  fadeOut: number;
  rows: SceneRow[];
}

export interface SceneSyllable {
  // A segment shown in several places has the same number in each of them.
  segment: number;
  kind: SyllableKind;
  // The plain text.
  // It is empty for a count-in mark, a bar or a title separator that is drawn as a shape.
  text: string;
  start: number;
  end: number;
  // Indices into the scene's voices, screens and lines.
  voice: number;
  screen: number;
  line: number;
  // The row's index in its line.
  row: number;
}

export interface Scene {
  // In script units (the ASS PlayRes), like every length in the scene.
  canvas: { width: number; height: number };
  timeMap: TimeMap;
  voices: SceneVoice[];
  // The screens are grouped by voice.
  screens: SceneScreen[];
  lines: SceneLine[];
  syllables: SceneSyllable[];
}

/**
 * Convert a video time to a song time.
 */
export function songTime(timeMap: TimeMap, videoTime: number): number {
  return videoTime - timeMap.songDelay;
}

/**
 * Convert a song time to a video time.
 */
export function videoTime(timeMap: TimeMap, songTime: number): number {
  return songTime + timeMap.songDelay;
}

/**
 * Convert a video time to a background video time, without looping or holding the first frame.
 */
export function backgroundTime(timeMap: TimeMap, videoTime: number): number {
  return videoTime - timeMap.songDelay - timeMap.backgroundOffset;
}
