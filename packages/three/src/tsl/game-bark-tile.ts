// The baked game bark under WebGPU (T-1117a, third round): game-detailed-bark.ts's cheap tiled bark (createPlant's
// `barkQuality: 'baked'`) as a node material, and the bake copy of the detailed node bark that draws its tile.
//
// The methods are the ones game-detailed-bark.ts cites and this file translates line for line from its GLSL (FRAG_PARS,
// VERT_WT, FRAG_MAIN, the four onBeforeCompile sites): the tile baked by drawing the detailed bark in texture space as
// light maps are (Heckbert, "Adaptive Radiosity Textures for Bidirectional Ray Tracing", 1990); the tile read by
// hex-tiling (Heitz and Neyret, "High-Performance By-Example Noise using a Histogram-Preserving Blending Operator",
// HPG 2018; Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(3), 2022); the normal laid on a frame from the
// screen derivatives (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010); the furrows' three-tap
// shadow (after Tatarchuk, "Dynamic Parallax Occlusion Mapping with Approximate Soft Shadows", I3D 2006).
//
// How it is wired (hooks filled by registerGameGPU in tsl/game.ts):
//  - `gameBarkTiled(detailed, u, shared, settings, opts)`: the cheap material. `detailed` is the detailed node bark
//    (tsl/bark.ts) the classic code made with relief 'none'; its uniform objects (`userData.wind`) and its classic
//    program key (`userData.classicKey`: kind, scan, skin) are all this needs from it. `u` holds the tile's textures
//    and size as `{ value }` objects that game-detailed-bark.ts fills when the bake is done; the texture nodes follow
//    them each frame. The fragment work is WGSL (FRAG_MAIN's translation) run once in setupDiffuseColor; the normal,
//    roughness, cavity and the furrow shadow toward each light are read after it, as tsl/bark.ts does.
//  - `gameBarkTileBake(detailed, mode)`: the bake copy: the detailed node bark drawn at each vertex's `barkTileUv`, its
//    WGSL made neutral where the classic bake makes its GLSL neutral (BAKE_NEUTRAL_WGSL below, the same edits on the
//    translated text), writing its linear base colour and cavity ('colour') or its normal in the strip's frame, coarse
//    height and roughness ('surface'). game-detailed-bark.ts's bakeBarkTileAsync draws it and folds the tile.
//  - Material.onBeforeRender is not called by three's WebGPURenderer, so the cheap material asks for its bake from a
//    uniform's object update instead (`userData.barkKick`), which game-detailed-bark.ts runs after the frame.
//
// Every material made here has its own program key: look-alike node materials otherwise share one program and with it
// the first material's uniform objects (ground-report, T-1115).
import type * as THREE from 'three';
import * as TSL from 'three/tsl';
import { MeshStandardNodeMaterial, PhysicalLightingModel, type NodeMaterial } from 'three/webgpu';
import type { WindSettings, WindUniforms } from '../index';
import { barkSource } from './bark-wgsl';
import { mossWGSL } from './moss';
import { preprocess } from './bark-pre';
import { instanceMatrixOf, windNodes } from './wind';
import { withOutput } from './output';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
type Own = Record<string, { value: any }>;
const {
  abs, attribute, clamp, code, diffuseColor, dot, faceDirection, float, floor, fract, Fn, inverseSqrt, max, min, mix,
  modelViewMatrix, normalGeometry, normalViewGeometry, normalize, positionGeometry, positionLocal, positionView,
  reference, sampler, smoothstep, specularF90, texture, uniform, uv, varying, vec2, vec3, vec4, wgslFn, dFdx, dFdy,
} = TSL as any;

const TYPES = ['furrowed', 'plated', 'papery', 'smooth', 'stringy', 'patchy', 'charred', 'weathered'];

/** The classic bake's edits (game-detailed-bark.ts BAKE_NEUTRAL) on the detailed bark's WGSL (bark-wgsl.ts), in the
 * same order, plus the face turned to the strip (the GLSL's `faceDirection = 1.0`). Test tsl-game finds each. */
export const BAKE_NEUTRAL_WGSL: [string | RegExp, string][] = [
  ['var wt = barkWeather(ang, mw);', 'var wt = vec3f(0.5, 1.0, 0.0);'],
  ['if (wc > 0.002) { wt = mix(', 'if (false) { wt = mix('],
  [/gLich = lichenAt\([^;]*;/g, 'gLich = 0.0;'],
  ['let blot = smoothstep(-la, la, le) * js * step(0.001, uLichen);', 'let blot = 0.0;'],
  ['let spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * js * step(0.001, uLichen);', 'let spot = 0.0;'],
  ['c * (1.0 - 0.28 * js * smoothstep(0.6, 0.85, fwN(vec2f(ang * 2.0, mw * 2.5), 2.0)))', 'c'],
  ['bo = gJs * smoothstep(0.025, 0.07, gBarkRg)', 'bo = 0.0 * smoothstep(0.025, 0.07, gBarkRg)'],
  ['var c = mix(uBarkTop, uBarkAccent, smoothstep(0.35, 0.7, gId));', 'var c = uBarkTop;'],
  ['c = mix(c, vec3f(dot(c, vec3f(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(gBarkQ0 * vec2f(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);', ''],
  ['c *= vec3f(1.0, 0.98, 0.93) + vec3f(0.0, 0.02, 0.07) * fwN(gBarkQ0 * vec2f(3.0, 1.0) + 9.0, 3.0 * gK);', ''],
  ['c *= 0.88 + 0.12 * fwN(gBarkQ0 * vec2f(10.0, 3.0), 10.0 * gK);', ''],
  ['var col = min(c, vec3f(uBarkCap)) * lf;', 'var col = c * lf;'],
  ['fwFace = face;', 'fwFace = 1.0;'],
];

let serial = 0;

// ---- the cheap bark's WGSL (game-detailed-bark.ts FRAG_PARS, VERT_WT and FRAG_MAIN) ----

// (the detailed bark's value noise and Worley cells, taken from its WGSL text as the GLSL takes them from its own: from
// its first function to the line before its pattern's globals)
const NOISE = (() => {
  const t = barkSource({ FW_BARK: '0' }, false).module, a = t.indexOf('fn fwMod('), b = t.indexOf('var<private> gK: f32;', a);
  return a >= 0 && b > a ? t.slice(a, b) : '';
})();
/** True when the detailed bark's WGSL noise was found (test tsl-game). */
export const gameBarkNoiseGPU = NOISE.length > 0;

const PARS = /* wgsl */ `
var<private> uBarkScale: f32;
var<private> uBarkDepth: f32;
var<private> uBarkTan: f32;
var<private> uTwigDk: f32;
var<private> uLichen: f32;
var<private> uBarkFoot: f32;
var<private> uBarkCap: f32;
var<private> uBarkFade: vec2f;
var<private> uTile: vec2f;
var<private> uBarkDeep: vec3f;
var<private> uBarkTop: vec3f;
var<private> uBarkAccent: vec3f;
var<private> uLichenA: vec3f;
var<private> uLichenB: vec3f;
var<private> vOcc: f32;
var<private> vBarkQ: vec2f;
var<private> vBarkJ: vec4f;
var<private> vBarkStem: vec4f;
var<private> vBarkRest: vec4f;
var<private> vBarkObjN: vec3f;
var<private> vBarkUnit: f32;
var<private> vBarkCell: f32;
var<private> vGameWt: vec3f;
var<private> vViewPosition: vec3f;
var<private> vNormal: vec3f;
var<private> fwFace: f32;
${NOISE}
${mossWGSL}
var<private> gTc: vec2f;
var<private> gTx: vec2f;
var<private> gTy: vec2f;
var<private> gTo: vec2f;
var<private> gGx: vec3f;
var<private> gGy: vec3f;
var<private> gBN: vec3f;
var<private> gH: f32;
var<private> gSD: f32;
var<private> gCav: f32;
var<private> gK: f32;
var<private> gFp: f32;
var<private> gS: vec4f;
var<private> gRc: vec4f;
var<private> gRo: vec2f;
fn fwF(f: f32) -> f32 { return 1.0 - smoothstep(0.3, 0.6, gFp * f); }
fn gameRound(rg: f32) -> f32 { return max(1.0, floor(6.2832 * max(rg, 0.002) / uTile.x + 0.5)); }
fn gameTile(q: vec2f, rg: f32, cs: f32, cg: f32) -> vec2f {
  let K = clamp(floor(6.2832 * max(rg, 0.002) * cg / cs + 0.5), 1.0, 255.0); let R = gameRound(rg);
  return vec2f(q.x * R / K, q.y / uTile.y);
}
// (gameRead: GLSL's out parameters col and o are gRc and gRo here)
fn gameRead(t: vec2f, dx: vec2f, dy: vec2f, per: f32, tC: texture_2d<f32>, tS: texture_2d<f32>, sS: sampler) -> vec4f {
#ifdef FW_HEX
#if FW_BARK == 0 || FW_BARK == 4
  let p = t * vec2f(2.0, 0.5);
#else
  let p = t * vec2f(2.0, 1.0);
#endif
  let s = vec2f(p.x - 0.57735027 * p.y, 1.15470054 * p.y); let b = floor(s); let f = s - b;
  var v1 = b; var v2 = b; var v3 = b;
  let z = 1.0 - f.x - f.y;
  var B = vec3f(0.0);
  if (z > 0.0) { B = vec3f(z, f.y, f.x); v1 = b; v2 = b + vec2f(0.0, 1.0); v3 = b + vec2f(1.0, 0.0); }
  else { B = vec3f(-z, 1.0 - f.y, 1.0 - f.x); v1 = b + 1.0; v2 = b + vec2f(1.0, 0.0); v3 = b + vec2f(0.0, 1.0); }
  B *= B * B;
  let o0 = fwH2(v1, per); let o1 = fwH2(v2, per); let o2 = fwH2(v3, per);
  let s0 = textureSampleGrad(tS, sS, t + o0, dx, dy); let s1 = textureSampleGrad(tS, sS, t + o1, dx, dy); let s2 = textureSampleGrad(tS, sS, t + o2, dx, dy);
  let c0 = textureSampleGrad(tC, sS, t + o0, dx, dy); let c1 = textureSampleGrad(tC, sS, t + o1, dx, dy); let c2 = textureSampleGrad(tC, sS, t + o2, dx, dy);
#if FW_BARK == 2
  B *= B;
  var w = B;
#else
  let h = vec3f(s0.b, s1.b, s2.b); var w = B * exp2(8.0 * (h - max(max(h.x, h.y), h.z)));
#endif
  w /= w.x + w.y + w.z;
  let k = inverseSqrt(dot(w, w));
  let cm = textureSampleLevel(tC, sS, t, 12.0); let sm = textureSampleLevel(tS, sS, t, 12.0);
  gRc = clamp(cm + k * (w.x * c0 + w.y * c1 + w.z * c2 - cm), vec4f(0.0), vec4f(1.0));
  gRo = select(select(o2, o1, w.y > w.z), select(o2, o0, w.x > w.z), w.x > w.y);
  let sv = w.x * s0 + w.y * s1 + w.z * s2;
  return vec4f(clamp(sm.rg + k * (sv.rg - sm.rg), vec2f(0.0), vec2f(1.0)), sv.b, sv.a);
#else
  gRo = vec2f(0.0);
  gRc = textureSampleGrad(tC, sS, t, dx, dy);
  return textureSampleGrad(tS, sS, t, dx, dy);
#endif
}
fn gameShadow(L: vec3f, tS: texture_2d<f32>, sS: sampler) -> f32 {
  let lz = dot(L, gBN);
  if (lz <= 0.02 || gSD <= 0.0) { return 1.0; }
  let lp = (L - gBN * lz) / max(lz, 0.15) * gSD;
  let dl = vec2f(dot(lp, gGx), dot(lp, gGy));
  var sh = 0.0;
  for (var i = 1; i <= 3; i++) {
    let f = f32(i) / 3.0 * (1.0 - gH);
    sh = max(sh, smoothstep(0.0, 0.12, textureSampleGrad(tS, sS, gTc + gTo + dl * f, gTx, gTy).b - gH - f));
  }
  return 1.0 - 0.8 * sh;
}
fn gameLichen(q: vec2f, h: f32) -> f32 {
  let n = 0.6 * fwN(q * vec2f(7.0, 2.6) + 3.0, 7.0 * gK) + 0.4 * fwN(q * vec2f(16.0, 6.0) + 11.0, 16.0 * gK);
  let sx = fwN(q * vec2f(50.0, 36.0) + 5.0, 50.0 * gK);
  let side = dot(normalize(vBarkObjN), vec3f(-0.55, 0.3, -0.78));
  return smoothstep(0.6, 0.625, n + 0.25 * uLichen + 0.1 * side + 0.06 * sx - 0.12) * smoothstep(0.5, 0.72, h) * min(1.0, uLichen * 4.0) * mix(1.0, smoothstep(0.3, 0.45, fwN(q * vec2f(70.0, 50.0) + 2.0, 70.0 * gK)), fwF(70.0));
}
`;

const MAIN = /* wgsl */ `
@diagnostic(off, derivative_uniformity)
fn fwGameImpl(tC: texture_2d<f32>, tS: texture_2d<f32>, sS: sampler) -> vec4f {
  if (vBarkRest.y < 0.0) { discard; }
  let cs = vBarkCell; var cg = 1.0;
#if FW_BARK == 0
  cg = mix(1.0, inverseSqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
  let pos = -vViewPosition;
  gBN = normalize(vNormal) * fwFace;
  let gN0 = gBN; let p1 = dpdx(pos); let p2 = dpdy(pos); let r1 = cross(p2, gBN); let r2 = cross(gBN, p1);
  var det = dot(p1, r1);
  det = select(det, 1e-14, abs(det) < 1e-14);
  let tw = select(0.0, smoothstep(0.38, 0.62, vBarkJ.w), vBarkJ.w > 0.0);
  let par = tw > 0.5;
  let rgS = select(vBarkStem.w, vBarkJ.z, par);
  gTc = gameTile(select(vBarkQ, vBarkJ.xy, par), rgS, cs, cg);
  let Rr = gameRound(rgS);
  gTx = dpdx(gTc); gTy = dpdy(gTc);
  gTx.x -= Rr * floor(gTx.x / Rr + 0.5); gTy.x -= Rr * floor(gTy.x / Rr + 0.5);
  gGx = (r1 * gTx.x + r2 * gTy.x) / det; gGy = (r1 * gTx.y + r2 * gTy.y) / det;
  let V = normalize(vViewPosition);
  let vz = dot(V, gBN); let R = select(vBarkStem.x, vBarkJ.z, par);
  var s = gameRead(gTc, gTx, gTy, 2.0 * Rr, tC, tS, sS);
  var c = gRc; gTo = gRo;
  let D = uBarkDepth * cs / uBarkScale * vBarkUnit * smoothstep(0.0, 0.1, R);
  gSD = D * smoothstep(0.04, 0.2, vz) FW_FADE_AT;
  if (tw > 0.05 && tw < 0.95) {
    let ro = select(vBarkJ.z, vBarkStem.w, par);
    let to = gameTile(select(vBarkJ.xy, vBarkQ, par), ro, cs, cg); let ox = dpdx(to); let oy = dpdy(to);
    let s2 = gameRead(to, ox, oy, 2.0 * gameRound(ro), tC, tS, sS); let c2 = gRc;
    let wo = select(tw, 1.0 - tw, par);
    c = mix(c, c2, wo); s = mix(s, s2, wo);
  }
  gH = s.b; gCav = c.a;
  let tex = max(length(gTx), length(gTy)) * f32(textureDimensions(tS, 0).x);
  let sr = s.rg * 2.0 - 1.0;
  let sl = sr * (1.0 + 1.5 * smoothstep(1.0, 8.0, tex));
  let lg = length(gGx); let lb = length(gGy);
  if (lg > 0.0 && lb > 0.0) { gBN = normalize(gGx / lg * sl.x + gGy / lb * sl.y + gBN * sqrt(max(0.05, 1.0 - dot(sr, sr)))); }
  var col = c.rgb; let on = normalize(vBarkObjN);
  let q = vBarkQ; var d1 = dpdx(q); var d2 = dpdy(q);
  gK = clamp(floor(6.2832 * max(vBarkStem.w, 0.002) * cg / cs + 0.5), 1.0, 255.0);
  d1.x -= gK * floor(d1.x / gK + 0.5); d2.x -= gK * floor(d2.x / gK + 0.5);
  gFp = max(length(d1), length(d2)) * (1.0 + 4.0 * (1.0 - smoothstep(0.012, 0.07, R)));
  let ang = q.x / gK; let mw = vBarkRest.w; let mpp = sqrt(length(p1) * length(p2)) / vBarkUnit;
#if FW_BARK != 2
  let sun = smoothstep(0.1, 0.9, dot(on, vec3f(0.6, 0.3, 0.74))) * smoothstep(0.5, 0.95, gH);
  col = mix(col, vec3f(dot(col, vec3f(0.45, 0.4, 0.15))) * 1.08, 0.25 * sun);
#endif
  let wt = vGameWt;
  let far = 1.0 + 0.7 * smoothstep(0.004, 0.025, mpp);
  col *= 0.86 + 0.28 * wt.x;
  let lf = (1.0 - far * select(0.2, 0.3, FW_BARK == 5 || FW_BARK == 2 || FW_BARK == 3) * (1.0 - wt.y)) * (1.0 - far * 0.18 * wt.z);
  let gy = vBarkRest.y / max(vBarkStem.y, 0.004); let soil = 1.0 - smoothstep(0.0, 0.5, gy);
#ifdef FW_SKIN
  let lq = 6.2832 * vBarkStem.w; let ws = dot(on.xz, vec2f(-0.5, -0.85)); let nl = max(16.0, floor(lq / 0.02 + 0.5)); let ng = max(64.0, floor(lq / 0.003 + 0.5));
  let fk = 1.0 - smoothstep(0.002, 0.006, mpp);
  let ln = 0.45 * fwN(vec2f(ang * 5.0, mw * 1.2) + 13.0, 5.0) + 0.3 * fwN(vec2f(ang * 16.0, mw * 4.0) + 5.0, 16.0) + 0.25 * fwN(vec2f(ang * nl, mw * 50.0) + 2.0, nl) + 0.2 * ws;
  let gr = fwN(vec2f(ang * ng, mw * 330.0) + 8.0, ng);
  let le = 3.0 * (ln - 0.56 + 0.15 * uLichen) + 0.2 * (gr - 0.5) * fk; let la = fwidth(le) + 1e-4; let blot = smoothstep(-la, la, le) * step(0.001, uLichen);
  col = mix(col, col * vec3f(1.08, 1.11, 1.04) * (1.1 + 0.16 * (gr - 0.5) * fk), blot);
  let sn = fwN(vec2f(ang * nl * 2.0, mw * 100.0) + 3.0, nl * 2.0) - 0.9; let sa = fwidth(sn) + 1e-4; let spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * step(0.001, uLichen);
  col = mix(col, min(col * 1.45, vec3f(0.5)), spot * 0.8);
#endif
#if FW_BARK == 2
  col = mix(col, col * uBarkAccent / max(uBarkTop, vec3f(0.01)), smoothstep(0.35, 0.7, fwN(q * vec2f(2.0, 0.7) + 5.0, 2.0 * gK)));
  col = mix(col, vec3f(dot(col, vec3f(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(q * vec2f(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);
  col *= vec3f(1.0, 0.98, 0.93) + vec3f(0.0, 0.02, 0.07) * fwN(q * vec2f(3.0, 1.0) + 9.0, 3.0 * gK);
  col *= 0.88 + 0.12 * fwN(q * vec2f(10.0, 3.0), 10.0 * gK);
  col *= 1.0 - 0.28 * smoothstep(0.6, 0.85, fwN(vec2f(ang * 2.0, mw * 2.5), 2.0));
  let rp = vBarkRest.xyz;
  let rk = 1.0 - abs(2.0 * fwMn(rp * vec3f(28.0, 7.0, 28.0)) - 1.0); let rk2 = 1.0 - abs(2.0 * fwMn(rp * vec3f(70.0, 20.0, 70.0) + 3.0) - 1.0);
  let crust = smoothstep(0.15, 0.85, mix(rk, 0.6 * rk + 0.4 * rk2, 1.0 - smoothstep(0.004, 0.01, mpp)));
  {
    let cl = cs * cg; let rgc = vBarkStem.w;
    let bv = fwV(vec2f(ang * 3.0, q.y * cl * 1.2 + 9.0), 3.0, 0.7);
    let bm = -gVn * vec2f(2.1 * rgc, 0.83);
    let ax = abs(bm.x); let br = abs(bm.y + 0.55 * ax + 0.03) / (0.045 * (1.0 - ax / 0.2) + 1e-4);
    let chev = (1.0 - smoothstep(0.75, 1.0, br)) * smoothstep(0.025, 0.07, rgc) * step(bv.z, 0.3) * step(ax, 0.19) * (1.0 - tw);
    col = mix(col, uBarkDeep * (0.55 + 0.9 * crust), chev * 0.9);
    gH = mix(gH, 0.2 + 0.5 * crust, chev); gCav = mix(gCav, 0.25 + 0.35 * crust, chev);
    let ch = -chev * 0.003 * vBarkUnit;
    gBN = normalize(mix(gBN, gN0, 0.6 * chev) - (r1 * dpdx(ch) + r2 * dpdy(ch)) / det);
  }
  let fH = min(1.1, 4.5 * max(vBarkStem.y, 0.05)); let ty = vBarkRest.y / fH;
  if (ty < 1.3 && uBarkFoot > 0.0) {
    let fz = 0.5 * fwMn(rp * vec3f(4.0, 2.0, 4.0)) + 0.3 * fwMn(rp * vec3f(14.0, 6.0, 14.0) + 3.0) + 0.2 * fwMn(rp * vec3f(45.0, 15.0, 45.0) + 7.0);
    let fN = max(4.0, floor(6.2832 * vBarkStem.w / 0.1 + 0.5));
    var fp = vec2f(ang * fN, vBarkRest.y / 0.35);
    fp.x += 0.5 * (fwN(vec2f(ang * fN, vBarkRest.y / 0.12), fN) - 0.5);
    let fv = fwV(fp, fN, 1.0);
    let fl = mix(0.045, 0.36, fract(fv.z * 7.13)) * (1.0 + 0.6 * (1.0 - ty)); let fw = mix(0.08, 0.3, fract(fv.z * 3.71)) * (1.0 - 0.4 * ty);
    let dy = -gVn.y; let tp = max(0.0, 1.0 - dy * dy / (fl * fl));
    let dxx = min(abs(gVn.x), abs(gVn.x + 0.7 * step(fract(fv.z * 11.3), 0.33) * max(dy, 0.0)));
    let fd = dxx / (fw * sqrt(tp) + 1e-3) + 0.7 * (fwMn(rp * vec3f(90.0, 30.0, 90.0)) - 0.5) + 0.3 * (fz - 0.5);
    let fm = uBarkFoot * max(smoothstep(-0.05, 0.05, 0.27 - ty + 0.3 * (fz - 0.5) + 0.35 * (fwMn(rp * vec3f(7.0, 1.2, 7.0) + 2.0) - 0.5)), (1.0 - smoothstep(0.75, 1.0, fd)) * step(0.001, tp) * step(fv.z, 1.0 - 1.15 * ty));
    col = mix(col, mix(uBarkDeep * 0.3, vec3f(dot(uBarkTop, vec3f(0.3, 0.4, 0.3))) * vec3f(0.06, 0.053, 0.045), crust) * (0.8 + 0.4 * fwMn(rp * 9.0)), fm);
    gH = mix(gH, 0.25 + 0.7 * crust, fm);
    let wh = fm * (0.2 + crust) * 0.007 * vBarkUnit;
    gBN = normalize(mix(gBN, gN0, 0.85 * fm) - (r1 * dpdx(wh) + r2 * dpdy(wh)) / det);
    gCav = mix(gCav, mix(0.35, 1.0, crust), fm);
  }
#endif
  let grey = dot(col, vec3f(0.3, 0.55, 0.15));
  col *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 1.8, gy));
  let earth = mix(mix(col, vec3f(grey), 0.45) * vec3f(0.6, 0.52, 0.42), vec3f(0.05, 0.036, 0.024), 0.65);
  col = mix(col, earth, soil * soil * 0.92 * (1.0 - 0.15 * gH));
  let fo = (1.0 - smoothstep(0.0, 0.4, gy)) * (0.5 - 0.5 * on.y);
  col *= 1.0 - 0.3 * fo; gCav *= 1.0 - 0.55 * fo;
  col *= 1.0 - 0.12 * (1.0 - smoothstep(0.6, 0.98, vOcc)) * smoothstep(0.1, 0.6, vBarkRest.y);
  var mt = 0.0;
  let mM = mossMask(vBarkRest.xyz, on, 0.0);
  if (mM > 0.0) {
    let l = mix(-0.3, 1.0, mM) + (fwMn(vBarkRest.xyz * 90.0) - 0.5) * 0.2;
    mt = smoothstep(-0.02, 0.05, l - gH * (1.0 - 0.2 * smoothstep(0.0, 0.3, mM)));
    col = mix(col, mossColour(vBarkRest.xyz, mM, vz), mt);
    gBN = normalize(mix(gBN, gN0, 0.7 * mt)); gH = max(gH, l); gCav = mix(gCav, 1.0, 0.5 * mt);
  }
#ifndef FW_SKIN
  if (uLichen > 0.0) {
#ifdef FW_SCAN
    gK *= 2.0; gFp *= 2.0;
    var lich = gameLichen(q * 2.0, smoothstep(0.25, 0.85, gH));
    gK *= 0.5; gFp *= 0.5;
#else
    var lich = gameLichen(q, gH);
#endif
    lich *= (1.0 - soil) * (1.0 - mt);
    var lc = mix(uLichenA, uLichenB, step(0.45, fwN(q * vec2f(5.0, 1.6) + 7.7, 5.0 * gK)));
    lc = mix(vec3f(dot(lc, vec3f(0.3, 0.55, 0.15))), lc, 0.6);
    col = mix(col, lc * (0.5 + 0.7 * fwN(q * vec2f(110.0, 80.0), 110.0 * gK)), lich * 0.85);
  }
#endif
  col = mix(col, uBarkDeep, uTwigDk * (1.0 - smoothstep(0.005, 0.02, vBarkStem.w)));
  gS = vec4f(s.rgb, mix(s.a, 1.0, mt));
  return vec4f(min(col, vec3f(uBarkCap)) * lf, 1.0);
}
`;

const ARGS: [string, string][] = [
  ['U0', 'vec4f'], ['U1', 'vec4f'], ['U2', 'vec4f'], ['tile', 'vec2f'],
  ['deep', 'vec3f'], ['top', 'vec3f'], ['accent', 'vec3f'], ['la', 'vec3f'], ['lb', 'vec3f'], ['mc', 'vec3f'], ['md', 'vec3f'],
  ['occ', 'f32'], ['q', 'vec2f'], ['bj', 'vec4f'], ['stem', 'vec4f'], ['rest', 'vec4f'], ['objN', 'vec3f'], ['unit', 'f32'], ['cell', 'f32'], ['wt', 'vec3f'],
  ['pv', 'vec3f'], ['nv', 'vec3f'], ['face', 'f32'],
];
const ENTRY = /* wgsl */ `
fn fwGame(${ARGS.map(([n, t]) => `${n}: ${t}`).join(', ')}, tC: texture_2d<f32>, tS: texture_2d<f32>, sS: sampler) -> vec4f {
  uBarkScale = U0.x; uBarkDepth = U0.y; uBarkTan = U0.z; uTwigDk = U0.w;
  uLichen = U1.x; uBarkFoot = U1.y; uBarkCap = U1.z; uMoss = U1.w;
  uMossH = U2.x; uMossTone = U2.y; uBarkFade = U2.zw; uTile = tile;
  uBarkDeep = deep; uBarkTop = top; uBarkAccent = accent; uLichenA = la; uLichenB = lb; uMossC = mc; uMossDir = md;
  vOcc = occ; vBarkQ = q; vBarkJ = bj; vBarkStem = stem; vBarkRest = rest; vBarkObjN = objN; vBarkUnit = unit; vBarkCell = cell; vGameWt = wt;
  vViewPosition = -pv; vNormal = nv; fwFace = face;
  return fwGameImpl(tC, tS, sS);
}
`;
// (VERT_WT: the weathering's three slow noises, per vertex)
const VERT = /* wgsl */ `
fn fwGameWt(q: vec2f, mww: f32, bw: f32, cell: f32, tan: f32) -> vec3f {
  var cgw = 1.0;
#if FW_BARK == 0
  cgw = mix(1.0, inverseSqrt(1.0 + tan * tan), smoothstep(0.8, 1.1, abs(tan)));
#endif
  let Kw = clamp(floor(6.2832 * max(bw, 0.002) * cgw / cell + 0.5), 1.0, 255.0); let aw = q.x / Kw;
  return vec3f(fwN(vec2f(aw * 3.0, mww * 0.7), 3.0), smoothstep(0.32, 0.68, fwN(vec2f(aw * 6.0, mww * 0.3), 6.0)), fwN(vec2f(aw * 3.0, mww * 1.1 + 5.0), 3.0));
}
`;
const GETTERS = {
  normal: 'fn fwGameN(d: vec4f) -> vec3f { return gBN; }',
  rough: 'fn fwGameR(d: vec4f) -> f32 { return gS.a; }',
  cavity: 'fn fwGameC(d: vec4f) -> f32 { return gCav; }',
  shadow: 'fn fwGameS(L: vec3f, d: vec4f, tS: texture_2d<f32>, sS: sampler) -> f32 { return gameShadow(L, tS, sS); }',
};

/** The cheap bark's WGSL for one program (test tsl-game): module, entry, vertex weathering, getters. */
export function gameBarkSource(defines: Record<string, string>, fade: boolean) {
  const defs = { ...defines, FW_FADE_AT: fade ? '* (1.0 - smoothstep(uBarkFade.x, uBarkFade.y, length(vViewPosition)))' : '' };
  return { module: preprocess(PARS + MAIN, defs), entry: ENTRY, noise: NOISE, vertex: preprocess(VERT, defs), getters: GETTERS };
}

// ---- the lighting (as tsl/bark.ts BarkLighting: the classic sites RE_Direct_GameBark and aomap_fragment) ----

class GameBarkLighting extends PhysicalLightingModel {
  constructor(private readonly fw: { shadow: ((L: N) => N) | null; occ: N; cav: N }) { super(); }
  direct(input: N, builder: N) {
    super.direct(this.fw.shadow ? { ...input, lightColor: input.lightColor.mul(this.fw.shadow(input.lightDirection)) } : input, builder);
  }
  start(builder: N) {
    super.start(builder);
    // (glsl/leaf.ts occlusionFragment, then the cavity: after the lights, before they are summed)
    const { directDiffuse, directSpecular, indirectDiffuse, indirectSpecular } = builder.context.reflectedLight;
    const occ = clamp(this.fw.occ, 0, 1), cav = this.fw.cav, amb = mix(0.15, 1, occ.mul(occ));
    indirectDiffuse.mulAssign(amb.mul(cav));
    indirectSpecular.mulAssign(amb.mul(cav));
    directDiffuse.mulAssign(mix(0.45, 1, occ).mul(mix(0.85, 1, cav)));
    directSpecular.mulAssign(mix(0.2, 1, occ));
  }
}
class GameBarkNodeMaterial extends MeshStandardNodeMaterial {
  fwColour: N = null;
  fwLight: ConstructorParameters<typeof GameBarkLighting>[0] | null = null;
  fwKey = '';
  setupDiffuseColor(builder: N) {
    super.setupDiffuseColor(builder);
    if (this.fwColour) (diffuseColor as N).assign(this.fwColour);
  }
  setupSpecular() { super.setupSpecular(); (specularF90 as N).assign(0.5); }
  setupLightingModel() { return new GameBarkLighting(this.fwLight!) as never; }
  customProgramCacheKey() { return this.fwKey; }
}

/** What the cheap bark reads from game-detailed-bark.ts: the tile's textures and size (`{ value }` objects). */
export interface GameBarkTileUniforms { uTileC: { value: THREE.Texture | null }; uTileS: { value: THREE.Texture | null }; uTile: { value: THREE.Vector2 }; uBarkFade: { value: THREE.Vector2 } }

/** The cheap bark's node material (hook `gameBarkTiled`; see the head of this file). */
export function createGameBarkGPU(detailed: THREE.Material, u: GameBarkTileUniforms, shared: WindUniforms, settings: WindSettings, opts: { hex: boolean; none: boolean; fade: boolean }): THREE.Material {
  const own = detailed.userData.wind as Own, key = String(detailed.userData.classicKey ?? '');
  const parts = key.startsWith('foliage-bark-m4-') ? key.slice('foliage-bark-m4-'.length).split('-') : ['furrowed'];
  const type = Math.max(0, TYPES.indexOf(parts[0])), isScan = parts.includes('scan');
  const defines: Record<string, string> = { FW_BARK: String(type) };
  if (isScan) defines.FW_SCAN = '';
  if (parts.includes('skin')) defines.FW_SKIN = '';
  if (opts.hex) defines.FW_HEX = '';
  const src = gameBarkSource(defines, opts.fade);
  const f = (k: string): N => (own[k] ? reference('value', 'float', own[k]) : float(0));
  const v3 = (k: string): N => (own[k] ? reference('value', 'vec3', own[k]) : vec3(0));
  const tan = f('uBarkTan'), scale = f('uBarkScale'), grow = f('uBarkGrow'), seed = f('uBarkSeed');

  // The vertex side (glsl/bark.ts barkVertex, as tsl/bark.ts translates it): trunk space and the collar's parent space.
  const bark = attribute('bark', 'vec4') as N, bj = attribute('barkJoint', 'vec4') as N, uv0 = uv() as N;
  const cg: N = type === 0 ? mix(1, inverseSqrt(tan.mul(tan).add(1)), smoothstep(0.8, 1.1, abs(tan))) : float(1);
  const rg = max(bark.w, 0.002), cs = scale.mul(clamp(grow.mul(max(bark.y, rg).sub(0.12)).div(0.25).add(1), 1, 2.2));
  const K = clamp(floor(rg.mul(6.2832).mul(cg).div(cs).add(0.5)), 1, 255);
  const sy = fract(seed.mul(7.13)).mul(53), v = uv0.y.add(floor(bark.z.mul(97)).mul(3.7));
  const rp = max(bj.z, 0.002), Kp = clamp(floor(rp.mul(6.2832).mul(cg).div(cs).add(0.5)), 1, 255);
  const round = (k: N, uu: N, vv: N, r: N, s: N) => k.mul(uu.add(tan.mul(vv).div(max(r, 0.03).mul(6.2832))).add(s));
  const qV = isScan
    ? vec2(round(K, uv0.x, v, rg, seed), v.div(min(cs.mul(cg), rg.mul(15.708))).add(sy))
    : vec2(round(K, uv0.x, v, rg, seed.mul(7)), v.div(cs.mul(cg)).add(sy.mul(7)));
  const jV = isScan
    ? vec4(round(Kp, bj.x, bj.y, rp, seed), bj.y.div(min(cs.mul(cg), rp.mul(15.708))).add(sy), bj.z, bj.w)
    : vec4(round(Kp, bj.x, bj.y, rp, seed.mul(7)), bj.y.div(cs.mul(cg)).add(sy.mul(7)), bj.z, bj.w);
  const unit = Fn((builder: N) => {
    const axis = builder.object?.isInstancedMesh ? vec4(instanceMatrixOf(builder).element(0).xyz, 0) : vec4(1, 0, 0, 0);
    return varying(modelViewMatrix.mul(axis).xyz.length(), 'fwGameUnit');
  })();
  const wtV = (wgslFn(src.vertex, [code(src.noise, [], 'wgsl')]) as N)([qV, v, bark.w, cs, tan]);

  // The tile: texture nodes that follow game-detailed-bark.ts's objects (flat until the bake is done).
  const tC = (texture(u.uTileC.value) as N).onRenderUpdate(() => u.uTileC.value ?? undefined);
  const tS = (texture(u.uTileS.value) as N).onRenderUpdate(() => u.uTileS.value ?? undefined);
  const sS = sampler(tC);
  const tile = reference('value', 'vec2', u.uTile);
  const fade = reference('value', 'vec2', u.uBarkFade);
  const occ = varying(attribute('occlusion', 'float'), 'fwGameOcc');
  const lib = code(src.module, [], 'wgsl');
  const args: N[] = [
    vec4(scale, f('uBarkDepth'), tan, f('uTwigDk')), vec4(f('uLichen'), f('uBarkFoot'), f('uBarkCap'), f('uMoss')), vec4(f('uMossH'), f('uMossTone'), fade.x, fade.y), tile,
    v3('uBarkDeep'), v3('uBarkTop'), v3('uBarkAccent'), v3('uLichenA'), v3('uLichenB'), v3('uMossC'), v3('uMossDir'),
    occ, varying(qV, 'fwGameQ'), varying(jV, 'fwGameJ'), varying(bark, 'fwGameStem'), varying(vec4(positionGeometry, v), 'fwGameRest'),
    varying(normalGeometry, 'fwGameObjN'), unit, varying(cs, 'fwGameCell'), varying(wtV, 'fwGameWt'),
    positionView, normalViewGeometry, faceDirection, tC, tS, sS,
  ];
  const res = (wgslFn(src.entry, [lib]) as N)(args).toVar('fwGameRes');
  const get = (s: string) => wgslFn(s, [lib]) as N;
  const m = new GameBarkNodeMaterial();
  m.metalness = 0; m.roughness = 1;
  m.fwKey = `foliage-gamebark-gpu-${key}-${opts.hex ? 'hex' : 'plain'}-${opts.none ? 'none' : opts.fade ? 'fade' : 'full'}-${++serial}`;
  m.positionNode = windNodes(shared, settings).displace(positionLocal);
  m.fwColour = res;
  m.normalNode = get(GETTERS.normal)([res]);
  m.roughnessNode = get(GETTERS.rough)([res]);
  const shadow = get(GETTERS.shadow);
  m.fwLight = { shadow: opts.none ? null : (L: N) => shadow([L, res, tS, sS]), occ, cav: get(GETTERS.cavity)([res]) };
  // (the bake asked for from the first object drawn, as the classic onBeforeRender does: three's WebGPURenderer calls
  // no material onBeforeRender, so a uniform's object update carries it; it multiplies nothing in)
  const kick = (uniform as N)(0).onObjectUpdate((frame: N) => {
    const k = m.userData.barkKick as ((r: unknown, g: unknown) => void) | undefined;
    if (k && frame.object?.geometry) k(frame.renderer, frame.object.geometry);
    return 0;
  });
  m.roughnessNode = (m.roughnessNode as N).add(kick);
  m.name = 'foliage-gamebark';
  return withOutput(m as unknown as NodeMaterial) as unknown as THREE.Material;
}

// ---- the tile's bake copy (game-detailed-bark.ts tileMaterial) ----

/** The bark's call in a bake copy's WGSL (`… = fwBark(…)`) given the copy's own view position and normal varyings
 * (fwTileV, fwTileN) in place of three's positionView and normalViewGeometry; see gameBarkTileBake. */
export function viewArgs(code: string): string {
  return code.split('\n').map((l) => (/=\s*fwBark\(/.test(l) ? l.replace(/\b(v_)?positionView\b/, 'fwTileV').replace(/\bnormalViewGeometry\b/, 'fwTileN') : l)).join('\n');
}

/** A copy of the detailed node bark that draws the strip into the tile (hook `gameBarkTileBake`). */
export function gameBarkTileBake(detailed: THREE.Material, mode: 'colour' | 'surface'): THREE.Material {
  const src = detailed as N, c = new (detailed.constructor as new () => N)();
  for (const k of Object.keys(detailed)) {
    if (/^(id|uuid|userData|version|setupFog)$/.test(k) || (k.startsWith('_') && k !== '_alphaTest')) continue;
    c[k] = src[k];
  }
  c.userData = detailed.userData;
  c.fog = false; c.transparent = false; c.side = 2; /* DoubleSide */
  c.vertexNode = vec4(attribute('barkTileUv', 'vec2').mul(2).sub(1), 0, 1);
  // (the view position and normal, as varyings of this copy's own: with a vertexNode set, three r187 rebuilds
  // positionView in the fragment stage from the clip position (the fake one here) through the inverse projection, about
  // (0, 0, -1) with a pixel 1/30 of its size (measured 2026-12-01), which made every derivative the bark takes, and so
  // its relief's slopes, three to four times too steep; the bark's call is given these instead, in its WGSL text below)
  const MW = (TSL as any).modelWorldMatrix as N, CV = (TSL as any).cameraViewMatrix as N;
  const vp = varying(CV.mul(MW.mul(vec4(positionGeometry, 1))).xyz, 'fwTileV') as N;
  const vn = varying(CV.mul(MW.mul(vec4(normalGeometry, 0))).xyz, 'fwTileN') as N;
  const keep = vec4(dot(vp, vn).mul(0));
  if (mode === 'colour') c.outputNode = vec4((diffuseColor as N).rgb, src.fwLight?.cav ?? float(1)).add(keep);
  else {
    // (the coarse height: one more getter on the detailed bark's own WGSL module, found through its roughness call)
    const rn = src.roughnessNode, H = (wgslFn('fn fwTileH(d: vec4f) -> f32 { return gBarkH; }', rn.functionNode.includes) as N)(rn.parameters);
    c.outputNode = Fn(() => {
      const gN = normalize(vn), t0 = dFdx(vp), b0 = dFdy(vp);
      const gT = normalize(t0.sub(gN.mul(dot(gN, t0)))).toVar();
      const gB = normalize(b0.sub(gN.mul(dot(gN, b0))).sub(gT.mul(dot(gT, b0))));
      const nn = normalize(src.normalNode);
      return vec4(vec2(dot(nn, gT), dot(nn, gB)).mul(0.5).add(0.5), clamp(H, 0, 1), src.roughnessNode);
    })().add(keep);
  }
  // (the bake's neutral terms: the classic edits on the GLSL, here on the finished WGSL)
  const build = c.build.bind(c);
  c.build = (builder: N) => {
    const buildCode = builder.buildCode.bind(builder);
    builder.buildCode = () => {
      buildCode();
      let t = builder.fragmentShader as string;
      for (const [a, b] of BAKE_NEUTRAL_WGSL) t = t.replace(a, b);
      t = viewArgs(t);
      builder.fragmentShader = t;
    };
    return build(builder);
  };
  const k = `foliage-gamebark-tile-${mode}-${++serial}`;
  c.customProgramCacheKey = () => k;
  c.name = k;
  return c as THREE.Material;
}

export type { NodeMaterial };
void dFdx; void dFdy;
