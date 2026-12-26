/* we are calling it the whispr modem  */

import captureUrl from "./capture.ts?worker&url";
import {
  modulate,
  OfdmReceiver,
  SAMPLE_RATE,
  TRAILING_SILENCE_SAMPLES,
} from "./ofdm";

export interface TransferStats {
  bytes: number;
  seconds: number;
}

function checkSampleRate(context: AudioContext) {
  if (context.sampleRate !== SAMPLE_RATE) {
    throw new Error("Klang needs a 48 kHz audio context.");
  }
}

export async function sendAudio(payload: Uint8Array, signal: AbortSignal) {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    await context.resume();
    signal.throwIfAborted();
    checkSampleRate(context);

    const samples = modulate({ kind: 0, data: payload });
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    await new Promise<void>((resolve) => {
      const stop = () => {
        source.stop();
        resolve();
      };
      source.onended = () => {
        signal.removeEventListener("abort", stop);
        resolve();
      };
      signal.addEventListener("abort", stop, { once: true });
      source.start();
    });
    return {
      bytes: payload.length,
      seconds: (samples.length - TRAILING_SILENCE_SAMPLES) / context.sampleRate,
    };
  } finally {
    await context.close();
  }
}

export async function listenAudio(
  signal: AbortSignal,
  onMessage: (text: string, stats: TransferStats) => void,
  onReady: () => void,
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access needs HTTPS or localhost.");
  }

  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  let stream: MediaStream | undefined;
  let capture: AudioWorkletNode | undefined;

  try {
    await context.resume();
    signal.throwIfAborted();
    checkSampleRate(context);
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    signal.throwIfAborted();
    await context.audioWorklet.addModule(captureUrl);
    signal.throwIfAborted();

    const decoder = new TextDecoder();
    const receiver = new OfdmReceiver((packet, frameSamples) => {
      onMessage(decoder.decode(packet.data), {
        bytes: packet.data.length,
        seconds: frameSamples / context.sampleRate,
      });
    });
    capture = new AudioWorkletNode(context, "klang-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    let ready = false;
    capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!ready) {
        ready = true;
        onReady();
      }
      receiver.push(event.data);
    };
    // Pull the capture node from the destination. Its output buffer stays silent.
    capture.connect(context.destination);
    context.createMediaStreamSource(stream).connect(capture);
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
  } finally {
    capture?.disconnect();
    capture?.port.close();
    stream?.getTracks().forEach((track) => track.stop());
    await context.close();
  }
}
