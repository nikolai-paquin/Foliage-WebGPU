// Seeded random numbers. Everything random in a plant comes from here, so one seed always grows the same plant.
//
// The generator is sfc32 ("small fast chaotic", Chris Doty-Humphrey, PractRand, 2011), written here from its
// published description: three 32-bit words mixed by add, shift and rotate, plus a counter that rules out short cycles.
// Seeds and labels are scrambled with the 32-bit finaliser of MurmurHash3 (Austin Appleby, 2011) and labels hashed
// with FNV-1a (Fowler, Noll and Vo, 1991), both public domain.
//
// Substreams: fork(label) gives a stream that depends only on the seed and the chain of labels, never on how many
// numbers were drawn before. So adding a new feature (with its own fork) does not reshuffle the rest of the plant.

/** MurmurHash3's 32-bit finaliser: spreads every input bit over every output bit. */
const mix = (h: number) => {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};

/** FNV-1a over a string's UTF-16 code units. */
const hashString = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

export interface Random {
  /** The seed this stream (and every fork of it) came from. */
  readonly seed: number;
  /** The chain of fork labels that led here ('' for the root). */
  readonly path: string;
  /** A whole number in 0..2^32-1. */
  next(): number;
  /** A number in [0, 1). */
  float(): number;
  /** A number in [lo, hi). */
  range(lo: number, hi: number): number;
  /** A whole number in lo..hi, both included. */
  int(lo: number, hi: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  /** One element of a non-empty list. */
  pick<T>(list: readonly T[]): T;
  /** A normally distributed number (Box and Muller, "A note on the generation of random normal deviates", 1958). */
  gaussian(mean?: number, sd?: number): number;
  /** An independent stream named by label: the same seed and label always give the same stream. */
  fork(label: string): Random;
}

/** A seeded stream. The seed is taken as a 32-bit unsigned whole number. */
export function createRandom(seed: number, path = ''): Random {
  const s = Math.trunc(seed) >>> 0;
  const p = hashString(path);
  let a = mix(s ^ 0x9e3779b9);
  let b = mix(p ^ 0x85ebca6b);
  let c = mix((a ^ b ^ 0xc2b2ae35) >>> 0);
  let d = 1;

  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  // (a few rounds so nearby seeds have drifted apart before the first number is used)
  for (let i = 0; i < 12; i++) next();

  const float = () => next() / 4294967296;
  const rng: Random = {
    seed: s,
    path,
    next,
    float,
    range: (lo, hi) => lo + (hi - lo) * float(),
    int: (lo, hi) => lo + Math.floor(float() * (hi - lo + 1)),
    chance: (pr) => float() < pr,
    pick: (list) => {
      if (!list.length) throw new Error('pick() needs a non-empty list');
      return list[Math.floor(float() * list.length)];
    },
    gaussian: (mean = 0, sd = 1) => {
      const u = 1 - float(); // (0, 1]: never log(0)
      const v = float();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    fork: (label) => createRandom(s, `${path}/${label}`),
  };
  return rng;
}
