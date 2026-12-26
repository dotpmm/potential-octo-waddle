/*
so here, this modem (called the whisper)
finds a chirp, then reads phase changes on a
row of high-frequency carriers (the 2 to 48 bump) */

import { fft, relative, times, type Point } from "./spectrum";

export const SAMPLE_RATE = 48000;
export const FRAME_BYTES = 512;
export const TRAILING_SILENCE_SAMPLES = 192;

const SIZE = 1024;
const PREFIX = 256;
const SYMBOL = SIZE + PREFIX;
const CHIRP = 640;
const GAP = 256;
const CARRIERS = Array.from({ length: 48 }, (_, i) => i + 128);
const CHIRP_START = CARRIERS[0] * SAMPLE_RATE / SIZE;
const CHIRP_END = CARRIERS[CARRIERS.length - 1] * SAMPLE_RATE / SIZE;
const PHASES: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const TRAINING = CARRIERS.map((_, i) => PHASES[((Math.imul(i + 1, 0x45d9f3b) >>> 16) ^ i) & 3]);
const CHIRP_PHASES = Array.from({ length: CHIRP }, (_, i) => {
  const t = i / SAMPLE_RATE;
  const sweep = (CHIRP_END - CHIRP_START) * SAMPLE_RATE / CHIRP;
  const phase = 2 * Math.PI * (CHIRP_START * t + 0.5 * sweep * t * t);
  const fade = Math.sin(Math.PI * i / (CHIRP - 1));
  return [fade * Math.cos(phase), fade * Math.sin(phase)] as const;
});
const CHIRP_POWER = CHIRP_PHASES.reduce((sum, [x, y]) => sum + x * x + y * y, 0);

export function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

function bitsOf(bytes: Uint8Array) {
  return Array.from(bytes).flatMap(byte => Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1));
}

function bytesOf(bits: number[]) {
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length * 8; i++) bytes[i >> 3] |= Number(bits[i] < 0) << (7 - (i & 7));
  return bytes;
}

export interface Packet {
  kind: number;
  data: Uint8Array;
}

function writeSymbol(out: Float32Array, start: number, points: Point[]) {
  const real = new Float64Array(SIZE);
  const imag = new Float64Array(SIZE);
  CARRIERS.forEach((bin, i) => {
    real[bin] = real[SIZE - bin] = points[i][0];
    imag[bin] = points[i][1];
    imag[SIZE - bin] = -points[i][1];
  });
  fft(real, imag, true);
  const scale = SIZE / (3 * Math.sqrt(2 * CARRIERS.length));
  for (let i = 0; i < SYMBOL; i++) out[start + i] = real[(i + SIZE - PREFIX) % SIZE] * scale;
}

function readSymbol(input: number[], start: number) {
  const real = new Float64Array(SIZE);
  // Leave equal room for an early or late chirp lock within the cyclic prefix.
  for (let i = 0; i < SIZE; i++) real[i] = input[start + PREFIX / 2 + i];
  const imag = new Float64Array(SIZE);
  fft(real, imag);
  return CARRIERS.map(bin => [real[bin], imag[bin]] as const);
}

export function modulate({ kind, data }: Packet) {
  if (data.length > FRAME_BYTES) throw new RangeError("Frame is too long.");
  const header = Uint8Array.of(kind, data.length >> 8, data.length & 255, 0);
  header[3] = crc32(header.subarray(0, 3)) & 255;
  const payload = new Uint8Array(data.length + 4);
  payload.set(data);
  new DataView(payload.buffer).setUint32(data.length, crc32(data));
  const headerBits = bitsOf(header);
  const payloadBits = bitsOf(payload);
  const count = Math.ceil(payloadBits.length / CARRIERS.length);
  const out = new Float32Array(CHIRP + GAP + SYMBOL * (2 + count) + TRAILING_SILENCE_SAMPLES);
  CHIRP_PHASES.forEach(([x], i) => { out[i] = x * 0.55; });
  let points = TRAINING;
  let start = CHIRP + GAP;
  writeSymbol(out, start, points);
  start += SYMBOL;

  for (const bits of [headerBits, ...Array.from({ length: count }, (_, i) =>
    payloadBits.slice(i * CARRIERS.length, (i + 1) * CARRIERS.length),
  )]) {
    points = points.map((point, i) => times(point, bits[i] ? [-1, 0] : [1, 0]));
    writeSymbol(out, start, points);
    start += SYMBOL;
  }
  let peak = 1;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}

export class OfdmReceiver {
  readonly diagnostics = {
    bestChirpMatch: 0,
    chirps: 0,
    rejectedHeaders: 0,
    rejectedPayloads: 0,
    decoded: 0,
  };
  private input: number[] = [];
  private cursor = 0;
  private symbolStart = 0;
  private points: Point[] | null = null;
  private header: Uint8Array | null = null;
  private values: number[] = [];

  constructor(private readonly receive: (packet: Packet, frameSamples: number) => void) {}

  push(chunk: Float32Array) {
    for (const sample of chunk) this.input.push(sample);
    while (true) {
      if (!this.points) {
        const start = this.findChirp();
        if (start === null) {
          this.trim();
          return;
        }
        this.symbolStart = start + CHIRP + GAP;
        if (this.input.length < this.symbolStart + SYMBOL) {
          this.cursor = start;
          return;
        }
        this.diagnostics.chirps++;
        this.points = readSymbol(this.input, this.symbolStart);
        this.symbolStart += SYMBOL;
      }

      if (this.input.length < this.symbolStart + SYMBOL) return;
      const next = readSymbol(this.input, this.symbolStart);
      this.symbolStart += SYMBOL;
      const soft = next.map((point, i) => relative(point, this.points![i])[0]);
      this.points = next;

      if (!this.header) {
        const header = bytesOf(soft.slice(0, 32));
        const length = header[1] * 256 + header[2];
        if (length > FRAME_BYTES || (crc32(header.subarray(0, 3)) & 255) !== header[3]) {
          this.diagnostics.rejectedHeaders++;
          this.reset(this.cursor + CHIRP);
        } else {
          this.header = header;
        }
      } else {
        this.values.push(...soft);
        const length = this.header[1] * 256 + this.header[2];
        if (this.values.length < (length + 4) * 8) continue;
        const frame = bytesOf(this.values.slice(0, (length + 4) * 8));
        const data = frame.slice(0, length);
        const valid = new DataView(frame.buffer).getUint32(length) === crc32(data);
        const kind = this.header[0];
        const frameSamples = this.symbolStart - this.cursor;
        this.reset(this.symbolStart - 80);
        if (valid) {
          this.diagnostics.decoded++;
          this.receive({ kind, data }, frameSamples);
        } else {
          this.diagnostics.rejectedPayloads++;
        }
      }
    }
  }

  private score(start: number) {
    let real = 0;
    let imag = 0;
    let energy = 0;
    for (let i = 0; i < CHIRP; i += 2) {
      const x = this.input[start + i];
      real += x * CHIRP_PHASES[i][0];
      imag += x * CHIRP_PHASES[i][1];
      energy += x * x;
    }
    return energy > 1e-8 ? 4 * (real * real + imag * imag) / (energy * CHIRP_POWER) : 0;
  }

  private findChirp() {
    while (this.cursor + CHIRP + 64 <= this.input.length) {
      const candidate = this.score(this.cursor);
      this.diagnostics.bestChirpMatch = Math.max(this.diagnostics.bestChirpMatch, candidate);
      if (candidate < 0.43) {
        this.cursor += 8;
        continue;
      }
      let best = this.cursor;
      let score = 0;
      for (let i = Math.max(0, this.cursor - 12); i <= this.cursor + 64; i++) {
        const match = this.score(i);
        if (match > score) {
          score = match;
          best = i;
        }
      }
      this.diagnostics.bestChirpMatch = Math.max(this.diagnostics.bestChirpMatch, score);
      this.cursor = best;
      return best;
    }
    return null;
  }

  private trim() {
    if (this.cursor > 4096) {
      this.input = this.input.slice(this.cursor - 64);
      this.cursor = 64;
    }
  }

  private reset(cursor: number) {
    this.cursor = Math.max(0, cursor);
    this.points = null;
    this.header = null;
    this.values = [];
    this.trim();
  }
}
