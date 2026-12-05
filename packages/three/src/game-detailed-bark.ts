// The detailed plant's cheap bark for game use (T-962): createPlant's and createScene's `barkQuality: 'baked'`.
//
// Why: in a forest the detailed bark costs most of the detailed level's GPU time, and most of that is not its relief
// march but the per-pixel work every bark pixel does (T-944): the height function (Worley cells and value noise in
// several octaves) is read a dozen times a pixel, for the surface, its normal and the soft furrow shadow toward every
// light. Seen from one to a few metres all that work gives the same answer pixel after pixel, so it is done once.
//
// Method: the bark's procedural surface is baked once per bark recipe into a small tiling texture set, by drawing the
// detailed bark material itself in texture space (as light maps are: Heckbert, "Adaptive Radiosity Textures for
// Bidirectional Ray Tracing", 1990; Borshukov and Lewis, "Realistic Human Face Rendering for The Matrix Reloaded",
// 2003): a flat strip of bark standing for the trunk, square to an eye far off, its bark coordinates laid out so that
// texel (x, y) is trunk-space point (K x, M y), its colour, cavity, normal (in the strip's frame), coarse height and
// roughness read back. The strip is drawn an eighth larger each way and the overhang cross-faded into the opposite
// edge so the tile repeats without a seam; the blend leans toward the higher relief (height-based blending, after
// Bloom, "Terrain Texture Compositing by Blending in the Frame-Buffer", 2000), so ridges interlock instead of ghosting.
// The cheap shader reads the tile in the same trunk space the detailed shader uses (the stem's cells round and along,
// the tile repeated a whole number of times round each stem so there is no seam at u = 0/1), lays the normal on a
// frame from the screen derivatives (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010), shadows the
// furrows with a three-tap march in the baked height toward each light (after Tatarchuk, "Dynamic Parallax Occlusion
// Mapping with Approximate Soft Shadows", 2006), faded by distance as `{ near, far }` asks. (No parallax: one
// offset-limited step, Welsh, "Parallax Mapping with Offset Limiting", 2004, was tried and smeared the scanned barks'
// ridges sideways at 1.2 m, T-962.)
// What position alone decides is never baked (T-967): a tile repeats, so a lichen patch or a dark band baked into it
// came back every metre, and the slow light and dark the detailed bark lays by place round and along the stem was
// baked at one place for every tree (the same patch: its weathering there was lighter than the mean, so every baked
// trunk was 4 to 11 sRGB steps lighter, T-967). The bake draws with those terms set neutral (BAKE_NEUTRAL) and the
// cheap shader lays them on per pixel from the same uniforms and the same small functions (the detailed shader's
// value noise and Worley cells, taken from its text; the moss's from glsl/moss.ts): the weathering (drift, rain
// tracks, bosses, stronger far off), the sun-bleached side, lichen, beech's lichen blots, birch's grey bands and
// black foot, moss, the damp and soil at the foot, the pale twigs' dark tone. What stays in the tile: the pattern,
// its relief, cavity and roughness, and the marks placed in the pattern's own space (birch's chevrons, beech's
// scars), which the stochastic tiling below scatters instead of repeating. What is lost is in docs/USAGE.md.
// The tile is read without visible repetition by hex-tiling (Heitz and Neyret, "High-Performance By-Example Noise
// using a Histogram-Preserving Blending Operator", HPG 2018; Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(3),
// 2022), as the detailed bark reads a scan: trunk space cut into a triangle grid, two vertices a tile; each vertex
// reads the tile at its own random offset and a pixel blends its triangle's three readings by sharpened barycentric
// weight, then by height, so the higher ridge wins instead of two ghosting.
import * as THREE from 'three';
import { mossAmount, type Recipe } from '@foliage/core';
import { createBarkMaterial, type BarkRelief } from './materials';
import { addOns } from './addons';
import { windUniforms, type WindSettings, type WindUniforms } from './wind';
import { occlusionFragment } from './glsl/leaf';
import { gpuHooks } from './index';
import { barkFragmentPars } from './glsl/bark';
import { mossPars } from './glsl/moss';
import { BARK_TYPES, type BarkTextures } from './bark';

/** One baked bark tile: colour (rgb sRGB, a the cavity) and surface (rg the normal round and along, b the coarse
 * height, a the roughness), `size` square; `cells` round and `along` (trunk-space units) it covers; `density`
 * texels a metre; `bytes` on the GPU with mips. */
export interface BarkTile { size: number; colour: THREE.DataTexture; surface: THREE.DataTexture; cells: number; along: number; density: number; metres: number; bytes: number; ms: number }

/** The tile's size in texels (default 512, the owner's choice, 2026-11-30; 1024 is four times the memory) and the metres round it aims to cover (default 1); `hex: false` reads it
 * plainly, repeating (for measuring the hex-tiling's cost). */
export interface BarkTileOptions { size?: number; metres?: number; hex?: boolean }

/** What the bake sets neutral in its copy of the detailed shader (see the file's head): the weathering by place (drift
 * 1, no rain-track or boss dark), lichen, beech's lichen blots and spots, birch's grey bands and black chevrons. Each found in the
 * detailed text where that bark kind has it (test t967). */
export const BAKE_NEUTRAL: [string | RegExp, string][] = [
  ['vec3 wt = barkWeather(ang, mw);', 'vec3 wt = vec3(0.5, 1.0, 0.0);'],
  ['if (wc > 0.002) wt = mix(', 'if (false) wt = mix('],
  [/gLich = lichenAt\([^;]*;/g, 'gLich = 0.0;'],
  ['blot = smoothstep(-la, la, le) * js * step(0.001, uLichen);', 'blot = 0.0;'],
  ['spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * js * step(0.001, uLichen);', 'spot = 0.0;'],
  ['c * (1.0 - 0.28 * js * smoothstep(0.6, 0.85, fwN(vec2(ang * 2.0, mw * 2.5), 2.0)))', 'c'],
  ['bo = gJs * smoothstep(0.025, 0.07, gBarkRg)', 'bo = 0.0 * smoothstep(0.025, 0.07, gBarkRg)'],
  // (papery bark's broad tan, grey and tinted patches, T-969: a fifth to half a metre across, cut into hex cells they
  // came back as smears; laid on per pixel instead)
  ['vec3 c = mix(uBarkTop, uBarkAccent, smoothstep(0.35, 0.7, gId));', 'vec3 c = uBarkTop;'],
  ['c = mix(c, vec3(dot(c, vec3(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(gBarkQ0 * vec2(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);', ''],
  ['c *= vec3(1.0, 0.98, 0.93) + vec3(0.0, 0.02, 0.07) * fwN(gBarkQ0 * vec2(3.0, 1.0) + 9.0, 3.0 * gK);', ''],
  ['c *= 0.88 + 0.12 * fwN(gBarkQ0 * vec2(10.0, 3.0), 10.0 * gK);', ''],
  // (and the albedo's cap, T-969: the detailed bark caps after the drift and every layer; capped in the tile and then
  // lightened by the drift a pale bark came out lighter, darkened by the patches darker)
  ['diffuseColor.rgb *= min(c, vec3(uBarkCap)) * lf;', 'diffuseColor.rgb *= c * lf;'],
];

const OV = 0.125;
const own = (m: THREE.Material) => m.userData.wind as Record<string, { value: unknown }>;
const num = (m: THREE.Material, k: string) => own(m)[k].value as number;
// (the detailed bark's program key: under WebGPU the node bark keeps the classic key it was made from, tsl/bark.ts)
const keyOf = (m: THREE.Material) => (m.userData.classicKey as string | undefined) ?? m.customProgramCacheKey();
import type { GameBakeHook } from './game-bark';

/** Bakes the bark tile of `detailed` (a detailed bark material from createBarkMaterial) with `renderer` (its state is
 * put back), for a plant whose trunk girth radius is `rg` and thickest girth `rb` (the bark attribute's w and y). */
export function bakeBarkTile(renderer: THREE.WebGLRenderer, detailed: THREE.Material, rg: number, rb: number, o: BarkTileOptions = {}): BarkTile {
  const job = tileJob(detailed, rg, rb, o), { S, scene, mesh, cam, g } = job;
  const float = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLRenderTarget(S, S, { type: float ? THREE.FloatType : THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
  // (no moss or snow in the tile: they lie by the side a pixel faces, which the strip does not have)
  const u = own(detailed), keep = { moss: u.uMoss?.value, snow: u.uSnow?.value };
  if (u.uMoss) u.uMoss.value = 0;
  if (u.uSnow) u.uSnow.value = 0;
  const out: (Float32Array | Uint8Array)[] = [], mats: THREE.Material[] = [];
  try {
    renderer.setClearColor(0x000000, 0); renderer.autoClear = true; renderer.shadowMap.enabled = false;
    for (const mode of ['colour', 'surface'] as const) {
      const m = tileMaterial(detailed, mode);
      mats.push(m); mesh.material = m;
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      const buf = float ? new Float32Array(S * S * 4) : new Uint8Array(S * S * 4);
      renderer.readRenderTargetPixels(target, 0, 0, S, S, buf);
      out.push(buf);
    }
  } finally {
    renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto; renderer.shadowMap.enabled = was.shadows;
    if (u.uMoss) u.uMoss.value = keep.moss; if (u.uSnow) u.uSnow.value = keep.snow;
    target.dispose(); g.dispose(); for (const m of mats) m.dispose();
  }
  const sc = float ? 1 : 1 / 255;
  return tileFinish(job, Float32Array.from(out[0], (x) => x * sc), Float32Array.from(out[1], (x) => x * sc));
}

/** bakeBarkTile's twin for three's WebGPURenderer (T-1117a), whose pixels come back asynchronously: the same strip,
 * drawn with the detailed node bark's bake copy (tsl/game-bark-tile.ts, hook `gameBarkTileBake`) into a float target
 * (hook `gameBake`), the same fold. The renderer's target, clear colour, the screen output and the moss and snow are
 * put back right after each draw, before the read-back is awaited, so the page's frames in between draw as they
 * should (a target left set across the wait takes the page's frames, ground-report T-1115). */
export async function bakeBarkTileAsync(renderer: THREE.WebGLRenderer, detailed: THREE.Material, rg: number, rb: number, o: BarkTileOptions = {}): Promise<BarkTile> {
  const api = gpuHooks.gameBake?.() as GameBakeHook | undefined, copy = gpuHooks.gameBarkTileBake;
  if (!api || !copy) return bakeBarkTile(renderer, detailed, rg, rb, o);
  const job = tileJob(detailed, rg, rb, o), { S, scene, mesh, cam, g } = job;
  const target = api.target(S, S, false);
  const u = own(detailed), out: Float32Array[] = [], mats: THREE.Material[] = [];
  try {
    for (const mode of ['colour', 'surface'] as const) {
      const m = copy(detailed, mode) as THREE.Material;
      mats.push(m); mesh.material = m;
      const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
      const keep = { moss: u.uMoss?.value, snow: u.uSnow?.value };
      try {
        if (u.uMoss) u.uMoss.value = 0;
        if (u.uSnow) u.uSnow.value = 0;
        renderer.setClearColor(0x000000, 0); renderer.autoClear = true;
        renderer.setRenderTarget(target as unknown as THREE.WebGLRenderTarget);
        api.output(false);
        renderer.render(scene, cam);
      } finally {
        api.output(true);
        renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto;
        if (u.uMoss) u.uMoss.value = keep.moss; if (u.uSnow) u.uSnow.value = keep.snow;
      }
      out.push(await api.read(renderer, target, S, S));
    }
  } finally {
    target.dispose(); g.dispose(); for (const m of mats) m.dispose();
  }
  return tileFinish(job, out[0], out[1]);
}

/** The strip, its scene and camera and the tile's figures (bakeBarkTile's first half; see the file's head). */
function tileJob(detailed: THREE.Material, rg: number, rb: number, o: BarkTileOptions) {
  const t0 = performance.now(), N = o.size ?? 512, key = keyOf(detailed);
  const type = BARK_TYPES.find((t) => key.startsWith(`foliage-bark-m4-${t}`)) ?? 'furrowed', scan = key.includes('-scan');
  const tan = num(detailed, 'uBarkTan'), seed = num(detailed, 'uBarkSeed');
  // (the vertex shader's figures (glsl/bark.ts barkVertex): the cell's shape under a steep grain, its size by the
  // plant's girth, and so the strip's girth radius for a whole number of cells round)
  const cg = type === 'furrowed' ? 1 + (1 / Math.sqrt(1 + tan * tan) - 1) * smooth(0.8, 1.1, Math.abs(tan)) : 1;
  const cs = num(detailed, 'uBarkScale') * Math.min(2.2, Math.max(1, 1 + num(detailed, 'uBarkGrow') * (Math.max(rb, rg) - 0.12) / 0.25));
  // (the strip a stem of K whole cells round; the tile Kq of them, `metres` round: a scan's cell can be metres wide, a
  // fraction of it is enough, the fold below makes any width repeat)
  // (a stem of K0 whole cells round; but a scan shrinks on a stem whose girth is under its tile's length (glsl/bark.ts
  // barkVertex), so for a trunk that thin the strip is the trunk's own girth, T-967: the scan baked at the size the
  // trunk wears it; its cells round as the vertex shader counts them)
  const K0 = Math.max(1, Math.round((o.metres ?? 1) / (cs / cg))), r0 = (K0 * cs) / (6.2832 * cg);
  const r = scan && 15.708 * rg < cs * cg ? Math.max(rg, 0.03) : r0, K = Math.min(255, Math.max(1, Math.round((6.2832 * r * cg) / cs))), Kq = (o.metres ?? 1) / (6.2832 * r / K), W = o.metres ?? 1;
  const my = scan ? Math.min(cs * cg, 15.708 * r) : cs * cg, M = W / my;
  const sy = ((seed * 7.13) % 1) * 53, sy0 = scan ? sy : 7 * sy, sx0 = scan ? seed : 7 * seed;
  // (the strip stands well above the foot, which the cheap shader lays on itself, and below the pine's papery top)
  const Y0 = 1.5 + 2.5 * rb, q0 = sy0 + Y0 / my;
  // (a side facing neither the sun-bleach's direction nor the light: that is laid on afresh per pixel)
  const n = new THREE.Vector3(0.776, 0, -0.63).normalize(), tx = new THREE.Vector3(0, 1, 0).cross(n).normalize();
  const g = new THREE.BufferGeometry(), E = 1 + OV, P: number[] = [], U: number[] = [], T: number[] = [];
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const qx = a * Kq * E, qy = q0 + b * M * E, v = (qy - sy0) * my, ym = Y0 + b * M * E * my, xm = a * W * E;
    P.push(tx.x * xm, ym, tx.z * xm);
    U.push(qx / K - (tan * v) / (6.2832 * Math.max(r, 0.03)) - sx0, v);
    T.push(a, b);
  }
  const vert = (a: number[], d: number) => new THREE.Float32BufferAttribute(a, d);
  g.setAttribute('position', vert(P, 3)); g.setAttribute('uv', vert(U, 2)); g.setAttribute('barkTileUv', vert(T, 2));
  g.setAttribute('normal', vert([0, 1, 2, 3].flatMap(() => n.toArray()), 3));
  g.setAttribute('bark', vert([0, 1, 2, 3].flatMap(() => [r, rb, 0, r]), 4));
  g.setAttribute('barkJoint', vert(new Array(16).fill(0), 4));
  g.setAttribute('wind', vert(new Array(16).fill(0), 4));
  g.setAttribute('occlusion', vert([1, 1, 1, 1], 1));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const S = Math.round(N * E), scene = new THREE.Scene(), mesh = new THREE.Mesh(g);
  mesh.frustumCulled = false; scene.add(mesh);
  const cam = new THREE.PerspectiveCamera(2, 1, 1, 1000), mid = new THREE.Vector3().addScaledVector(tx, W / 2).setY(Y0 + (M * my) / 2);
  cam.position.copy(mid).addScaledVector(n, 200); cam.lookAt(mid); cam.updateMatrixWorld(true);
  return { t0, N, S, type, W, M, Kq, g, scene, mesh, cam };
}

/** The tile from the strip's two pictures, linear floats, rows from the bottom (bakeBarkTile's second half). */
function tileFinish(job: ReturnType<typeof tileJob>, A: Float32Array, B: Float32Array): BarkTile {
  const { t0, N, S, type, W, M, Kq } = job;
  // (the overhang folded back: texel x < oN wears the overhang at x + N, weighted from all of it at the edge to none at
  // oN, leaning toward whichever stands higher; rows first across, then the rows themselves)
  // (papery bark leans toward the darker instead, T-969: its black marks are sunk in the raised skin, and leaning
  // toward the higher dropped them, leaving pale scars in the fold)
  const pri = type === 'papery' ? (i: number) => -(0.3 * A[i] + 0.55 * A[i + 1] + 0.15 * A[i + 2]) : (i: number) => B[i + 2];
  const oN = S - N, blend = (i: number, j: number, w: number) => {
    const t = Math.min(1, Math.max(0, w + 4 * w * (1 - w) * 1.5 * (pri(i) - pri(j))));
    for (let k = 0; k < 4; k++) { A[i + k] = A[j + k] + (A[i + k] - A[j + k]) * t; B[i + k] = B[j + k] + (B[i + k] - B[j + k]) * t; }
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < oN; x++) blend((y * S + x) * 4, (y * S + x + N) * 4, x / oN);
  for (let y = 0; y < oN; y++) for (let x = 0; x < N; x++) blend((y * S + x) * 4, ((y + N) * S + x) * 4, y / oN);
  const cd = new Uint8Array(N * N * 4), sd = new Uint8Array(N * N * 4);
  const srgb = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
  const b8 = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c)));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * S + x) * 4, o2 = (y * N + x) * 4;
    cd[o2] = srgb(A[i]); cd[o2 + 1] = srgb(A[i + 1]); cd[o2 + 2] = srgb(A[i + 2]); cd[o2 + 3] = b8(A[i + 3]);
    sd[o2] = b8(B[i]); sd[o2 + 1] = b8(B[i + 1]); sd[o2 + 2] = b8(B[i + 2]); sd[o2 + 3] = b8(B[i + 3]);
  }
  const tex = (d: Uint8Array, srgbSpace: boolean) => {
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    if (srgbSpace) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { size: N, colour: tex(cd, true), surface: tex(sd, false), cells: Kq, along: M, density: N / W, metres: W, bytes: Math.round((2 * N * N * 4 * 4) / 3), ms: performance.now() - t0 };
}

function smooth(a: number, b: number, x: number) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/** A copy of the detailed bark material that draws the strip into the tile (see the file's head): 'colour' writes the
 * shader's linear base colour and cavity, 'surface' its normal in the strip's frame (x round, y along), coarse height
 * and roughness. */
function tileMaterial(m: THREE.Material, mode: 'colour' | 'surface') {
  const c = m.clone(), before = m.onBeforeCompile, key = m.customProgramCacheKey();
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    s.vertexShader = 'attribute vec2 barkTileUv;\n' + s.vertexShader.replace(/\}\s*$/, '  gl_Position = vec4(barkTileUv * 2.0 - 1.0, 0.0, 1.0);\n}');
    let f = s.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;').replace('(gl_FrontFacing ? 1.0 : -1.0)', '1.0');
    for (const [a, b] of BAKE_NEUTRAL) f = f.replace(a, b);
    f = f.replace('#include <opaque_fragment>', mode === 'colour' ? 'gl_FragColor = vec4(material.diffuseColor, gBarkCav);'
      : `{ vec3 gN = normalize(vNormal), gT = dFdx(-vViewPosition), gB = dFdy(-vViewPosition);
  gT = normalize(gT - gN * dot(gN, gT)); gB = normalize(gB - gN * dot(gN, gB) - gT * dot(gT, gB));
  vec3 nn = normalize(normal);
  gl_FragColor = vec4(vec2(dot(nn, gT), dot(nn, gB)) * 0.5 + 0.5, clamp(gBarkH, 0.0, 1.0), gBarkRgh); }`);
    s.fragmentShader = f;
  };
  c.customProgramCacheKey = () => `${key}-barktile2${mode}`;
  c.side = THREE.DoubleSide;
  return c;
}

// The tiles made, by renderer and by what they were drawn from; each freed when the last material wearing it is.
const tiles = new WeakMap<THREE.WebGLRenderer, Map<string, { tile: BarkTile; users: Set<THREE.Material> }>>();
/** How many tiles have been baked (tests). */
export const barkTileStats = { baked: 0, live: 0 };

// The detailed shader's value noise and Worley cells (glsl/bark.ts), taken from its text so the layers laid on here
// read the very same noise: from its hash to the line after the Worley cells.
const NOISE = (() => {
  const a = barkFragmentPars.indexOf('uint fwU('), b = barkFragmentPars.indexOf('float gK, gFp', a);
  return a >= 0 && b > a ? barkFragmentPars.slice(a, b) : '';
})();
/** True when the detailed shader's noise was found (test t967). */
export const gameBarkNoise = NOISE.length > 0;

const FRAG_PARS = /* glsl */ `
varying float vOcc;
varying vec2 vBarkQ;
varying vec4 vBarkJ;
varying vec4 vBarkStem;
varying vec4 vBarkRest;
varying vec3 vBarkObjN;
varying float vBarkUnit;
varying float vBarkCell;
varying vec3 vGameWt;
uniform sampler2D uTileC, uTileS;
uniform vec2 uTile; // the tile's metres round, and its length along in trunk-space units
uniform float uBarkScale, uBarkDepth, uBarkTan, uTwigDk, uLichen, uBarkFoot, uBarkCap;
uniform vec3 uBarkDeep, uBarkTop, uBarkAccent, uLichenA, uLichenB;
${NOISE}
${mossPars}
vec2 gTc, gTx, gTy, gTo;
vec3 gGx, gGy, gBN;
float gH, gSD, gCav, gK, gFp;
float fwF(float f) { return 1.0 - smoothstep(0.3, 0.6, gFp * f); }
// (a stem's tile coordinate: the tile a whole number of times round, at least once, so u = 0/1 meets itself; by
// metres round, not cells, as a scan's tiles are laid round by metres, glsl/bark.ts scanTiles)
float gameRound(float rg) { return max(1.0, floor(6.2832 * max(rg, 0.002) / uTile.x + 0.5)); }
vec2 gameTile(vec2 q, float rg, float cs, float cg) {
  float K = clamp(floor(6.2832 * max(rg, 0.002) * cg / cs + 0.5), 1.0, 255.0), R = gameRound(rg);
  return vec2(q.x * R / K, q.y / uTile.y);
}
// The tile read by hex-tiling (see the file's head): t in tiles, per the grid's vertices round (two a tile, a whole
// number round; one a tile along, so a furrow running up the stem is cut half as often as one across); returns the surface, the colour in col, the winning reading's offset in o.
vec4 gameRead(vec2 t, vec2 dx, vec2 dy, float per, out vec4 col, out vec2 o) {
#ifdef FW_HEX
  // (furrowed and stringy bark, T-969: a grid vertex every two tiles along, not one, as their furrows and fibres run
  // up the stem a metre and more and were cut short, and the triangles' slanted edges leaned them; 0.34 leaned them
  // least but showed the tile's repeat above itself)
#if FW_BARK == 0 || FW_BARK == 4
  vec2 p = t * vec2(2.0, 0.5);
#else
  vec2 p = t * vec2(2.0, 1.0);
#endif
  vec2 s = vec2(p.x - 0.57735027 * p.y, 1.15470054 * p.y), b = floor(s), f = s - b, v1, v2, v3;
  float z = 1.0 - f.x - f.y;
  vec3 B;
  if (z > 0.0) { B = vec3(z, f.y, f.x); v1 = b; v2 = b + vec2(0.0, 1.0); v3 = b + vec2(1.0, 0.0); }
  else { B = vec3(-z, 1.0 - f.y, 1.0 - f.x); v1 = b + 1.0; v2 = b + vec2(1.0, 0.0); v3 = b + vec2(0.0, 1.0); }
  B *= B * B;
  vec2 o0 = fwH2(v1, per), o1 = fwH2(v2, per), o2 = fwH2(v3, per);
  vec4 s0 = textureGrad(uTileS, t + o0, dx, dy), s1 = textureGrad(uTileS, t + o1, dx, dy), s2 = textureGrad(uTileS, t + o2, dx, dy);
  vec4 c0 = textureGrad(uTileC, t + o0, dx, dy), c1 = textureGrad(uTileC, t + o1, dx, dy), c2 = textureGrad(uTileC, t + o2, dx, dy);
#if FW_BARK == 2
  // (papery bark, T-969: its marks are black and sunk in a raised white skin, so the blend toward the higher reading
  // kept the skin and dropped the marks: pale scars with only their cracks left, thin grey dashes. Led by the darker
  // reading instead, every reading's marks showed at once, too many and 4 to 7 steps too dark (measured at 1.2 and
  // 3 m). So by place in the triangle alone, sharper, the nearest vertex's reading nearly whole)
  B *= B;
  vec3 w = B;
#else
  vec3 h = vec3(s0.b, s1.b, s2.b), w = B * exp2(8.0 * (h - max(max(h.x, h.y), h.z)));
#endif
  w /= w.x + w.y + w.z;
  // (the blend keeps the tile's contrast: each reading's difference from the tile's mean, summed by weight and divided
  // by the weights' root sum of squares, the variance-preserving blend of Heitz and Neyret 2018 without their
  // histogram transform (as Mikkelsen 2022 offers it); the mean the tile's last mip level. Colour, cavity and the
  // normal's slopes; the height plain, for the shadow's taps)
  float k = inversesqrt(dot(w, w));
  vec4 cm = textureLod(uTileC, t, 12.0), sm = textureLod(uTileS, t, 12.0);
  col = cm + k * (w.x * c0 + w.y * c1 + w.z * c2 - cm);
  col = clamp(col, 0.0, 1.0);
  o = w.x > w.y ? (w.x > w.z ? o0 : o2) : (w.y > w.z ? o1 : o2);
  vec4 sv = w.x * s0 + w.y * s1 + w.z * s2;
  sv.rg = clamp(sm.rg + k * (sv.rg - sm.rg), 0.0, 1.0);
  return sv;
#else
  o = vec2(0.0);
  col = textureGrad(uTileC, t, dx, dy);
  return textureGrad(uTileS, t, dx, dy);
#endif
}
// (the furrows' shadow toward L: three taps of the baked height along the light's slant across the surface, in the
// winning reading)
float gameShadow(vec3 L) {
  float lz = dot(L, gBN);
  if (lz <= 0.02 || gSD <= 0.0) return 1.0;
  vec3 lp = (L - gBN * lz) / max(lz, 0.15) * gSD;
  vec2 dl = vec2(dot(lp, gGx), dot(lp, gGy));
  float sh = 0.0;
  for (int i = 1; i <= 3; i++) {
    float f = float(i) / 3.0 * (1.0 - gH);
    sh = max(sh, smoothstep(0.0, 0.12, textureGrad(uTileS, gTc + gTo + dl * f, gTx, gTy).b - gH - f));
  }
  return 1.0 - 0.8 * sh;
}
// (lichen crusts on the ridge tops, as the detailed bark's lichenAt: patches by value noise, on the shaded side first)
float gameLichen(vec2 q, float h) {
  float n = 0.6 * fwN(q * vec2(7.0, 2.6) + 3.0, 7.0 * gK) + 0.4 * fwN(q * vec2(16.0, 6.0) + 11.0, 16.0 * gK);
  // (the scallops' Worley cells (nine hashes) replaced by value noise at their size: a fifth of a millisecond on a
  // screen-filling trunk, for an edge term of weight 0.06)
  float sx = fwN(q * vec2(50.0, 36.0) + 5.0, 50.0 * gK);
  float side = dot(normalize(vBarkObjN), vec3(-0.55, 0.3, -0.78));
  return smoothstep(0.6, 0.625, n + 0.25 * uLichen + 0.1 * side + 0.06 * sx - 0.12) * smoothstep(0.5, 0.72, h) * min(1.0, uLichen * 4.0) * mix(1.0, smoothstep(0.3, 0.45, fwN(q * vec2(70.0, 50.0) + 2.0, 70.0 * gK)), fwF(70.0));
}
`;

// The weathering's three slow noises (a third to a sixth of a turn round, metres along) per vertex, T-969: per
// pixel they were a sixth of the baked bark's time (0.25 ms of 1.5 on a screen-filling trunk), and a stem's ring has
// several vertices to each of their cells. As the fragment's: turns round from the bark coordinate, metres along.
const VERT_WT = /* glsl */ `
  {
    float cgw = 1.0;
#if FW_BARK == 0
    cgw = mix(1.0, inversesqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
    float Kw = clamp(floor(6.2832 * max(bark.w, 0.002) * cgw / vBarkCell + 0.5), 1.0, 255.0), aw = vBarkQ.x / Kw, mww = vBarkRest.w;
    vGameWt = vec3(fwN(vec2(aw * 3.0, mww * 0.7), 3.0), smoothstep(0.32, 0.68, fwN(vec2(aw * 6.0, mww * 0.3), 6.0)), fwN(vec2(aw * 3.0, mww * 1.1 + 5.0), 3.0));
  }
`;

/** What the cheap bark adds to the detailed vertex shader (test t962): its declarations after `#include <common>`, and
 * the weathering at the end of main. */
export const GAME_VERTEX = { pars: `\nvarying vec3 vGameWt;\n${NOISE}`, main: VERT_WT };

const FRAG_MAIN = /* glsl */ `
{
  if (vBarkRest.y < 0.0) discard;
  float cs = vBarkCell, cg = 1.0;
#if FW_BARK == 0
  cg = mix(1.0, inversesqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
  vec3 pos = -vViewPosition;
  gBN = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 gN0 = gBN, p1 = dFdx(pos), p2 = dFdy(pos), r1 = cross(p2, gBN), r2 = cross(gBN, p1);
  float det = dot(p1, r1);
  det = abs(det) < 1e-14 ? 1e-14 : det;
  // (on a collar the parent's bark past the skirt's middle, the two cross-faded over a band either side)
  float tw = vBarkJ.w > 0.0 ? smoothstep(0.38, 0.62, vBarkJ.w) : 0.0;
  bool par = tw > 0.5;
  float rgS = par ? vBarkJ.z : vBarkStem.w;
  gTc = gameTile(par ? vBarkJ.xy : vBarkQ, rgS, cs, cg);
  float Rr = gameRound(rgS);
  gTx = dFdx(gTc); gTy = dFdy(gTc);
  gTx.x -= Rr * floor(gTx.x / Rr + 0.5); gTy.x -= Rr * floor(gTy.x / Rr + 0.5);
  gGx = (r1 * gTx.x + r2 * gTy.x) / det; gGy = (r1 * gTx.y + r2 * gTy.y) / det;
  vec3 V = normalize(vViewPosition);
  float vz = dot(V, gBN), R = par ? vBarkJ.z : vBarkStem.x;
  vec4 c;
  vec4 s = gameRead(gTc, gTx, gTy, 2.0 * Rr, c, gTo);
  // (the relief's depth, view units, as the detailed bark's)
  float D = uBarkDepth * cs / uBarkScale * vBarkUnit * smoothstep(0.0, 0.1, R);
  gSD = D * smoothstep(0.04, 0.2, vz) FW_FADE_AT;
  if (tw > 0.05 && tw < 0.95) {
    float ro = par ? vBarkStem.w : vBarkJ.z;
    vec2 to = gameTile(par ? vBarkQ : vBarkJ.xy, ro, cs, cg), ox = dFdx(to), oy = dFdy(to), oo;
    vec4 c2, s2 = gameRead(to, ox, oy, 2.0 * gameRound(ro), c2, oo);
    float wo = par ? 1.0 - tw : tw;
    c = mix(c, c2, wo); s = mix(s, s2, wo);
  }
  gH = s.b; gCav = c.a;
  // (the slopes raised as one pixel covers more texels, so far off the ridges still catch the light)
  float tex = max(length(gTx), length(gTy)) * float(textureSize(uTileS, 0).x);
  vec2 sl = (s.rg * 2.0 - 1.0) * (1.0 + 1.5 * smoothstep(1.0, 8.0, tex));
  float lg = length(gGx), lb = length(gGy);
  if (lg > 0.0 && lb > 0.0) gBN = normalize(gGx / lg * sl.x + gGy / lb * sl.y + gBN * sqrt(max(0.05, 1.0 - dot(s.rg * 2.0 - 1.0, s.rg * 2.0 - 1.0))));
  vec3 col = c.rgb, on = normalize(vBarkObjN);
  // The layers by place on the tree, as the detailed bark lays them (glsl/bark.ts barkMain), never baked.
  // (where round and along: turns round the stem and metres along it; the pattern's cells round and its footprint)
  vec2 q = vBarkQ, d1 = dFdx(q), d2 = dFdy(q);
  gK = clamp(floor(6.2832 * max(vBarkStem.w, 0.002) * cg / cs + 0.5), 1.0, 255.0);
  d1.x -= gK * floor(d1.x / gK + 0.5); d2.x -= gK * floor(d2.x / gK + 0.5);
  gFp = max(length(d1), length(d2)) * (1.0 + 4.0 * (1.0 - smoothstep(0.012, 0.07, R)));
  float ang = q.x / gK, mw = vBarkRest.w, mpp = sqrt(length(p1) * length(p2)) / vBarkUnit;
#if FW_BARK != 2
  // (the sun-bleached side)
  float sun = smoothstep(0.1, 0.9, dot(on, vec3(0.6, 0.3, 0.74))) * smoothstep(0.5, 0.95, gH);
  col = mix(col, vec3(dot(col, vec3(0.45, 0.4, 0.15))) * 1.08, 0.25 * sun);
#endif
  // (the weathering: a slow drift of tone, long rain tracks, paler bosses and darker hollows, stronger far off)
  vec3 wt = vGameWt;
  float far = 1.0 + 0.7 * smoothstep(0.004, 0.025, mpp);
  col *= 0.86 + 0.28 * wt.x;
  float lf = (1.0 - far * (FW_BARK == 5 || FW_BARK == 2 || FW_BARK == 3 ? 0.3 : 0.2) * (1.0 - wt.y)) * (1.0 - far * 0.18 * wt.z);
  float gy = vBarkRest.y / max(vBarkStem.y, 0.004), soil = 1.0 - smoothstep(0.0, 0.5, gy);
#ifdef FW_SKIN
  // (beech's crustose lichen blots and the pale spots beside them, as the detailed skin's)
  float lq = 6.2832 * vBarkStem.w, ws = dot(on.xz, vec2(-0.5, -0.85)), nl = max(16.0, floor(lq / 0.02 + 0.5)), ng = max(64.0, floor(lq / 0.003 + 0.5));
  float fk = 1.0 - smoothstep(0.002, 0.006, mpp);
  float ln = 0.45 * fwN(vec2(ang * 5.0, mw * 1.2) + 13.0, 5.0) + 0.3 * fwN(vec2(ang * 16.0, mw * 4.0) + 5.0, 16.0) + 0.25 * fwN(vec2(ang * nl, mw * 50.0) + 2.0, nl) + 0.2 * ws;
  float gr = fwN(vec2(ang * ng, mw * 330.0) + 8.0, ng);
  float le = 3.0 * (ln - 0.56 + 0.15 * uLichen) + 0.2 * (gr - 0.5) * fk, la = fwidth(le) + 1e-4, blot = smoothstep(-la, la, le) * step(0.001, uLichen);
  col = mix(col, col * vec3(1.08, 1.11, 1.04) * (1.1 + 0.16 * (gr - 0.5) * fk), blot);
  float sn = fwN(vec2(ang * nl * 2.0, mw * 100.0) + 3.0, nl * 2.0) - 0.9, sa = fwidth(sn) + 1e-4, spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * step(0.001, uLichen);
  col = mix(col, min(col * 1.45, vec3(0.5)), spot * 0.8);
#endif
#if FW_BARK == 2
  // (papery bark's broad patches, as the detailed barkTone lays them in the pattern's space (T-969, not baked): tan,
  // grey, a faint tint and mottling, here on the tile's colour by ratio, so its black marks stay black)
  col = mix(col, col * uBarkAccent / max(uBarkTop, vec3(0.01)), smoothstep(0.35, 0.7, fwN(q * vec2(2.0, 0.7) + 5.0, 2.0 * gK)));
  col = mix(col, vec3(dot(col, vec3(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(q * vec2(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);
  col *= vec3(1.0, 0.98, 0.93) + vec3(0.0, 0.02, 0.07) * fwN(q * vec2(3.0, 1.0) + 9.0, 3.0 * gK);
  col *= 0.88 + 0.12 * fwN(q * vec2(10.0, 3.0), 10.0 * gK);
  // (birch: greyer bands round the stem; the black, cracked foot climbing the flare in tongues and breaking upward
  // into dark cracks, as the detailed bark's (T-873), its colour only)
  col *= 1.0 - 0.28 * smoothstep(0.6, 0.85, fwN(vec2(ang * 2.0, mw * 2.5), 2.0));
  vec3 rp = vBarkRest.xyz;
  float rk = 1.0 - abs(2.0 * fwMn(rp * vec3(28.0, 7.0, 28.0)) - 1.0), rk2 = 1.0 - abs(2.0 * fwMn(rp * vec3(70.0, 20.0, 70.0) + 3.0) - 1.0);
  float crust = smoothstep(0.15, 0.85, mix(rk, 0.6 * rk + 0.4 * rk2, 1.0 - smoothstep(0.004, 0.01, mpp)));
  // (the black chevrons hanging either side of old branch stubs, by place on the stem as the detailed bark's barkH
  // (T-881): their mask, their crust's colour, sunk by their rim's screen gradient)
  {
    float cl = cs * cg, rgc = vBarkStem.w;
    vec4 bv = fwV(vec2(ang * 3.0, q.y * cl * 1.2 + 9.0), 3.0, 0.7);
    vec2 bm = -gVn * vec2(2.1 * rgc, 0.83);
    float ax = abs(bm.x), br = abs(bm.y + 0.55 * ax + 0.03) / (0.045 * (1.0 - ax / 0.2) + 1e-4);
    float chev = (1.0 - smoothstep(0.75, 1.0, br)) * smoothstep(0.025, 0.07, rgc) * step(bv.z, 0.3) * step(ax, 0.19) * (1.0 - tw);
    col = mix(col, uBarkDeep * (0.55 + 0.9 * crust), chev * 0.9);
    gH = mix(gH, 0.2 + 0.5 * crust, chev); gCav = mix(gCav, 0.25 + 0.35 * crust, chev);
    float ch = -chev * 0.003 * vBarkUnit;
    gBN = normalize(mix(gBN, gN0, 0.6 * chev) - (r1 * dFdx(ch) + r2 * dFdy(ch)) / det);
  }
  float fH = min(1.1, 4.5 * max(vBarkStem.y, 0.05)), ty = vBarkRest.y / fH;
  if (ty < 1.3 && uBarkFoot > 0.0) {
    float fz = 0.5 * fwMn(rp * vec3(4.0, 2.0, 4.0)) + 0.3 * fwMn(rp * vec3(14.0, 6.0, 14.0) + 3.0) + 0.2 * fwMn(rp * vec3(45.0, 15.0, 45.0) + 7.0);
    float fN = max(4.0, floor(6.2832 * vBarkStem.w / 0.1 + 0.5));
    vec2 fp = vec2(ang * fN, vBarkRest.y / 0.35);
    fp.x += 0.5 * (fwN(vec2(ang * fN, vBarkRest.y / 0.12), fN) - 0.5);
    vec4 fv = fwV(fp, fN, 1.0);
    float fl = mix(0.045, 0.36, fract(fv.z * 7.13)) * (1.0 + 0.6 * (1.0 - ty)), fw = mix(0.08, 0.3, fract(fv.z * 3.71)) * (1.0 - 0.4 * ty);
    float dy = -gVn.y, tp = max(0.0, 1.0 - dy * dy / (fl * fl));
    float dxx = min(abs(gVn.x), abs(gVn.x + 0.7 * step(fract(fv.z * 11.3), 0.33) * max(dy, 0.0)));
    float fd = dxx / (fw * sqrt(tp) + 1e-3) + 0.7 * (fwMn(rp * vec3(90.0, 30.0, 90.0)) - 0.5) + 0.3 * (fz - 0.5);
    float fm = uBarkFoot * max(smoothstep(-0.05, 0.05, 0.27 - ty + 0.3 * (fz - 0.5) + 0.35 * (fwMn(rp * vec3(7.0, 1.2, 7.0) + 2.0) - 0.5)), (1.0 - smoothstep(0.75, 1.0, fd)) * step(0.001, tp) * step(fv.z, 1.0 - 1.15 * ty));
    col = mix(col, mix(uBarkDeep * 0.3, vec3(dot(uBarkTop, vec3(0.3, 0.4, 0.3))) * vec3(0.06, 0.053, 0.045), crust) * (0.8 + 0.4 * fwMn(rp * 9.0)), fm);
    gH = mix(gH, 0.25 + 0.7 * crust, fm);
    // (the white bark's baked relief gone under the rough crust, the crust's own by its screen gradient)
    float wh = fm * (0.2 + crust) * 0.007 * vBarkUnit;
    gBN = normalize(mix(gBN, gN0, 0.85 * fm) - (r1 * dFdx(wh) + r2 * dFdy(wh)) / det);
    gCav = mix(gCav, mix(0.35, 1.0, crust), fm);
  }
#endif
  // (the foot: damp, soil and the floor's occlusion by height in trunk radii, without the detailed bark's noise)
  float grey = dot(col, vec3(0.3, 0.55, 0.15));
  col *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 1.8, gy));
  vec3 earth = mix(mix(col, vec3(grey), 0.45) * vec3(0.6, 0.52, 0.42), vec3(0.05, 0.036, 0.024), 0.65);
  col = mix(col, earth, soil * soil * 0.92 * (1.0 - 0.15 * gH));
  float fo = (1.0 - smoothstep(0.0, 0.4, gy)) * (0.5 - 0.5 * on.y);
  col *= 1.0 - 0.3 * fo; gCav *= 1.0 - 0.55 * fo;
  // (the crown's shade and the limbs' collars, by the mesh's occlusion, as the detailed bark's joint band darkens them)
  col *= 1.0 - 0.12 * (1.0 - smoothstep(0.6, 0.98, vOcc)) * smoothstep(0.1, 0.6, vBarkRest.y);
  // (moss where it lies on top, as the detailed bark's: its mask from the rest position and normal, filling the
  // baked relief from the furrows up; its fuzz by the moss's own noise)
  float mt = 0.0;
  float mM = mossMask(vBarkRest.xyz, on, 0.0);
  if (mM > 0.0) {
    float l = mix(-0.3, 1.0, mM) + (fwMn(vBarkRest.xyz * 90.0) - 0.5) * 0.2;
    mt = smoothstep(-0.02, 0.05, l - gH * (1.0 - 0.2 * smoothstep(0.0, 0.3, mM)));
    col = mix(col, mossColour(vBarkRest.xyz, mM, vz), mt);
    gBN = normalize(mix(gBN, gN0, 0.7 * mt)); gH = max(gH, l); gCav = mix(gCav, 1.0, 0.5 * mt);
  }
#ifndef FW_SKIN
  // (lichen crusts: on a scan at twice the tile's frequency on its own ridge tops, as the detailed bark's)
  if (uLichen > 0.0) {
#ifdef FW_SCAN
    gK *= 2.0; gFp *= 2.0;
    float lich = gameLichen(q * 2.0, smoothstep(0.25, 0.85, gH));
    gK *= 0.5; gFp *= 0.5;
#else
    float lich = gameLichen(q, gH);
#endif
    lich *= (1.0 - soil) * (1.0 - mt);
    vec3 lc = mix(uLichenA, uLichenB, step(0.45, fwN(q * vec2(5.0, 1.6) + 7.7, 5.0 * gK)));
    lc = mix(vec3(dot(lc, vec3(0.3, 0.55, 0.15))), lc, 0.6);
    col = mix(col, lc * (0.5 + 0.7 * fwN(q * vec2(110.0, 80.0), 110.0 * gK)), lich * 0.85);
  }
#endif
  col = mix(col, uBarkDeep, uTwigDk * (1.0 - smoothstep(0.005, 0.02, vBarkStem.w)));
  diffuseColor.rgb *= min(col, vec3(uBarkCap)) * lf;
  gS = vec4(s.rgb, mix(s.a, 1.0, mt));
}
`;

/** The tile options createPlant's and createScene's `barkQuality: 'baked'` bake with (size 512, 1 m, hex-tiled); set
 * before the plants are made to change them for all. */
export const gameBarkTile: BarkTileOptions = {};

/** The cheap bark material (see the file's head), its tile baked the first time it is drawn. `relief` as createPlant's
 * barkRelief: 'none' no furrow shadow; absent or 'full' the furrow shadow; `{ near, far }` the shadow faded out from
 * near to far metres. */
export function createGameBarkMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings, scan?: BarkTextures<THREE.Texture> | null, relief?: BarkRelief | null, tile: BarkTileOptions = gameBarkTile): THREE.MeshStandardMaterial {
  // (moss keeps the detailed bark, T-967: laid on the baked relief it came out far lighter than the detailed moss,
  // which fills the marched furrows and is shaded in them; as snow does, materials.ts)
  if (mossAmount(recipe) > 0) return createBarkMaterial(recipe, shared, settings, true, scan, relief);
  // (under WebGPU the detailed bark is the node bark, asked for by its own hook: this factory is reached from inside
  // tsl/bark.ts's classic look-up, where the `bark` hook is set aside)
  const gpu = !!gpuHooks.gameBarkTiled && !!gpuHooks.gameBarkDetailed;
  const detailed = (gpu ? gpuHooks.gameBarkDetailed!(recipe, shared, settings, true, scan, 'none') : createBarkMaterial(recipe, shared, settings, true, scan, 'none')) as THREE.Material, dk = keyOf(detailed);
  const none = relief === 'none', hex = tile.hex !== false, fade = relief && typeof relief === 'object' ? [relief.near ?? 3, relief.far ?? 8] : null;
  const u = { uTileC: { value: null as THREE.Texture | null }, uTileS: { value: null as THREE.Texture | null }, uTile: { value: new THREE.Vector2(1, 1) }, uBarkFade: { value: new THREE.Vector2(fade?.[0] ?? 3, Math.max(fade?.[1] ?? 8, (fade?.[0] ?? 3) + 0.01)) } };
  // (WebGPU, T-1117a: the same bark as a node material, tsl/game-bark-tile.ts, its tile baked asynchronously)
  if (gpu) return gpuGameBark(recipe, detailed, dk, u, shared, settings, tile, { hex, none, fade: !!fade });
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const fadeAt = fade ? ' * (1.0 - smoothstep(uBarkFade.x, uBarkFade.y, length(vViewPosition)))' : '';
  m.onBeforeCompile = (s, r) => {
    const f0 = s.fragmentShader;
    detailed.onBeforeCompile.call(m, s, r);
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>${GAME_VERTEX.pars}`).replace(/\}(\s*)$/, `${VERT_WT}}$1`);
    const defs = (s.vertexShader.match(/#define FW_\w+( \d+)?\n/g) ?? []).join('');
    let f = f0.replace('#include <common>', `#include <common>\n${defs}${hex ? '#define FW_HEX\n' : ''}uniform vec2 uBarkFade;\nvec4 gS;\n${FRAG_PARS}`);
    f = f.replace('#include <map_fragment>', FRAG_MAIN.replace(/FW_FADE_AT/g, fadeAt));
    f = f.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gS.a;');
    f = f.replace('#include <normal_fragment_maps>', 'normal = gBN;');
    f = f.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularF90 = 0.5;');
    // (each direct light through the furrows' shadow; without relief, as it comes)
    if (!none) f = f.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
void RE_Direct_GameBark(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  IncidentLight l = directLight; l.color *= gameShadow(l.direction);
  RE_Direct_Physical(l, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
#undef RE_Direct
#define RE_Direct RE_Direct_GameBark`);
    f = f.replace('#include <aomap_fragment>', `${occlusionFragment}reflectedLight.indirectDiffuse *= gCav;\nreflectedLight.indirectSpecular *= gCav;\nreflectedLight.directDiffuse *= mix(0.85, 1.0, gCav);\n#include <aomap_fragment>`);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `${dk}-game2${hex ? '' : '-plain'}${none ? '-none' : fade ? '-fade' : ''}`;
  m.userData.wind = own(detailed);
  m.userData.barkGame = u;
  // (the tile: baked from the first mesh drawn, once per renderer and bark recipe, its trunk's girth from that mesh)
  const wind = new Set(Object.keys(windUniforms(shared, settings)));
  let held: { tile: BarkTile; users: Set<THREE.Material> } | null = null;
  let force = false;
  const flat = () => { u.uTileC.value = flatTile(recipe.surface.bark).colour; u.uTileS.value = flatTile('').surface; u.uTile.value.set(1, 1); };
  m.onBeforeRender = (renderer, _scene, _camera, geometry) => {
    if (held) return;
    const b = geometry.getAttribute('bark') as THREE.BufferAttribute | undefined;
    let rg = 0.1, rb = 0.1;
    if (b) for (let i = 0; i < b.count; i++) { rg = Math.max(rg, b.getW(i)); rb = Math.max(rb, b.getY(i)); }
    const vals = Object.entries(own(detailed)).filter(([k]) => !wind.has(k)).map(([k, v]) => [k, v.value instanceof THREE.Texture ? v.value.uuid : (v.value as { toArray?: () => number[] })?.toArray?.() ?? v.value]);
    const key = JSON.stringify([dk, rg.toFixed(3), rb.toFixed(3), tile, vals]);
    let byKey = tiles.get(renderer);
    if (!byKey) tiles.set(renderer, (byKey = new Map()));
    held = byKey.get(key) ?? null;
    if (!held) {
      // (one bake a frame at most, T-967: a scene of many bark recipes would otherwise stall its first frame for
      // all of them; until its turn the bark wears a flat tile of its own colour)
      const frame = renderer.info.render.frame;
      if (!force && baking.get(renderer) === frame) { flat(); return; }
      baking.set(renderer, frame);
      held = { tile: bakeBarkTile(renderer, detailed, rg, rb, tile), users: new Set() };
      // (the bake's own draws count as frames: the frame is the one after them, T-969, or every bark in the scene was
      // baked in the first frame, 10.5 s for twelve)
      baking.set(renderer, renderer.info.render.frame);
      byKey.set(key, held); barkTileStats.baked++; barkTileStats.live++;
      const h = held;
      h.tile.colour.userData.release = () => { byKey!.delete(key); h.tile.colour.dispose(); h.tile.surface.dispose(); barkTileStats.live--; };
    }
    held.users.add(m);
    u.uTileC.value = held.tile.colour; u.uTileS.value = held.tile.surface; u.uTile.value.set(held.tile.metres, held.tile.along);
    m.userData.barkTile = held.tile;
  };
  // (prepareGameBark's way in: the bake now, whatever else this frame has baked)
  m.userData.barkBake = (renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry) => { force = true; try { m.onBeforeRender(renderer, null as never, null as never, geometry, null as never, null as never); } finally { force = false; } };
  m.addEventListener('dispose', () => {
    detailed.dispose();
    if (!held) return;
    held.users.delete(m);
    if (!held.users.size) (held.tile.colour.userData.release as () => void)();
    held = null;
  });
  return m;
}

/** The tile's key for one mesh: the detailed program, the trunk's girth, the tile options and every bark value (not
 * the wind's), as the classic onBeforeRender keys it. */
function tileKey(detailed: THREE.Material, dk: string, wind: Set<string>, geometry: THREE.BufferGeometry, tile: BarkTileOptions) {
  const b = geometry.getAttribute('bark') as THREE.BufferAttribute | undefined;
  let rg = 0.1, rb = 0.1;
  if (b) for (let i = 0; i < b.count; i++) { rg = Math.max(rg, b.getW(i)); rb = Math.max(rb, b.getY(i)); }
  const vals = Object.entries(own(detailed)).filter(([k]) => !wind.has(k)).map(([k, v]) => [k, v.value instanceof THREE.Texture ? v.value.uuid : (v.value as { toArray?: () => number[] })?.toArray?.() ?? v.value]);
  return { rg, rb, key: JSON.stringify([dk, rg.toFixed(3), rb.toFixed(3), tile, vals]) };
}

// (WebGPU: the bakes under way, by renderer and key, so two materials of one key share one; and each renderer's last
// bake, so bakes run one after another)
const inflight = new WeakMap<object, Map<string, Promise<{ tile: BarkTile; users: Set<THREE.Material> }>>>();
const chain = new WeakMap<object, Promise<unknown>>();

/** createGameBarkMaterial under WebGPU (T-1117a): the node material from tsl/game-bark-tile.ts (hook `gameBarkTiled`)
 * reading `u`, flat in its own colour until its tile is baked. The bake is asynchronous (bakeBarkTileAsync):
 * `userData.barkBake(renderer, geometry)` returns its promise (prepareGameBark awaits it, before the first frame);
 * without it the material asks for it from its first draw (`userData.barkKick`) and it runs after that frame. */
function gpuGameBark(recipe: Recipe, detailed: THREE.Material, dk: string, u: { uTileC: { value: THREE.Texture | null }; uTileS: { value: THREE.Texture | null }; uTile: { value: THREE.Vector2 }; uBarkFade: { value: THREE.Vector2 } }, shared: WindUniforms, settings: WindSettings, tile: BarkTileOptions, opts: { hex: boolean; none: boolean; fade: boolean }): THREE.MeshStandardMaterial {
  const flat = () => { u.uTileC.value = flatTile(recipe.surface.bark, true).colour; u.uTileS.value = flatTile('', true).surface; u.uTile.value.set(1, 1); };
  flat();
  const m = gpuHooks.gameBarkTiled!(detailed, u, shared, settings, opts) as THREE.MeshStandardMaterial;
  m.userData.wind = own(detailed);
  m.userData.barkGame = u;
  const wind = new Set(Object.keys(windUniforms(shared, settings)));
  let held: { tile: BarkTile; users: Set<THREE.Material> } | null = null, pending: Promise<void> | null = null, gone = false;
  const wear = (h: { tile: BarkTile; users: Set<THREE.Material> }) => {
    if (gone) return;
    held = h; h.users.add(m);
    u.uTileC.value = h.tile.colour; u.uTileS.value = h.tile.surface; u.uTile.value.set(h.tile.metres, h.tile.along);
    m.userData.barkTile = h.tile;
  };
  const bake = (renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry): Promise<void> => {
    if (held) return Promise.resolve();
    return (pending ??= (async () => {
      const { rg, rb, key } = tileKey(detailed, dk, wind, geometry, tile);
      let byKey = tiles.get(renderer);
      if (!byKey) tiles.set(renderer, (byKey = new Map()));
      const have = byKey.get(key);
      if (have) return wear(have);
      let fly = inflight.get(renderer);
      if (!fly) inflight.set(renderer, (fly = new Map()));
      let p = fly.get(key);
      if (!p) {
        const bk = byKey;
        p = (chain.get(renderer) ?? Promise.resolve()).catch(() => undefined).then(async () => {
          const h = { tile: await bakeBarkTileAsync(renderer, detailed, rg, rb, tile), users: new Set<THREE.Material>() };
          bk.set(key, h); barkTileStats.baked++; barkTileStats.live++;
          h.tile.colour.userData.release = () => { bk.delete(key); h.tile.colour.dispose(); h.tile.surface.dispose(); barkTileStats.live--; };
          return h;
        });
        chain.set(renderer, p);
        fly.set(key, p);
        const f = fly;
        p.finally(() => f.delete(key)).catch(() => undefined);
      }
      wear(await p);
    })());
  };
  m.userData.barkBake = bake;
  // (the lazy way in: asked from the material's first draw, run after that frame, never inside a draw)
  m.userData.barkKick = (renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry) => {
    if (held || pending) return;
    pending = Promise.resolve();
    setTimeout(() => { pending = null; bake(renderer, geometry).catch(() => undefined); }, 0);
  };
  m.addEventListener('dispose', () => {
    gone = true;
    detailed.dispose();
    if (!held) return;
    held.users.delete(m);
    if (!held.users.size) (held.tile.colour.userData.release as () => void)();
    held = null;
  });
  return m;
}

// (the frame each renderer last baked a tile in; the flat stand-in tiles by colour)
const baking = new WeakMap<THREE.WebGLRenderer, number>();
const flats = new Map<string, { colour: THREE.DataTexture; surface: THREE.DataTexture }>();
function flatTile(hex: string, linear = false) {
  let f = flats.get(linear ? `${hex}-linear` : hex);
  if (!f) {
    const c = new THREE.Color(hex || '#806650'), px = (d: number[], srgb: boolean) => {
      const t = new THREE.DataTexture(new Uint8Array(d), 1, 1, THREE.RGBAFormat);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
      // (WebGPU: a nearest-filtered texture is bound without a sampler, which the tiled bark's shader reads it through)
      if (linear) t.minFilter = t.magFilter = THREE.LinearFilter;
      return t;
    };
    const s = c.getStyle(THREE.SRGBColorSpace).match(/\d+/g)!.map(Number);
    f = { colour: px([s[0], s[1], s[2], 230], true), surface: px([128, 128, 255, 240], false) };
    flats.set(linear ? `${hex}-linear` : hex, f);
  }
  return f;
}

/** Bakes ahead the tiles of every baked bark under `roots` (plants, scenes), one a frame, so no frame waits for more
 * than one bake: the promise settles when all are made. Without it each tile is baked the first time its bark is
 * drawn, one a frame, the bark flat in its own colour until then. */
export async function prepareGameBark(renderer: THREE.WebGLRenderer, roots: THREE.Object3D | THREE.Object3D[], wait: () => Promise<unknown> = nextFrame): Promise<number> {
  const todo: [(r: THREE.WebGLRenderer, g: THREE.BufferGeometry) => void | Promise<void>, THREE.BufferGeometry, THREE.Material][] = [], seen = new Set<THREE.Material>();
  for (const root of Array.isArray(roots) ? roots : [roots]) root.traverse((o) => {
    const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | undefined;
    if (mesh.isMesh && m && !Array.isArray(m) && m.userData.barkBake && !m.userData.barkTile && !seen.has(m)) { seen.add(m); todo.push([m.userData.barkBake, mesh.geometry, m]); }
  });
  let n = 0;
  for (const [bake, geometry, m] of todo) {
    if (m.userData.barkTile) continue;
    if (n) await wait();
    // (under WebGPU the bake is asynchronous and awaited; under WebGL it is done when the call returns)
    await bake(renderer, geometry); n++;
  }
  return n;
}
const nextFrame = () => new Promise((ok) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(ok) : setTimeout(ok, 16)));

/** Puts the cheap bark behind createPlant's and createScene's `barkQuality: 'baked'`. Importing @foliage/three/game
 * does it; call it again only if a bundler has dropped that import's side effect. */
export function useGameBark() {
  addOns.gameBark = createGameBarkMaterial;
}
useGameBark();
