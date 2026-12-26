/* A radix-2 FFT (some weird maths, reminds me of my semester 2's maths course) */

export type Point = readonly [number, number]

export function times([a, b]: Point, [c, d]: Point): Point {
  return [a * c - b * d, a * d + b * c];
}

export function relative([a, b]: Point, [c, d]: Point): Point {
  return [a * c + b * d, b * c - a * d];
}

export function power([a, b]: Point) {
  return a * a + b * b;
}

export function fft(real: Float64Array, imag: Float64Array, inverse = false) {
  const size = real.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }

  for (let width = 2; width <= size; width *= 2) {
    const step = (inverse ? 2 : -2) * Math.PI / width;
    const a = Math.cos(step);
    const b = Math.sin(step);
    for (let start = 0; start < size; start += width) {
      let c = 1;
      let d = 0;
      for (let i = start; i < start + width / 2; i++) {
        const j = i + width / 2;
        const x = real[j] * c - imag[j] * d;
        const y = real[j] * d + imag[j] * c;
        real[j] = real[i] - x;
        imag[j] = imag[i] - y;
        real[i] += x;
        imag[i] += y;
        [c, d] = [c * a - d * b, c * b + d * a];
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < size; i++) {
      real[i] /= size;
      imag[i] /= size;
    }
  }
}
