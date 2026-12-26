import { SAMPLE_RATE } from "./ofdm";

export const RECORDING_SAMPLES = 8 * SAMPLE_RATE;

export function recordingWav(samples: Float32Array) {
  const header = new DataView(new ArrayBuffer(56));
  const data = new DataView(new ArrayBuffer(samples.byteLength));
  for (let i = 0; i < samples.length; i++) data.setFloat32(i * 4, samples[i], true);

  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, header.byteLength - 8 + data.byteLength, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 3, true); // IEEE float
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, SAMPLE_RATE, true);
  header.setUint32(28, SAMPLE_RATE * 4, true);
  header.setUint16(32, 4, true);
  header.setUint16(34, 32, true);
  header.setUint32(36, 0x66616374); // fact
  header.setUint32(40, 4, true);
  header.setUint32(44, samples.length, true);
  header.setUint32(48, 0x64617461); // data
  header.setUint32(52, data.byteLength, true);

  return new Blob([header.buffer, data.buffer], { type: "audio/wav" });
}
