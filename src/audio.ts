/* we are calling it the whispr modem  */

import captureUrl from "./capture.ts?worker&url";
import {
  BANDS,
  modulate,
  OfdmReceiver,
  SAMPLE_RATE,
  TRAILING_SILENCE_SAMPLES,
  type Band,
} from "./ofdm";

const MIN_OUTPUT_DRAIN_SECONDS = 0.25;

export interface TransferStats {
  bytes: number;
  seconds: number;
}

export type ReceiveDiagnostics = OfdmReceiver["diagnostics"] & {
  peakDb: number | null;
  sampleRate: number;
};

function checkSampleRate(context: AudioContext) {
  if (context.sampleRate !== SAMPLE_RATE) {
    throw new Error("Klang needs a 48 kHz audio context.");
  }
}

export async function sendAudio(payload: Uint8Array, signal: AbortSignal, band: Band) {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    await context.resume();
    signal.throwIfAborted();
    checkSampleRate(context);

    const samples = modulate({ kind: 0, data: payload }, band);
    // onended follows the render clock. Keep the output stream open while
    // the final samples are still queued for the speakers.
    const outputDrainSeconds = Math.max(
      MIN_OUTPUT_DRAIN_SECONDS,
      context.baseLatency + (context.outputLatency ?? 0),
    );
    const outputDrainSamples = Math.ceil(outputDrainSeconds * context.sampleRate);
    const buffer = context.createBuffer(1, samples.length + outputDrainSamples, context.sampleRate);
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
  band: Band,
  onMessage: (text: string, stats: TransferStats) => void,
  onReady: () => void,
  onDiagnostics: (diagnostics: ReceiveDiagnostics) => void,
  onSamples: (samples: Float32Array) => void,
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access needs HTTPS or localhost.");
  }

  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  let stream: MediaStream | undefined;
  let capture: AudioWorkletNode | undefined;
  let cleanupCapture: (() => void) | undefined;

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
    }, band);
    const node = new AudioWorkletNode(context, "klang-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    capture = node;
    // Keep out-of-band sound from dominating the chirp detector's energy estimate.
    const highpass = context.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = BANDS[band].highpassHz;
    highpass.Q.value = -3;
    const lowpass = context.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = BANDS[band].lowpassHz;
    lowpass.Q.value = -3;
    // Pull the capture node from the destination. Its output buffer stays silent.
    node.connect(context.destination);
    context.createMediaStreamSource(stream).connect(highpass).connect(lowpass).connect(node);
    await new Promise<void>((resolve, reject) => {
      let ready = false;
      let peak = 0;
      let lastReport = -Infinity;
      const startupTimeout = window.setTimeout(() => {
        reject(new Error("The microphone opened, but no audio samples arrived."));
      }, 5_000);
      const stop = () => resolve();
      signal.addEventListener("abort", stop, { once: true });
      node.onprocessorerror = () => reject(new Error("The microphone audio processor stopped."));
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!ready) {
          ready = true;
          window.clearTimeout(startupTimeout);
          onReady();
        }
        for (const sample of event.data) peak = Math.max(peak, Math.abs(sample));
        onSamples(event.data);
        receiver.push(event.data);
        const now = performance.now();
        if (now - lastReport >= 200) {
          lastReport = now;
          onDiagnostics({
            ...receiver.diagnostics,
            sampleRate: context.sampleRate,
            peakDb: peak > 0 ? Math.round(20 * Math.log10(peak)) : null,
          });
        }
      };
      cleanupCapture = () => {
        window.clearTimeout(startupTimeout);
        signal.removeEventListener("abort", stop);
        node.onprocessorerror = null;
        node.port.onmessage = null;
      };
    });
  } finally {
    cleanupCapture?.();
    capture?.disconnect();
    capture?.port.close();
    stream?.getTracks().forEach((track) => track.stop());
    await context.close();
  }
}
