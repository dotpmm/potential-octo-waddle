// Each OFDM symbol carries four interleaved Hamming(12, 8) codewords.
export const PAYLOAD_BYTES_PER_SYMBOL = 4;
const CODEWORD_BITS = 12;
const DATA_POSITIONS = [3, 5, 6, 7, 9, 10, 11, 12];
const PARITY_POSITIONS = [1, 2, 4, 8];

export function encodePayloadSymbol(bytes: Uint8Array, offset: number) {
  const bits = new Uint8Array(CODEWORD_BITS * PAYLOAD_BYTES_PER_SYMBOL);
  for (let column = 0; column < PAYLOAD_BYTES_PER_SYMBOL; column++) {
    const byte = bytes[offset + column] ?? 0;
    let parity = 0;
    for (let i = 0; i < DATA_POSITIONS.length; i++) {
      const position = DATA_POSITIONS[i];
      const bit = (byte >> (7 - i)) & 1;
      bits[(position - 1) * PAYLOAD_BYTES_PER_SYMBOL + column] = bit;
      if (bit) parity ^= position;
    }
    for (const position of PARITY_POSITIONS) {
      bits[(position - 1) * PAYLOAD_BYTES_PER_SYMBOL + column] = Number((parity & position) !== 0);
    }
  }
  return bits;
}

export function decodePayloadSymbol(soft: number[], bytes: Uint8Array, offset: number) {
  let corrected = 0;
  for (let column = 0; column < PAYLOAD_BYTES_PER_SYMBOL && offset + column < bytes.length; column++) {
    let syndrome = 0;
    for (let position = 1; position <= CODEWORD_BITS; position++) {
      if (soft[(position - 1) * PAYLOAD_BYTES_PER_SYMBOL + column] < 0) syndrome ^= position;
    }

    // A valid syndrome identifies one flipped bit. CRC-32 checks the result
    // because more than one error can also produce a valid-looking syndrome.
    if (syndrome > 0 && syndrome <= CODEWORD_BITS) corrected++;
    let byte = 0;
    for (const position of DATA_POSITIONS) {
      const bit = soft[(position - 1) * PAYLOAD_BYTES_PER_SYMBOL + column] < 0;
      byte = (byte << 1) | Number(bit !== (position === syndrome));
    }
    bytes[offset + column] = byte;
  }
  return corrected;
}
