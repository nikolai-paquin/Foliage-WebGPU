// The moss layer shared by the bark shader (glsl/bark.ts) and the solid material (solid.ts: stone, a log's moss shell
// and end grain). Written for this project; no code copied.
//
//  - Where: a mask from the surface's rest position and normal in the plant's own frame: upward-facing, toward the
//    moss side (surface.mossSide, north by default), low down (thinning out by surface.mossHeight), in hollows, and in
//    large seeded patches whose edges are frayed by finer noise, so it creeps in ragged tongues. Value noise on the
//    integer lattice (Perlin, "An Image Synthesizer", SIGGRAPH 1985).
//  - Thickness: the bark shader takes the mask as a level its relief is raised to (furrows fill first, then the
//    ridges are buried, and the bark beside it is lowered a little), parallax-marched and shadowed with the bark; the
//    stone raises its bump height by it. Either way the moss sits on top and softens what is under it.
//  - Look: its own fine fuzzy relief, deep green with yellow-green tips and dry brown patches (surface.mossTone
//    leans it golden), lighter and yellower where it thins at its edges (light through it), and a soft sheen toward
//    grazing angles, as velvet has (the retro-reflective rim of fibres; after Westin, Arvo and Torrance, "Predicting
//    Reflectance Functions from Complex Surfaces", SIGGRAPH 1992, folded into the albedo here).
import * as THREE from 'three';
import { mossAmount, type Recipe } from '@foliage/core';
import { linearRgb } from '../bark';

export const mossPars = /* glsl */ `
uniform float uMoss, uMossH, uMossTone;
uniform vec3 uMossC, uMossDir;
float fwMh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fwMn(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fwMh(i), fwMh(i + vec3(1, 0, 0)), f.x), mix(fwMh(i + vec3(0, 1, 0)), fwMh(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(fwMh(i + vec3(0, 0, 1)), fwMh(i + vec3(1, 0, 1)), f.x), mix(fwMh(i + vec3(0, 1, 1)), fwMh(i + 1.0), f.x), f.y), f.z);
}
float mossMask(vec3 p, vec3 n, float cav) {
  if (uMoss <= 0.0) return 0.0;
  float big = fwMn(p * 1.6) * 0.6 + fwMn(p * 4.3 + 3.0) * 0.4, fray = fwMn(p * 19.0) * 0.6 + fwMn(p * 47.0) * 0.4;
  float m = uMoss * 1.8 - 1.05 + 0.5 * n.y + 0.4 * dot(n, uMossDir) + 0.4 * (1.0 - smoothstep(0.0, uMossH, p.y)) + 0.4 * cav + (big - 0.5) * 1.5 + (fray - 0.5) * 0.5;
  return smoothstep(0.0, 0.2, m);
}
vec3 mossColour(vec3 p, float m, float vz) {
  float a = fwMn(p * 8.0), dry = fwMn(p * 3.7 + 5.0), tip = fwMn(p * 150.0) * 0.6 + fwMn(p * 37.0) * 0.4;
  float b = fwMn(p * 23.0);
  vec3 c = uMossC * mix(0.65, 1.9, a * 0.7 + b * 0.3) * mix(vec3(1.0), vec3(1.25, 1.1, 0.7), smoothstep(0.55, 0.9, b));
  c = mix(c, c * vec3(1.7, 1.5, 0.5) + vec3(0.012, 0.012, 0.0), smoothstep(0.45, 0.85, tip + 0.25 * uMossTone) * (0.4 + 0.5 * uMossTone));
  c = mix(c, vec3(0.085, 0.06, 0.03) * (0.7 + 0.6 * a), smoothstep(0.68, 0.84, dry) * 0.35);
  c *= 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.6, m)) * vec3(1.0, 1.1, 0.4);
  return c + (c * 0.6 + uMossC * vec3(0.3, 0.45, 0.12)) * 1.4 * pow(1.0 - clamp(vz, 0.0, 1.0), 3.0);
}
`;

/** The moss uniforms from a recipe: its amount (surface.moss, or a moss epiphyte's), colour, height, tone, side. */
export function mossUniforms(recipe: Recipe) {
  const su = recipe.surface as Recipe['surface'], a = ((su.mossSide ?? 0) * Math.PI) / 180;
  return {
    uMoss: { value: mossAmount(recipe) }, uMossH: { value: su.mossHeight ?? 2 }, uMossTone: { value: su.mossTone ?? 0.4 },
    uMossC: { value: new THREE.Vector3(...linearRgb(su.mossColour, '#2f401b')) }, uMossDir: { value: new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)) },
  };
}
