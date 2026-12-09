import bufferToWav from "audiobuffer-to-wav";

export function wavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const wav = bufferToWav({
    numberOfChannels: channels.length,
    sampleRate,
    length: channels[0].length,
    getChannelData: (c: number) => channels[c],
  } as AudioBuffer);
  return new Blob([wav], { type: "audio/wav" });
}
