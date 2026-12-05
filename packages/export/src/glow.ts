// A glowing mushroom's emission in the exported file (T-921). In the studio, @foliage/three's solid material adds
// surface.glowColour × surface.glow to the emitted light of the parts surface.glowOn names (packages/three/src/solid.ts,
// glowTail; docs/RECIPE.md). A glTF material emits one colour (emissiveFactor; Khronos, "glTF 2.0 Specification",
// 2021, 3.9.5) and vertex colours cannot emit, so the glowing triangles go in a primitive of their own whose
// material emits, and the rest keep the plain one. Which vertices glow is the same rule as the baked colour's lift
// toward the glow (colour.ts, solid(): the part code in the tint, the cap's underside by uv.x above 1.3).
import type { MeshData, Recipe } from '@foliage/core';

const ON = ['gills', 'spots', 'cap', 'stem', 'all'];
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The mushroom's glow, 0 when it has none (not a fungus, or surface.glow 0 or left out). */
export function glowAmount(recipe: Recipe): number {
  const g = Number((recipe.surface as unknown as Record<string, unknown>).glow ?? 0);
  return recipe.kind === 'fungus' && g > 0 ? Math.min(1, g) : 0;
}

/** How much each vertex glows, 0..1, by its part code (cap 6, stem 7, gills 8, other cap faces 9, warts 11). */
export function glowWeights(recipe: Recipe, m: MeshData): Float32Array {
  const on = Math.max(0, ON.indexOf(String((recipe.surface as unknown as Record<string, unknown>).glowOn ?? 'gills'))), all = on === 4;
  const n = m.positions.length / 3, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const code = Math.round((m.tint ? m.tint[i] : 1) * 10);
    if (code < 6 || code === 10 || code > 11) continue;
    const ul = smooth(1.3, 1.5, m.uvs[i * 2]);
    out[i] = code === 8 ? (on === 0 || all ? 1 : 0) : code === 7 ? (on === 3 || all ? 1 : 0) : code === 11 ? (on === 1 || on === 2 || all ? 1 : 0) : all ? 1 : on === 0 ? ul : on === 2 ? 1 - ul * 0.5 : 0;
  }
  return out;
}

/** The part's triangles split into those that glow (their three vertices' mean weight at least a half) and the rest. */
export function splitGlow(indices: Uint32Array, weights: Float32Array): { glow: Uint32Array; rest: Uint32Array } {
  const glow: number[] = [], rest: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    ((weights[a] + weights[b] + weights[c]) / 3 >= 0.5 ? glow : rest).push(a, b, c);
  }
  return { glow: Uint32Array.from(glow), rest: Uint32Array.from(rest) };
}

/** The emitted colour's strength: the studio's 1.6 × glow, times 0.85 for the mean of its noise and occlusion terms
 * (0.7 + 0.5 × noise, and 0.55..1 by occlusion), so an engine's emission is about as bright as the studio's. */
export const glowStrength = (glow: number) => Math.round(glow * 1.6 * 0.85 * 1000) / 1000;
