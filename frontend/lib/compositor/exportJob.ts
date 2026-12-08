// Draws and encodes a whole video without sound, as fast as possible.

import {
  BlobSource,
  BufferTarget,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WEBM,
} from "mediabunny";
import { FrameRenderer } from "./frameRenderer";
import {
  backgroundTimes,
  frameCount,
  frameTime,
  PictureCodec,
  PictureFormat,
} from "./exportFrames";
import type { FromExport, ToExport } from "./exportProtocol";
import type { MediaFrame } from "./protocol";

const post = (message: FromExport, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

const PROGRESS_INTERVAL_FRAMES = 10;

/**
 * Start an encoder that writes an MP4.
 */
async function startOutput({ frameRate, bitrate }: PictureFormat, codec: PictureCodec) {
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new VideoSampleSource({
    codec,
    bitrate,
    // VP9's quality mode is three times slower, and hardly looks better at this bitrate.
    ...(codec === "vp9" && { latencyMode: "realtime" }),
  });
  output.addVideoTrack(source, { frameRate });
  await output.start();
  return { output, source, target };
}

function createSample(bytes: Uint8Array<ArrayBuffer>, frame: number, format: PictureFormat) {
  return new VideoSample(bytes, {
    format: "NV12",
    codedWidth: format.width,
    codedHeight: format.height,
    timestamp: frameTime(frame, format),
    duration: 1 / format.frameRate,
    colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
  });
}

/**
 * Encode a few blank frames, which fails when the browser can't encode the codec.
 * Browsers don't always report this correctly when asked.
 */
async function probeEncoder(format: PictureFormat, codec: PictureCodec) {
  const { output, source, target } = await startOutput(format, codec);
  for (let frame = 0; frame < 3; frame++) {
    const bytes = new Uint8Array(format.width * format.height * 1.5).fill(128);
    const sample = createSample(bytes, frame, format);
    await source.add(sample);
    sample.close();
  }
  await output.finalize();
  if (!target.buffer) {
    throw new Error("The encoder wrote nothing");
  }
}

/**
 * Create a function that gets a sample's picture the right way up.
 * toVideoFrame() ignores the track's rotation and flip, which phone recordings use.
 */
function createUprightConverter(): (sample: VideoSample) => MediaFrame {
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext("2d")!;
  return (sample) => {
    if (sample.rotation === 0 && !sample.flip) {
      return sample.toVideoFrame();
    }
    const { displayWidth, displayHeight } = sample;
    if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
      canvas.width = displayWidth;
      canvas.height = displayHeight;
    }
    sample.draw(context, 0, 0);
    return canvas.transferToImageBitmap();
  };
}

async function render({
  format,
  codec,
  durationSeconds,
  input,
  background,
  ...options
}: Extract<ToExport, { type: "render" }>) {
  const { width, height } = format;
  const canvas = new OffscreenCanvas(width, height);
  let contextLost = false;
  const renderer = new FrameRenderer();
  await renderer.init({
    ...options,
    canvas,
    onEffectError: (effect, message) => post({ type: "effectError", effect, message }),
    onRunning: (plugins) => post({ type: "running", plugins }),
    onContextLost: () => (contextLost = true),
  });
  renderer.resize(width, height);
  await renderer.setInput(input);
  renderer.setBackground(background.color, background.fit, background.image);

  const frames = frameCount(durationSeconds, format);
  const { timeMap } = input.scene;
  const video = background.video
    ? new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(background.video) })
    : null;
  const track = (await video?.getPrimaryVideoTrack()) ?? null;
  if (video && !(track && (await track.canDecode()))) {
    throw new Error("This browser can't read the background video");
  }
  const samples = track
    ? new VideoSampleSink(track).samplesAtTimestamps(
        backgroundTimes(frames, format, timeMap, {
          start: await track.getFirstTimestamp(),
          end: await track.computeDuration(),
        }),
      )
    : null;

  const { output, source, target } = await startOutput(format, codec);
  const toUprightFrame = createUprightConverter();
  for (let frame = 0; frame < frames; frame++) {
    const sample = samples ? ((await samples.next()).value ?? null) : null;
    renderer.render({
      time: frameTime(frame, format),
      frame: sample ? toUprightFrame(sample) : null,
    });
    sample?.close();
    if (contextLost) {
      throw new Error("The GPU context was lost while the video was being drawn");
    }
    const picture = createSample(renderer.readNv12(), frame, format);
    await source.add(picture);
    picture.close();
    if (frame % PROGRESS_INTERVAL_FRAMES === 0) {
      post({ type: "progress", share: frame / frames });
    }
  }
  await output.finalize();
  video?.dispose();
  const buffer = target.buffer!;
  post({ type: "done", buffer }, [buffer]);
}

export async function onMessage({ data }: MessageEvent<ToExport>): Promise<void> {
  try {
    if (data.type === "probe") {
      post({ type: "probing" });
      await probeEncoder(data.format, data.codec);
      post({ type: "probed" });
    } else {
      await render(data);
    }
  } catch (error) {
    post({ type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
}
