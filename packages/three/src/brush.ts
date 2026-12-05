// The pointer's brushing trail: where the pointer has lately been over the plant, as a handful of points the vertex
// shader pushes the plant away from (glsl/wind.ts, fwBrush). The point under the pointer holds at full strength
// while it hovers; points it has left behind let go and spring back, swinging a little past rest before they settle
// (a damped oscillation, e^(-a·t)·cos(w·t)), so a sweep leaves a short wake that closes behind the pointer.
// After the hover-push of grass in the owner's portfolio: Gaussian pushes from recent cursor positions, clamped.
// Pure and deterministic: no clock (the caller hands in dt), no randomness, no three.js.

/** How many points the trail keeps (the shader's uBrush array has as many). */
export const BRUSH_POINTS = 12;
/** Seconds a released point takes to fade out. */
export const BRUSH_LIFE = 1.1;
/** How fast a released point lets go (1/s) and how fast it swings back past rest (radians a second). */
const LET_GO = 4.2, SWING = 2 * Math.PI * 1.5;

export interface Trail {
  /** Positions (3 a point) and ages in seconds since let go (Infinity: unused). */
  readonly at: Float32Array;
  readonly age: Float32Array;
  /** The point the pointer is holding now, or -1. */
  live: number;
}

export function createTrail(): Trail {
  return { at: new Float32Array(BRUSH_POINTS * 3), age: new Float32Array(BRUSH_POINTS).fill(Infinity), live: -1 };
}

/** The pull of a point let go `age` seconds ago: 1 when just let go, swinging a little below 0, then 0. */
export function brushStrength(age: number) {
  if (!(age < BRUSH_LIFE)) return 0;
  // (a gentle start, so letting go does not snap; the tail eased to exactly 0 at BRUSH_LIFE)
  const tail = 1 - (age / BRUSH_LIFE) ** 4;
  return Math.exp(-LET_GO * age) * Math.cos(SWING * age) * tail;
}

/** The pointer is over (x, y, z). Within `spacing` of the point it holds, that point follows it; further, the held
 * point is let go and a new one is taken (the oldest one is reused). */
export function touchTrail(t: Trail, x: number, y: number, z: number, spacing: number) {
  if (t.live >= 0) {
    const i = t.live * 3, dx = t.at[i] - x, dy = t.at[i + 1] - y, dz = t.at[i + 2] - z;
    if (dx * dx + dy * dy + dz * dz < spacing * spacing) { t.at.set([x, y, z], i); return; }
    t.age[t.live] = 0;
  }
  let oldest = -1;
  for (let k = 0; k < BRUSH_POINTS; k++) if (k !== t.live && (oldest < 0 || t.age[k] > t.age[oldest])) oldest = k;
  t.live = oldest;
  t.at.set([x, y, z], oldest * 3);
  t.age[oldest] = 0;
}

/** The pointer has left: the held point lets go too. */
export function leaveTrail(t: Trail) {
  t.live = -1;
}

/** Ages the let-go points by dt seconds. */
export function stepTrail(t: Trail, dt: number) {
  for (let k = 0; k < BRUSH_POINTS; k++) if (k !== t.live && t.age[k] < BRUSH_LIFE) t.age[k] += Math.max(0, dt);
}

/** Writes each point as (x, y, z, strength) into `out` (4 a point; unused points get strength 0). Returns whether
 * any point still pushes. */
export function packTrail(t: Trail, out: Float32Array) {
  let any = false;
  for (let k = 0; k < BRUSH_POINTS; k++) {
    const s = k === t.live ? 1 : brushStrength(t.age[k]);
    out[k * 4] = t.at[k * 3]; out[k * 4 + 1] = t.at[k * 3 + 1]; out[k * 4 + 2] = t.at[k * 3 + 2]; out[k * 4 + 3] = s;
    if (s !== 0) any = true;
  }
  return any;
}

/** Forgets everything (reduced motion, a still stage). */
export function clearTrail(t: Trail) {
  t.age.fill(Infinity);
  t.live = -1;
}
