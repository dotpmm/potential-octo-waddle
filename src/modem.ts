/*
the same 2 tones but now they are shorted by about 50% so total bandwidth is 20 bit/s (theoretically)
and now we got CRC-8 checksum instead of XOR check which is more reliable
*/

export const MAX_BYTES = 64;

const FREQUENCIES = [18_500, 19_500];
const BITS_PER_SECOND = 20;
const TICKS_PER_BIT = 10;
const TICKS_PER_BYTE = 8 * TICKS_PER_BIT;
const PREFIX = [0xaa, 0xaa, 0xff];

function checksum(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
    }
  }
  return crc;
}

export function encodeAudio(payload: Uint8Array, sampleRate: number) {
  if (!payload.length || payload.length > MAX_BYTES) {
    throw new Error(`Enter 1 to ${MAX_BYTES} bytes.`);
  }

  const frame = [...PREFIX, payload.length, ...payload, checksum(payload), 0];
  const bitSamples = Math.round(sampleRate / BITS_PER_SECOND);
  const samples = new Float32Array(frame.length * 8 * bitSamples);
  const fadeSamples = Math.round(sampleRate * 0.005);
  let offset = 0;

  for (const byte of frame) {
    for (let shift = 7; shift >= 0; shift--) {
      const frequency = FREQUENCIES[(byte >> shift) & 1];
      const step = (2 * Math.PI * frequency) / sampleRate;
      for (let i = 0; i < bitSamples; i++, offset++) {
        const gain = Math.min(
          1,
          offset / fadeSamples,
          (samples.length - 1 - offset) / fadeSamples,
        );
        samples[offset] = 0.65 * gain * Math.sin(step * i);
      }
    }
  }

  return samples;
}

export class ToneReceiver {
  private readonly tickWidths: number[];
  private tickIndex = 0;
  private readonly coefficients: number[];
  private readonly previous = [0, 0];
  private readonly older = [0, 0];
  private readonly ticks: number[] = [];
  private sampleCount = 0;
  private inputPower = 0;
  private frame: number[] | null = null;

  constructor(
    sampleRate: number,
    private readonly onMessage: (text: string) => void,
  ) {
    const bitSamples = Math.round(sampleRate / BITS_PER_SECOND);
    this.tickWidths = Array.from(
      { length: TICKS_PER_BIT },
      (_, i) =>
        Math.floor(((i + 1) * bitSamples) / TICKS_PER_BIT) -
        Math.floor((i * bitSamples) / TICKS_PER_BIT),
    );
    this.coefficients = FREQUENCIES.map(
      (frequency) => 2 * Math.cos((2 * Math.PI * frequency) / sampleRate),
    );
  }

  push(samples: Float32Array) {
    for (const sample of samples) {
      this.inputPower += sample * sample;
      for (let tone = 0; tone < this.coefficients.length; tone++) {
        const next =
          sample +
          this.coefficients[tone] * this.previous[tone] -
          this.older[tone];
        this.older[tone] = this.previous[tone];
        this.previous[tone] = next;
      }

      const tickSamples = this.tickWidths[this.tickIndex];
      if (++this.sampleCount === tickSamples) {
        this.tickIndex = (this.tickIndex + 1) % TICKS_PER_BIT;
        const [zero, one] = this.coefficients.map((coefficient, tone) => {
          const a = this.previous[tone];
          const b = this.older[tone];
          return a * a + b * b - coefficient * a * b;
        });
        const enoughTone =
          Math.max(zero, one) > 0.06 * tickSamples * this.inputPower;
        const bit =
          enoughTone && zero > 2 * one
            ? 0
            : enoughTone && one > 2 * zero
              ? 1
              : -1;
        this.previous.fill(0);
        this.older.fill(0);
        this.sampleCount = 0;
        this.inputPower = 0;
        this.readTick(bit);
      }
    }
  }

  private readByte(start: number) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) {
      const middle = start + bit * TICKS_PER_BIT + 2;
      let ones = 0;
      let zeroes = 0;
      for (let tick = middle; tick < middle + 6; tick++) {
        if (this.ticks[tick] === 0) zeroes++;
        if (this.ticks[tick] === 1) ones++;
      }
      if (ones < 4 && zeroes < 4) return -1;
      byte = (byte << 1) | Number(ones >= 4);
    }
    return byte;
  }

  private readTick(bit: number) {
    this.ticks.push(bit);

    if (!this.frame) {
      const prefixTicks = PREFIX.length * TICKS_PER_BYTE;
      if (this.ticks.length < prefixTicks) return;
      if (
        PREFIX.every((byte, i) => this.readByte(i * TICKS_PER_BYTE) === byte)
      ) {
        this.frame = [];
        this.ticks.length = 0;
      } else {
        this.ticks.shift();
      }
      return;
    }

    if (this.ticks.length < TICKS_PER_BYTE) return;
    const byte = this.readByte(0);
    this.ticks.length = 0;
    if (byte < 0 || (!this.frame.length && (byte < 1 || byte > MAX_BYTES))) {
      this.frame = null;
      return;
    }

    this.frame.push(byte);
    const length = this.frame[0];
    if (this.frame.length !== length + 3) return;

    const payload = Uint8Array.from(this.frame.slice(1, length + 1));
    const valid = this.frame[length + 1] === checksum(payload) && byte === 0;
    this.frame = null;
    if (valid) this.onMessage(new TextDecoder().decode(payload));
  }
}
