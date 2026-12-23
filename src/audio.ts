/*
connects the two-tone modem to the browser’s speaker and microphone,
*/

import captureUrl from "./capture.ts?worker&url";
import { encodeAudio, ToneReceiver } from "./modem";

function checkSampleRate(context: AudioContext) {
  if (context.sampleRate <= 39_000) {
    throw new Error(
      "This audio device needs a higher sample rate for the two tones.",
    );
  }
}

export async function sendAudio(payload: Uint8Array, signal: AbortSignal) {
  const context = new AudioContext();
  try {
    await context.resume();
    signal.throwIfAborted();
    checkSampleRate(context);

    const samples = encodeAudio(payload, context.sampleRate);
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
  } finally {
    await context.close();
  }
}

export async function listenAudio(
  signal: AbortSignal,
  onMessage: (text: string) => void,
  onReady: () => void,
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access needs HTTPS or localhost.");
  }

  const context = new AudioContext();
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

    const receiver = new ToneReceiver(context.sampleRate, onMessage);
    capture = new AudioWorkletNode(context, "klang-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
    });
    capture.port.onmessage = (event: MessageEvent<Float32Array>) =>
      receiver.push(event.data);
    context.createMediaStreamSource(stream).connect(capture);
    onReady();
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
  } finally {
    capture?.port.close();
    stream?.getTracks().forEach((track) => track.stop());
    await context.close();
  }
}
