// Wind on a three.js material: the GLSL in glsl/wind.ts spliced in with onBeforeCompile, so the material keeps all
// of three.js's own lighting. The uniforms that change every frame (clock, strength, direction, main bend, push)
// are shared by every material of a plant, its shadow-pass materials included, so one update moves them all;
// height, sway, flutter and stiffness are each plant's own.
//
// The slow part of the wind, the gusting main bend, is worked out here on the CPU once a frame (windState) rather
// than per vertex: it is the same for every vertex. After Sousa, "Vegetation Procedural Animation and Shading in
// Crysis", GPU Gems 3, chapter 16, 2007 (the main bend follows a wind vector that varies slowly).
import * as THREE from 'three';
import { windPars, windVertex } from './glsl/wind';
import { BRUSH_POINTS } from './brush';
import { gpuHooks } from './gpu-hooks';

export interface WindUniforms {
  uTime: { value: number };
  uWind: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uBend: { value: THREE.Vector2 };
  uPush: { value: THREE.Vector2 };
  /** The pointer's brushing trail in the plant's frame (see brush.ts and fwBrush in glsl/wind.ts). */
  uBrush: { value: THREE.Vector4[] };
  uBrushEye: { value: THREE.Vector3 };
  uBrushRadius: { value: number };
  uBrushOn: { value: number };
  uBrushTime: { value: number };
}

/** A plant's own motion settings; brushLean and brushFlutter (default 0) say how it answers the pointer's brush. */
export interface WindSettings { height: number; sway: number; flutter: number; stiffness: number; brushLean?: number; brushFlutter?: number }

export function createWindUniforms(): WindUniforms {
  return {
    uTime: { value: 0 }, uWind: { value: 0 },
    uWindDir: { value: new THREE.Vector2(1, 0) }, uBend: { value: new THREE.Vector2() }, uPush: { value: new THREE.Vector2() },
    uBrush: { value: Array.from({ length: BRUSH_POINTS }, () => new THREE.Vector4()) },
    uBrushEye: { value: new THREE.Vector3() }, uBrushRadius: { value: 0.1 }, uBrushOn: { value: 0 }, uBrushTime: { value: 0 },
  };
}

/** The wind at time t (seconds) for a strength 0..1 and a plant's motion settings: its direction across the
 * ground and the main bend (direction times lean, in plant heights). Deterministic: the same t gives the same wind. */
export function windState(t: number, strength: number, motion: { sway: number; stiffness: number }) {
  // (the direction wanders slowly about +x, a little toward the viewer)
  const angle = 0.35 + 0.3 * Math.sin(t * 0.13) + 0.12 * Math.sin(t * 0.41 + 1.7);
  const dirX = Math.cos(angle), dirZ = Math.sin(angle);
  // Gusts: two slow waves multiplied, so strong moments come irregularly, never dropping to dead calm.
  const gust = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * 0.37)) * (0.55 + 0.45 * Math.sin(t * 1.13 + 1.3));
  // The plant sways about its leaning position at about its own frequency (stiffer: quicker and smaller).
  const k = Math.min(1, Math.max(0.05, motion.stiffness));
  const sway = 0.22 * Math.sin(t * (1.1 + 1.6 * k) * Math.PI) * (0.6 + 0.4 * Math.sin(t * 0.29));
  const lean = strength * strength * motion.sway * 0.16 * (gust + sway) / (0.35 + k);
  return { dirX, dirZ, gust, bendX: dirX * lean, bendZ: dirZ * lean };
}

/** Sets the shared uniforms for time t and a strength. */
export function updateWind(u: WindUniforms, t: number, strength: number, motion: { sway: number; stiffness: number }) {
  const w = windState(t, strength, motion);
  u.uTime.value = t;
  u.uWind.value = strength;
  u.uWindDir.value.set(w.dirX, w.dirZ);
  u.uBend.value.set(w.bendX, w.bendZ);
}

/** The uniforms one plant's materials hold: the shared ones and its own settings. */
export function windUniforms(shared: WindUniforms, settings: WindSettings) {
  return {
    ...shared,
    uHeight: { value: settings.height },
    uSway: { value: settings.sway },
    uFlutter: { value: settings.flutter },
    uStiffness: { value: settings.stiffness },
    uBrushLean: { value: settings.brushLean ?? 0 },
    uBrushFlutter: { value: settings.brushFlutter ?? 0 },
  };
}

/** Splices the wind into a vertex shader's text (`body`: the displacement, the layered wind unless given). */
export const spliceWind = (vertexShader: string, body = windVertex) => vertexShader
  .replace('#include <common>', `#include <common>\n${windPars}`)
  .replace('#include <begin_vertex>', `#include <begin_vertex>\n${body}`);

/** Makes any material bend in the wind (its own lighting untouched). Returns the same material. */
export function addWind<M extends THREE.Material>(material: M, shared: WindUniforms, settings: WindSettings): M {
  if (gpuHooks.wind) return gpuHooks.wind(material, shared, settings) as M; // (WebGPU: the wind as TSL, gpu-hooks.ts)
  const own = windUniforms(shared, settings);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = spliceWind(shader.vertexShader);
  };
  material.customProgramCacheKey = () => 'foliage-wind-m1';
  material.userData.wind = own;
  return material;
}
