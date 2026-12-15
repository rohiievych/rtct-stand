// Small helpers on 32-bit identifiers.

/** Length of the common binary prefix of two identifiers (0..32). */
export const commonPrefix = (a: number, b: number): number => Math.clz32((a ^ b) >>> 0);

export const hex32 = (id: number): string => (id >>> 0).toString(16).padStart(8, '0');

/** Identifier as binary groups of four bits, the first `bits` bits only: "1011·0010". */
export const binChunks = (id: number, bits: number): string => {
  const parts: string[] = [];
  for (let b = 0; b < bits; b += 4) parts.push(((id >>> (28 - b)) & 0xf).toString(2).padStart(4, '0'));
  return parts.join('·');
};
