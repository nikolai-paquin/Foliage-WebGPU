// Smoothing that behaves the same at any frame rate: move this share of the way toward a target in dt seconds.
//   value += (target - value) * damp(rate, dt)

/** The share of the remaining distance to cover in dt seconds, at `rate` per second. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
