/*
so here, this modem (called the whisper)
finds a chirp, then reads phase changes on a
row of high-frequency carriers (the 2 to 48 bump) */

import { fft, relative, times, type Point } from "./spectrum";
import { decodePayloadSymbol, encodePayloadSymbol, PAYLOAD_BYTES_PER_SYMBOL } from "./fec";

export const SAMPLE_RATE = 48000;
export const FRAME_BYTES = 512;
export const TRAILING_SILENCE_SAMPLES = 192;

const SIZE = 1024;
const PREFIX = 768;
const FFT_END_MARGIN = 128;
const SYMBOL = SIZE + PREFIX;
const CHIRP = 640;
const GAP = 256;
const FRAME_FORMAT = 0xc0;
const LENGTH_HIGH_MASK = 0x03;
const CRC_BYTES = 4;
const CARRIER_COUNT = 48;
const PHASES: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const TRAINING = Array.from({ length: CARRIER_COUNT }, (_, i) =>
  PHASES[((Math.imul(i + 1, 0x45d9f3b) >>> 16) ^ i) & 3],
);

function createBand(firstBin: number, highpassHz: number, lowpassHz: number) {
  const carriers = Array.from({ length: CARRIER_COUNT }, (_, i) => firstBin + i);
  const chirpStart = carriers[0] * SAMPLE_RATE / SIZE;
  const chirpEnd = carriers[carriers.length - 1] * SAMPLE_RATE / SIZE;
  const sweep = (chirpEnd - chirpStart) * SAMPLE_RATE / CHIRP;
  const chirpPhases = Array.from({ length: CHIRP }, (_, i) => {
    const t = i / SAMPLE_RATE;
    const phase = 2 * Math.PI * (chirpStart * t + 0.5 * sweep * t * t);
    const fade = Math.sin(Math.PI * i / (CHIRP - 1));
    return [fade * Math.cos(phase), fade * Math.sin(phase)] as const;
  });
  const chirpPower = chirpPhases.reduce((sum, [x, y]) => sum + x * x + y * y, 0);
  return { carriers, chirpPhases, chirpPower, highpassHz, lowpassHz };
}

export const BANDS = {
  standard: createBand(128, 5_000, 9_500),
  quiet: createBand(384, 17_000, 21_500),
};
export type Band = keyof typeof BANDS;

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

function writeSymbol(out: Float32Array, start: number, points: Point[], carriers: number[]) {
  const real = new Float64Array(SIZE);
  const imag = new Float64Array(SIZE);
  carriers.forEach((bin, i) => {
    real[bin] = real[SIZE - bin] = points[i][0];
    imag[bin] = points[i][1];
    imag[SIZE - bin] = -points[i][1];
  });
  fft(real, imag, true);
  const scale = SIZE / (3 * Math.sqrt(2 * carriers.length));
  for (let i = 0; i < SYMBOL; i++) out[start + i] = real[(i + SIZE - PREFIX) % SIZE] * scale;
}

function readSymbol(input: number[], start: number, carriers: number[]) {
  const real = new Float64Array(SIZE);
  // Start late in the prefix so delayed paths settle before the FFT window.
  for (let i = 0; i < SIZE; i++) real[i] = input[start + PREFIX - FFT_END_MARGIN + i];
  const imag = new Float64Array(SIZE);
  fft(real, imag);
  return carriers.map(bin => [real[bin], imag[bin]] as const);
}

export function modulate({ kind, data }: Packet, band: Band = "standard") {
  if (data.length > FRAME_BYTES) throw new RangeError("Frame is too long.");
  const header = Uint8Array.of(kind, FRAME_FORMAT | (data.length >> 8), data.length & 255, 0);
  header[3] = crc32(header.subarray(0, 3)) & 255;
  const payload = new Uint8Array(data.length + CRC_BYTES);
  payload.set(data);
  new DataView(payload.buffer).setUint32(data.length, crc32(data));
  const headerBits = bitsOf(header);
  const count = Math.ceil(payload.length / PAYLOAD_BYTES_PER_SYMBOL);
  const out = new Float32Array(CHIRP + GAP + SYMBOL * (2 + count) + TRAILING_SILENCE_SAMPLES);
  const { carriers, chirpPhases } = BANDS[band];
  chirpPhases.forEach(([x], i) => { out[i] = x * 0.55; });
  let points = TRAINING;
  let start = CHIRP + GAP;
  writeSymbol(out, start, points, carriers);
  start += SYMBOL;

  for (const bits of [headerBits, ...Array.from({ length: count }, (_, i) =>
    encodePayloadSymbol(payload, i * PAYLOAD_BYTES_PER_SYMBOL),
  )]) {
    points = points.map((point, i) => times(point, bits[i] ? [-1, 0] : [1, 0]));
    writeSymbol(out, start, points, carriers);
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
    correctedCodewords: 0,
    decoded: 0,
  };
  private input: number[] = [];
  private cursor = 0;
  private symbolStart = 0;
  private points: Point[] | null = null;
  private frame: Uint8Array | null = null;
  private frameKind = 0;
  private frameOffset = 0;
  private frameCorrections = 0;

  private readonly band: (typeof BANDS)[Band];

  constructor(
    private readonly receive: (packet: Packet, frameSamples: number) => void,
    band: Band = "standard",
  ) {
    this.band = BANDS[band];
  }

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
        this.points = readSymbol(this.input, this.symbolStart, this.band.carriers);
        this.symbolStart += SYMBOL;
      }

      if (this.input.length < this.symbolStart + SYMBOL) return;
      const next = readSymbol(this.input, this.symbolStart, this.band.carriers);
      this.symbolStart += SYMBOL;
      const soft = next.map((point, i) => relative(point, this.points![i])[0]);
      this.points = next;

      if (!this.frame) {
        const header = bytesOf(soft.slice(0, 32));
        const length = (header[1] & LENGTH_HIGH_MASK) * 256 + header[2];
        if ((header[1] & ~LENGTH_HIGH_MASK) !== FRAME_FORMAT || length > FRAME_BYTES ||
            (crc32(header.subarray(0, 3)) & 255) !== header[3]) {
          this.diagnostics.rejectedHeaders++;
          this.reset(this.cursor + CHIRP);
        } else {
          this.frame = new Uint8Array(length + CRC_BYTES);
          this.frameKind = header[0];
        }
      } else {
        const frame = this.frame;
        this.frameCorrections += decodePayloadSymbol(soft, frame, this.frameOffset);
        this.frameOffset += PAYLOAD_BYTES_PER_SYMBOL;
        if (this.frameOffset < frame.length) continue;
        const length = frame.length - CRC_BYTES;
        const data = frame.slice(0, length);
        const valid = new DataView(frame.buffer).getUint32(length) === crc32(data);
        const kind = this.frameKind;
        const frameSamples = this.symbolStart - this.cursor;
        if (valid) {
          this.diagnostics.decoded++;
          this.diagnostics.correctedCodewords += this.frameCorrections;
        } else {
          this.diagnostics.rejectedPayloads++;
        }
        this.reset(this.symbolStart - 80);
        if (valid) this.receive({ kind, data }, frameSamples);
      }
    }
  }

  private score(start: number) {
    const { chirpPhases, chirpPower } = this.band;
    let real = 0;
    let imag = 0;
    let energy = 0;
    for (let i = 0; i < CHIRP; i += 2) {
      const x = this.input[start + i];
      real += x * chirpPhases[i][0];
      imag += x * chirpPhases[i][1];
      energy += x * x;
    }
    return energy > 1e-8 ? 4 * (real * real + imag * imag) / (energy * chirpPower) : 0;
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
    this.frame = null;
    this.frameOffset = 0;
    this.frameCorrections = 0;
    this.trim();
  }
}
