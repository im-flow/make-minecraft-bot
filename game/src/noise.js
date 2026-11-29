// Deterministic noise for the sky-world: a small seeded RNG (mulberry32), integer hashing,
// smooth value noise in 2D and 3D, and fractal sums of it. No Math.random anywhere in world
// generation, so a seed always builds the same archipelago.

export function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable 0..1 hash of three integers and a salt. */
export function hash3(x, y, z, salt) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Smooth value noise over the x/z plane, in 0..1. */
export function value2(x, z, salt = 0) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const tx = fade(x - xi);
  const tz = fade(z - zi);
  const a = hash3(xi, 0, zi, salt);
  const b = hash3(xi + 1, 0, zi, salt);
  const c = hash3(xi, 0, zi + 1, salt);
  const d = hash3(xi + 1, 0, zi + 1, salt);
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
}

/** Smooth value noise in the block volume, in 0..1. */
export function value3(x, y, z, salt = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = fade(x - xi);
  const ty = fade(y - yi);
  const tz = fade(z - zi);
  const x0 = lerp(hash3(xi, yi, zi, salt), hash3(xi + 1, yi, zi, salt), tx);
  const x1 = lerp(hash3(xi, yi + 1, zi, salt), hash3(xi + 1, yi + 1, zi, salt), tx);
  const x2 = lerp(hash3(xi, yi, zi + 1, salt), hash3(xi + 1, yi, zi + 1, salt), tx);
  const x3 = lerp(hash3(xi, yi + 1, zi + 1, salt), hash3(xi + 1, yi + 1, zi + 1, salt), tx);
  return lerp(lerp(x0, x1, ty), lerp(x2, x3, ty), tz);
}

/** A three-octave 2D sum, in 0..1. */
export function fbm2(x, z, salt = 0, octaves = 3) {
  let total = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i += 1) {
    total += value2(x * freq, z * freq, salt + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return total / norm;
}

/** A two-octave 3D sum, in 0..1. */
export function fbm3(x, y, z, salt = 0) {
  return (value3(x, y, z, salt) * 2 + value3(x * 2.03, y * 2.03, z * 2.03, salt + 29)) / 3;
}

/**
 * Deterministic scatter offsets inside a disc, for garden tufts, hanging vines and other
 * hand-placed-looking decoration. No RNG is consumed, so callers that already draw from
 * the world's seeded generator keep their sequence.
 */
export function scatter(x, z, count, spread, salt = 0) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const angle = hash3(x, i, z, salt) * Math.PI * 2;
    const radius = Math.sqrt(hash3(x, i + 7, z, salt + 11)) * spread;
    out.push({ dx: Math.round(Math.cos(angle) * radius), dz: Math.round(Math.sin(angle) * radius) });
  }
  return out;
}

/** Pick an element of `list` with the seeded rng. */
export function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

/** A whole number in [min, max]. */
export function range(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}
