// A damped spring for a 2D bend: how far a plant is pushed over (x, z), pulled back toward a target (0 when let go).
// The classic mass-spring-damper, x'' = w^2 (target - x) - 2 z w x' (natural frequency w, damping ratio z), stepped
// with semi-implicit (symplectic) Euler at a fixed 1/120 s, so it behaves the same at any frame rate and stays
// stable when frames are long (a long frame is cut into fixed steps, and anything beyond MAX_FRAME is dropped).
// Pure and deterministic: no clock, no randomness.

/** The fixed step, seconds. */
export const SPRING_STEP = 1 / 120;
/** The longest frame the spring will catch up on, seconds (a tab woken after minutes does not run minutes of steps). */
const MAX_FRAME = 0.25;
/** The furthest the bend may go, in plant heights. */
const MAX_BEND = 0.45;

export interface Spring {
  /** The bend now (x, z) and its speed. */
  x: number; z: number; vx: number; vz: number;
  /** Where it is pulled to: the push while the pointer holds the plant, 0 when let go. */
  tx: number; tz: number;
  /** Natural frequency (radians a second) and damping ratio (below 1 overshoots a little). */
  omega: number; zeta: number;
  /** Time not yet stepped, seconds. */
  left: number;
}

/** A spring at rest. `stiffness` is the recipe's motion.stiffness (0.05..1): stiffer plants spring back faster
 * and swing less past the middle. */
export function createSpring(stiffness = 0.5): Spring {
  const s: Spring = { x: 0, z: 0, vx: 0, vz: 0, tx: 0, tz: 0, omega: 0, zeta: 0, left: 0 };
  setStiffness(s, stiffness);
  return s;
}

/** Sets the frequency and damping from motion.stiffness: 0.05 a slow 0.75 Hz sway, 1 a quick 2.4 Hz one. */
export function setStiffness(s: Spring, stiffness: number) {
  const k = Math.min(1, Math.max(0.05, stiffness));
  s.omega = 2 * Math.PI * (0.65 + 1.75 * k);
  s.zeta = 0.28 + 0.2 * k;
}

/** Pulls the spring toward (x, z), clamped to MAX_BEND. */
export function setTarget(s: Spring, x: number, z: number) {
  const m = Math.hypot(x, z), k = m > MAX_BEND ? MAX_BEND / m : 1;
  s.tx = x * k;
  s.tz = z * k;
}

/** Adds speed, as a gust does (cursor speed across the crown). */
export function kick(s: Spring, vx: number, vz: number) {
  s.vx += vx;
  s.vz += vz;
  const m = Math.hypot(s.vx, s.vz), cap = MAX_BEND * s.omega;
  if (m > cap) { s.vx *= cap / m; s.vz *= cap / m; }
}

/** Advances the spring by dt seconds (any dt, in fixed steps). */
export function stepSpring(s: Spring, dt: number) {
  s.left = Math.min(MAX_FRAME, s.left + Math.max(0, dt));
  const w2 = s.omega * s.omega, c = 2 * s.zeta * s.omega, h = SPRING_STEP;
  while (s.left >= h) {
    s.left -= h;
    s.vx += (w2 * (s.tx - s.x) - c * s.vx) * h;
    s.vz += (w2 * (s.tz - s.z) - c * s.vz) * h;
    s.x += s.vx * h;
    s.z += s.vz * h;
  }
  const m = Math.hypot(s.x, s.z);
  if (m > MAX_BEND) { s.x *= MAX_BEND / m; s.z *= MAX_BEND / m; }
}

/** True when it has come to rest at its target (nothing left to draw). */
export function springAtRest(s: Spring, eps = 1e-4) {
  return Math.abs(s.x - s.tx) < eps && Math.abs(s.z - s.tz) < eps && Math.abs(s.vx) < eps * 10 && Math.abs(s.vz) < eps * 10;
}

/** Puts the spring at rest at 0 (reduced motion, a new plant). */
export function resetSpring(s: Spring) {
  s.x = s.z = s.vx = s.vz = s.tx = s.tz = s.left = 0;
}
