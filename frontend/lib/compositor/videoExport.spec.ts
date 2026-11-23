import { describe, expect, it, vi } from "vitest";
import { PictureCodec } from "./exportFrames";
import { findSupportedCodec } from "./videoExport";

// Each test uses a different format, because the results are cached.
const format = (width: number) => ({ width, height: 360, frameRate: 30, bitrate: 1e6 });
const encodes = (...codecs: PictureCodec[]) =>
  vi.fn(async (_: unknown, codec: PictureCodec) => codecs.includes(codec));

describe("findSupportedCodec", () => {
  it("prefers H.264, and falls back to VP9", async () => {
    expect(await findSupportedCodec(format(640), encodes("avc", "vp9"))).toBe("avc");
    expect(await findSupportedCodec(format(644), encodes("vp9"))).toBe("vp9");
    expect(await findSupportedCodec(format(648), encodes())).toBeNull();
  });

  it("only tries a format once", async () => {
    const can = encodes("avc");
    await findSupportedCodec(format(652), can);
    await findSupportedCodec(format(652), can);

    expect(can).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed check", async () => {
    const can = encodes("avc").mockRejectedValueOnce(new Error("offline"));

    await expect(findSupportedCodec(format(656), can)).rejects.toThrow("offline");
    expect(await findSupportedCodec(format(656), can)).toBe("avc");
  });
});
