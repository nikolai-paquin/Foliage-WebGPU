// A pond's outline for a scene's water layer: pure and seeded (core's createRandom), no three.js, so the layout can
// keep plants off the water (or put them in it) and be tested in Node. The shoreline is an oval whose radius wobbles
// with angle on a few seeded sine waves of unrelated frequency, as the lawn's edge does (layout.ts groundTufts).
import { createRandom } from '@foliage/core';

/** A scene's water (scene.json `water`). Every field is optional. */
export interface SceneWater {
  /** The pond's radius in metres, or [across x, across z] for an oval (default 0.4 × the scene's radius). */
  radius?: number | [number, number];
  /** 0..1: how irregular the shoreline is (default 0.5; 0 a clean oval). */
  shape?: number;
  /** The surface's height in metres, a little below the ground (default -0.04). */
  level?: number;
  /** The pond's centre, metres [x, z] from the scene's centre (default [0, 0]). */
  offset?: [number, number];
  /** The deep water's colour (default a murky green-brown). */
  colour?: string;
  /** 0..1: how quickly the water turns from clear at the shore to murky (default 0.6). */
  murk?: number;
  /** 0..1: how much the wind ruffles it (default 0.5; 0 a still mirror). */
  ripple?: number;
  /** The sky the surface reflects where the scene above it does not, its colour (default #0d0f12, near black: the
   * museum's dark backdrop); a lighter blue for a daylit pond. */
  sky?: string;
}

export interface Shore {
  cx: number; cz: number; level: number;
  /** The shore's distance from the centre (metres) toward angle a. */
  edge(a: number): number;
  /** Where (x, z) lies: 0 at the centre, 1 on the shore, above 1 on land (a share of the shore's distance). */
  at(x: number, z: number): number;
}

const TAU = Math.PI * 2;

/** The water's outline for a scene's seed and radius. */
export function shoreOf(seed: number, sceneRadius: number, w: SceneWater): Shore {
  const rng = createRandom(seed).fork('water');
  const r = w.radius ?? sceneRadius * 0.4, [rx, rz] = Array.isArray(r) ? r : [r, r];
  const shape = Math.min(1, Math.max(0, w.shape ?? 0.5));
  const waves = [2, 3, 5, 7, 11].map((f, i) => ({ f, p: rng.float() * TAU, a: shape * rng.range(0.04, 0.12) / (1 + i * 0.6) }));
  const [cx, cz] = w.offset ?? [0, 0];
  const edge = (a: number) => {
    const c = Math.cos(a), s = Math.sin(a), base = (rx * rz) / Math.max(1e-6, Math.hypot(rz * c, rx * s));
    return base * (1 + waves.reduce((t, v) => t + v.a * Math.sin(v.f * a + v.p), 0));
  };
  return {
    cx, cz, level: w.level ?? -0.04, edge,
    at(x, z) { const dx = x - cx, dz = z - cz; return Math.hypot(dx, dz) / Math.max(1e-6, edge(Math.atan2(dz, dx))); },
  };
}
