// Deterministic PRNG: xoshiro128** seeded through splitmix32.
// Bit-identical on every platform and Node version (pure 32-bit integer arithmetic),
// unlike Math.random, which is neither seedable nor stable across engines.

const splitmix32 = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
};

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    const sm = splitmix32(seed);
    this.a = sm();
    this.b = sm();
    this.c = sm();
    this.d = sm();
  }

  // Independent child stream, e.g. one per grid point, so that results do not depend on loop order.
  fork(tag: number): Rng {
    return new Rng((this.nextU32() ^ Math.imul(tag + 1, 0x9e3779b1)) >>> 0);
  }

  nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.b, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.b << 9) >>> 0;
    this.c ^= this.a;
    this.d ^= this.b;
    this.b ^= this.c;
    this.a ^= this.d;
    this.c ^= t;
    this.d = rotl(this.d, 11);
    return result;
  }

  // Uniform on (0, 1): never returns 0, so log() is safe.
  uniform(): number {
    return (this.nextU32() + 0.5) / 4294967296;
  }

  exp(rate = 1): number {
    return -Math.log(this.uniform()) / rate;
  }

  // Erlang (integer-shape gamma) with given scale.
  erlang(shape: number, scale: number): number {
    let s = 0;
    for (let i = 0; i < shape; i++) s += this.exp();
    return s * scale;
  }

  int(n: number): number {
    return Math.floor(this.uniform() * n);
  }
}

const rotl = (x: number, k: number): number => ((x << k) | (x >>> (32 - k))) >>> 0;
