import { describe, expect, it } from "vitest";
import { backgroundTimes, frameCount, frameTime, pictureFormat } from "./exportFrames";

const RATE = { frameRate: 10 };

const times = (
  frames: number,
  songDelay: number,
  backgroundOffset: number,
  end: number,
  start = 0,
) =>
  [...backgroundTimes(frames, RATE, { songDelay, backgroundOffset }, { start, end })].map(
    (time) => Math.round((time - 0.001) * 1000) / 1000,
  );

describe("the export's frames", () => {
  it("cover the whole video, and no more", () => {
    expect(frameCount(2, RATE)).toBe(20);
    expect(frameCount(2.01, RATE)).toBe(21);
    // This sum is slightly over 0.3.
    expect(frameCount(0.1 + 0.2, RATE)).toBe(3);
    expect(frameCount(0, RATE)).toBe(1);
  });

  it("are spaced by the frame rate", () => {
    expect([0, 1, 25].map((frame) => frameTime(frame, RATE))).toEqual([0, 0.1, 2.5]);
  });

  it("get a higher bitrate at a higher quality, size or frame rate", () => {
    const frame = { width: 1920, height: 1080, frameRate: 30 };
    const { bitrate } = pictureFormat(frame, "standard");

    expect(bitrate).toBe(8087040);
    expect(pictureFormat(frame, "high").bitrate).toBeGreaterThan(bitrate);
    expect(pictureFormat({ ...frame, frameRate: 20 }, "standard").bitrate).toBeLessThan(bitrate);
  });
});

describe("backgroundTimes", () => {
  it("holds the first frame until the song starts, then follows it", () => {
    expect(times(6, 0.3, 0, 100)).toEqual([0, 0, 0, 0, 0.1, 0.2]);
  });

  it("holds it longer for a positive offset, and skips the start for a negative one", () => {
    expect(times(4, 0.1, 0.1, 100)).toEqual([0, 0, 0, 0.1]);
    expect(times(4, 0.1, -2, 100)).toEqual([2, 2, 2.1, 2.2]);
  });

  it("loops a video shorter than the song, from where its track starts", () => {
    expect(times(6, 0, 0, 0.3)).toEqual([0, 0.1, 0.2, 0, 0.1, 0.2]);
    expect(times(5, 0, 0, 1.2, 1)).toEqual([1, 1.1, 1, 1.1, 1]);
  });

  it("reaches a frame that starts exactly at the requested time", () => {
    const format = { frameRate: 30 };
    const timeMap = { songDelay: 7, backgroundOffset: 0 };
    const asked = [...backgroundTimes(400, format, timeMap, { start: 0, end: 100 })];

    for (let frame = 210; frame < 400; frame++) {
      const starts = (frame - 210) / 30;
      expect(asked[frame]).toBeGreaterThanOrEqual(starts);
      expect(asked[frame]).toBeLessThan(starts + 1 / 30);
    }
  });
});
