// The voxel far level's renderer (T-1122, T-1129), WebGPU only: trees too far for their triangles to matter drawn as
// a ray march through each species' sparse brick grid (voxel-pack.ts), every far tree of every species in one draw.
//
// Each instance is SLABS boxes (voxel-pack.ts: one per band of the grid's height, fitted to its filled cells; 12
// triangles each), each placed by the instance's whole transform (position,
// turn, tilt, uneven scale: the ray is taken into the plant by the inverse, so a leaning tree is drawn leaning). The
// fragment shader then:
//  1. takes the ray from the eye (or, in the orthographic shadow pass, along the view) through the fragment into the
//     species' grid (cell units), clipped to the grid's box (the slab test, Kay and Kajiya, "Ray Tracing Complex
//     Scenes", 1986);
//  2. walks it brick by brick and, in each filled brick, cell by cell: a two-level form of Amanatides and Woo's "A Fast
//     Voxel Traversal Algorithm for Ray Tracing" (Eurographics 1987). An empty brick costs one read of the index;
//  3. adds up opacity front to back: a cell crossed for a length L (in cells) stops 1 - (1 - coverage)^L of what is
//     left (Beer-Lambert: coverage is the opacity of one cell's length, cluster-voxel.ts);
//  4. stops at the cell where the opacity so far passes this pixel's threshold: one-sample stochastic transparency
//     (Enderton, Sintorn, Shirley and Luebke, "Stochastic Transparency", I3D 2010), the threshold a screen-stable
//     noise (interleaved gradient noise, Jimenez, "Next Generation Post Processing in Call of Duty: Advanced
//     Warfare", SIGGRAPH 2014). A pixel whose ray never passes its threshold is discarded;
//  5. shades the hit cell: its colour, its mean normal and the normal's spread (Toksvig, "Mipmapping Normal Maps",
//     2005), its occlusion, through the page's own lights, the sun's shadow taken at the hit point.
//
// Level of detail (T-1129): each species is packed at `levels` levels (voxel-pack.ts: each half the cells of the one
// before). The vertex shader works out how many pixels a level-0 cell covers for this instance and takes the finest
// level whose cell is no larger than `lodPx` pixels, so a march is a few dozen steps whatever the distance.
//
// Depth (T-1129). 'hit' (default): the material writes the hit's depth, so voxels and triangles sort per pixel; but a
// shader writing depth loses the early depth test, so every pixel of every box is marched even behind a nearer tree.
// 'box': the boxes' FRONT faces are drawn with their own depth and nothing is written by the shader, instances sorted
// near to far before each frame, so the hardware's early depth test drops a box's pixels hidden behind a nearer box
// that was drawn opaque there. The price: a pixel's depth is its box's front face, not the hit, so two boxes that
// overlap in depth may sort wrongly by up to a crown's depth. (WGSL has no conservative-depth output that would keep
// the early test with the exact depth; three's depthNode writes plain frag_depth.)
//
// Shadows (T-1129): the camera's mesh never draws into a shadow map (its castShadowPositionNode is a point). A child
// mesh, the caster, draws only in orthographic passes (in the camera's pass its triangles collapse to a point) and
// marches the coarsest level (`shadowLevel`), writing the hit's depth. The caster follows `mesh.castShadow` (the
// switch callers already use), so `mesh.castShadow = false` turns voxel shadows off.
//
// Cross-fade (the hand-over to triangles): each instance carries a fade 0..1; a pixel is drawn when fadeNoise <
// fade, with fadeNoise the same screen noise shifted (voxelFadeNoise below): a triangle level drawn where
// fadeNoise >= fade fills exactly the other pixels (dithered cross-fade, as world-fade.ts does between levels).
import * as THREE from 'three';
import {
  attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, diffuseColor, dot, float, floor, fract, int, length, log2, max, min, mix,
  normalize, positionGeometry, positionViewDirection, positionWorld, pow, screenCoordinate, screenSize, select, sqrt, texture3D, uniform, uniformArray,
  varying, vec2, vec3, vec4, wgslFn, abs, sign,
} from 'three/tsl';
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshStandardNodeMaterial, PhongLightingModel, PhysicalLightingModel } from 'three/webgpu';
import { withOutput } from '../gpu';
// (the cluster forest's shared sun and shading model, so the voxels light as its trees do; forestSun is not exported
// by ../forest, so both come from its material file)
import { forestShading, forestSun } from './material';
import { ENTRY_ROWS, SLAB_ROW, SLABS, affineOf, packVoxelSpecies, type VoxelLook, type VoxelPack, type VoxelSpecies } from './voxel-pack';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const MARCH = /* wgsl */ `
fn vxMarch(o: vec3f, d0: vec3f, tMin: f32, s1: vec4f, s2: vec4f, slo: vec3f, shi: vec3f, thr: f32, idx: texture_3d<f32>, col: texture_3d<f32>) -> vec4f {
  let dims = s1.xyz;
  let nb = vec3i(s2.xyz);
  let zoff = i32(s1.w + 0.5);
  // (a direction never exactly 0 on an axis, so the steps below stay finite)
  let d = select(d0, sign(d0 + vec3f(1e-30)) * 1e-7, abs(d0) < vec3f(1e-7));
  let inv = 1.0 / d;
  // (the ray enters where it enters the whole grid, so the opacity in front of this slab is counted and every slab of
  // a tree finds the same hit for a pixel; it leaves where it leaves this slab's box, past which none of the slab's
  // cells lie)
  let ga = (vec3f(0.0) - o) * inv;
  let gb = (dims - o) * inv;
  let tn = max(max(min(ga.x, gb.x), min(ga.y, gb.y)), min(ga.z, gb.z));
  let ta = (slo - o) * inv;
  let tb = (shi - o) * inv;
  let tf = min(min(min(max(ta.x, tb.x), max(ta.y, tb.y)), max(ta.z, tb.z)), min(min(max(ga.x, gb.x), max(ga.y, gb.y)), max(ga.z, gb.z)));
  var t = max(tn, tMin);
  let miss = vec4f(-1.0, 0.0, 0.0, 0.0);
  if (t >= tf) { return miss; }
  let len = length(d);
  let st = vec3i(sign(d));
  let up = select(vec3f(0.0), vec3f(1.0), d > vec3f(0.0));
  // (bricks: 8 cells; t per brick on each axis, and t at the next brick wall)
  let p0 = o + d * (t + 1e-4 / len);
  var b = clamp(vec3i(floor(p0 / 8.0)), vec3i(0), nb - vec3i(1));
  let dB = abs(8.0 * inv);
  var nB = ((vec3f(b) + up) * 8.0 - o) * inv;
  var trans = 1.0;
  for (var i = 0; i < 64; i++) {
    let tE = min(min(min(nB.x, nB.y), nB.z), tf);
    let e = textureLoad(idx, vec3i(b.x, b.y, b.z + zoff), 0);
    let k = i32(round(e.r * 255.0)) + i32(round(e.g * 255.0)) * 256 + i32(round(e.b * 255.0)) * 65536;
    if (k > 0) {
      let a = k - 1;
      let base = vec3i(a % 16, (a / 16) % 16, a / 256) * 8;
      let lo = b * 8;
      let hi = min(lo + vec3i(7), vec3i(dims) - vec3i(1));
      let pc = o + d * (t + 1e-4 / len);
      var c = clamp(vec3i(floor(pc)), lo, hi);
      var nC = ((vec3f(c) + up) - o) * inv;
      let dC = abs(inv);
      var tc = t;
      for (var j = 0; j < 25; j++) {
        let tOut = min(min(nC.x, nC.y), nC.z);
        let tX = min(tOut, tE);
        let v = textureLoad(col, base + (c - lo), 0);
        if (v.a > 0.0) {
          let L = max(tX - tc, 0.0) * len;
          trans = trans * pow(max(1.0 - v.a, 1e-6), L);
          if (1.0 - trans >= thr) {
            // (the hit is this slab's only when its cell is in the slab's band; another slab's box draws it otherwise)
            if (f32(c.y) >= slo.y && f32(c.y) < shi.y) { return vec4f(vec3f(base + (c - lo)), 0.5 * (tc + tX)); }
            return miss;
          }
        }
        if (tOut >= tE) { break; }
        if (nC.x <= nC.y && nC.x <= nC.z) { c.x += st.x; nC.x += dC.x; }
        else if (nC.y <= nC.z) { c.y += st.y; nC.y += dC.y; }
        else { c.z += st.z; nC.z += dC.z; }
        tc = tOut;
        if (any(c < lo) || any(c > hi)) { break; }
      }
    }
    if (tE >= tf) { break; }
    if (nB.x <= nB.y && nB.x <= nB.z) { b.x += st.x; nB.x += dB.x; }
    else if (nB.y <= nB.z) { b.y += st.y; nB.y += dB.y; }
    else { b.z += st.z; nB.z += dB.z; }
    t = tE;
    if (any(b < vec3i(0)) || any(b >= nb)) { break; }
  }
  return miss;
}
`;
const FETCH = 'fn vxFetch(p: vec3f, t: texture_3d<f32>) -> vec4f { return textureLoad(t, vec3i(p), 0); }';

/** The screen noise the voxels' coverage and cross-fade use: interleaved gradient noise (Jimenez 2014) of the pixel,
 * 0..1. `shift` moves the pattern (the coverage takes 0, the fade 1), so the two are not the same pixels. */
export const voxelNoise = (shift: number): N => {
  const p = (screenCoordinate as N).xy.add(vec2(5.588238 * shift, 3.1415 * shift));
  return fract(fract(p.x.mul(0.06711056).add(p.y.mul(0.00583715))).mul(52.9829189));
};
/** The cross-fade noise: a triangle level fading against the voxels keeps its pixel where voxelFadeNoise() >= fade. */
export const voxelFadeNoise = (): N => voxelNoise(1);

// The lighting (T-1129, second round): the cluster material's own terms (forest/material.ts ForestLighting: three's
// physical or Lambert model, plus the leaf's wrapped diffuse and its diffuse transmission with a forward lobe, the
// sun through a crown taken unshadowed and weakened by occlusion, then the occlusion on sky and direct light), so a
// tree looks the same lit on both sides of the hand-over. What a cell adds is that it holds many leaves facing round
// its mean normal: where they spread (the mean normal short, Toksvig, "Mipmapping Normal Maps", 2005), each of the
// leaf's terms is the mean over that spread, not its value at the mean normal. For a lobe of normals of mean length
// s round n, the mean of max(0, n'·l) is taken as s · max(0, n·l) + (1 - s) · (1 + n·l) / 4 (all one way: Lambert; spread
// every way: the mean over a sphere, 1/4, leaning toward the light), and the same for the wrap (sphere mean 0.35) and
// the back (light from behind). The specular lobe is widened the same way: Toksvig's variance (1 - s) / s added to the
// roughness's squared width.
const voxelLighting = (Base: N) => class VoxelLighting extends Base {
  vx: { mean: N; spread: N; leafy: N; trans: N; occ: N };
  constructor(vx: { mean: N; spread: N; leafy: N; trans: N; occ: N }, ...rest: N[]) { super(...rest); this.vx = vx; }
  direct(input: N, builder: N) {
    super.direct(input, builder);
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const { mean, spread: s, leafy, trans, occ } = this.vx;
    const mat = (diffuseColor as N).rgb.mul(1 / Math.PI), V = positionViewDirection as N;
    const ndl = dot(mean, L) as N, lam = max(ndl, 0);
    // (the base model lit the mean normal by Lambert; turned into the lobe's mean)
    const lamS = mix(ndl.add(1).mul(0.25), lam, s);
    R.directDiffuse.addAssign(C.mul(lamS.sub(lam)).mul(mat));
    const wrapS = mix(ndl.add(1).mul(0.35), max(0, ndl.add(0.4).div(1.4)), s);
    const wrapped = max(wrapS.sub(lamS), 0);
    const back = mix(float(1).sub(ndl).mul(0.25), max(ndl.negate(), 0), s);
    const forward = pow(max(0, dot(V, L.negate())), 4);
    const through = min(back.mul(0.28).add(forward.mul(back.mul(0.35).add(0.08))), 0.32);
    const open = mix(float(0.2), float(1), occ);
    const lit = mix(forestSun.mul(open), C, 0.5);
    const add = C.mul(wrapped).mul(mat).mul(0.35).add(lit.mul(trans).mul(through));
    R.directDiffuse.addAssign(add.mul(leafy));
  }
  finish(builder: N) {
    // (as ForestLighting.finish: the occlusion keeps sky and direct light off a crown's inside, leaves and bark each
    // by their own numbers from glsl/leaf.ts)
    const R = builder.context.reflectedLight, o = this.vx.occ, o15 = pow(o, 1.5), lf = this.vx.leafy;
    const sky = mix(vec3(mix(float(0.15), float(1), o.mul(o))), mix(vec3(0.5, 0.55, 0.62), vec3(1), o15), lf);
    R.indirectDiffuse.mulAssign(sky);
    if (R.indirectSpecular) R.indirectSpecular.mulAssign(sky);
    R.directDiffuse.mulAssign(mix(mix(float(0.45), float(1), o), mix(float(0.7), float(1), o), lf));
    R.directSpecular.mulAssign(mix(mix(float(0.2), float(0.25), lf), float(1), o));
    super.finish?.(builder);
  }
};
const PhysicalVoxelLighting = voxelLighting(PhysicalLightingModel);
const LambertVoxelLighting = voxelLighting(PhongLightingModel);
type VxTerms = { mean: N; spread: N; leafy: N; trans: N; occ: N };
class VoxelMaterial extends MeshStandardNodeMaterial {
  vx: VxTerms | null = null;
  setupLightingModel() { return new PhysicalVoxelLighting(this.vx!) as never; }
}
class VoxelLambertMaterial extends MeshLambertNodeMaterial {
  vx: VxTerms | null = null;
  // (Lambert: PhongLightingModel(false) is three's Lambert model, as the cluster forest's 'lambert' shading)
  setupLightingModel() { return new LambertVoxelLighting(this.vx!, false) as never; }
}

export interface VoxelForestOptions {
  /** Levels of detail a species (default 3: 1, 1/2 and 1/4 of the cells along each axis). */
  levels?: number;
  /** A tree is marched at the finest level whose cell covers at most this many pixels (default 1; 0: always level 0). */
  lodPx?: number;
  /** The level the shadow pass marches (default the coarsest). */
  shadowLevel?: number;
  /** 'hit' (default): exact per-pixel depth. 'box': the boxes drawn at their tree's own depth (one depth a tree),
   * sorted near to far, so hidden pixels are dropped before the march. 'face': the boxes' front faces' own depth (the
   * first round's box depth; mis-sorts trees whose boxes overlap in depth). See the head of this file. */
  depth?: 'hit' | 'box' | 'face';
  /** Per species, its near look (voxel-colour.ts voxelLook): the cells' leaf, blossom and bark colours are set from
   * it, and the colour light takes on through its leaves. */
  looks?: readonly (VoxelLook | null | undefined)[];
  /** The shading model: 'standard' (three's physical model) or 'lambert'; default the cluster forest's
   * (forestShading.model), so the two levels light alike. */
  shading?: 'standard' | 'lambert';
  /** Dither between a tree's two nearest levels of detail (default true). */
  dither?: boolean;
  /** The cluster material's crown-depth colour term worked per cell (default true; T-1148, see colorNode). */
  match?: boolean;
}

export interface VoxelForest {
  /** Add to the scene. One draw, plus one in each shadow pass when `mesh.castShadow` (its child, the caster). */
  mesh: THREE.Mesh;
  /** The shadow caster (a child of mesh; follows mesh.castShadow). */
  caster: THREE.Mesh;
  pack: VoxelPack;
  /** The far trees to draw: per instance a column-major 4 × 4 transform (16 floats; all of it is used: position,
   * turn, tilt, scale on each axis), a species (index in the list given to createVoxelForest) and a fade 0..1 (1, or
   * left out: fully drawn; between, dithered against a triangle level drawn where voxelFadeNoise() >= fade). */
  setInstances(transforms: ArrayLike<number>, species: ArrayLike<number>, fade?: ArrayLike<number>): void;
  /** A colour factor for one species (linear, default 1, 1, 1), on top of its look. */
  setTone(species: number, r: number, g: number, b: number): void;
  /** Pixels a cell may cover before a coarser level is taken (see VoxelForestOptions.lodPx). */
  lodPx: { value: number };
  dispose(): void;
}

const STRIDE = 28; // floats an instance: the transform's 3 rows, its inverse's 3 rows, (species, fade, up scale, 0)

/** The far level for these species (the index in the list is the species id). `capacity`: the most instances. */
export function createVoxelForest(list: readonly VoxelSpecies[], capacity = 16384, options: VoxelForestOptions = {}): VoxelForest {
  const pack = packVoxelSpecies(list, { levels: options.levels, looks: options.looks });
  const L = pack.levels, shadowLevel = Math.min(L - 1, Math.max(0, options.shadowLevel ?? L - 1));
  const depthMode = options.depth ?? 'hit', frontFaces = depthMode !== 'hit', dither = options.dither ?? true;
  const vol = (data: Uint8Array, size: number[], srgb: boolean) => {
    const t = new THREE.Data3DTexture(data, size[0], size[1], size[2]);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.NearestFilter;
    t.unpackAlignment = 1; t.generateMipmaps = false;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  // (the colour volume is sRGB, so it arrives linear; the coverage in its alpha is linear either way)
  const tCol = vol(pack.colour, pack.atlasSize, true), tShade = vol(pack.shade, pack.atlasSize, false), tIdx = vol(pack.index, pack.indexSize, false);

  // (SLABS unit boxes, each vertex knowing its slab)
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5), bp = box.getAttribute('position'), bi = box.index!;
  const pos = new Float32Array(bp.count * 3 * SLABS), slab = new Float32Array(bp.count * SLABS), ind: number[] = [];
  for (let k = 0; k < SLABS; k++) {
    pos.set(bp.array as Float32Array, k * bp.count * 3); slab.fill(k, k * bp.count, (k + 1) * bp.count);
    for (let i = 0; i < bi.count; i++) ind.push(bi.getX(i) + k * bp.count);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(ind); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('vxSlab', new THREE.BufferAttribute(slab, 1));
  box.dispose();
  // (one interleaved buffer: 7 vec4 an instance in two vertex buffers, well inside WebGPU's 8)
  const data = new Float32Array(capacity * STRIDE), buf = new THREE.InstancedInterleavedBuffer(data, STRIDE);
  ['vxM0', 'vxM1', 'vxM2', 'vxI0', 'vxI1', 'vxI2', 'vxX'].forEach((name, k) => geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, 4, k * 4)));
  geo.instanceCount = 0;

  const rows = Array.from({ length: pack.species.length / 4 }, (_, i) => new THREE.Vector4().fromArray(pack.species, i * 4));
  const table = uniformArray(rows, 'vec4') as N;
  const lodPx = { value: options.lodPx ?? 1 };
  const uLod = uniform(lodPx.value).onRenderUpdate(() => lodPx.value) as N;
  const idxN = texture3D(tIdx) as N, colN = texture3D(tCol) as N, shadeN = texture3D(tShade) as N;

  /** The nodes for one material: the box placed (vertex), the march and what it hit (fragment). `caster`: the shadow
   * pass's copy, drawn only by orthographic cameras and always at shadowLevel. */
  const build = (caster: boolean) => {
    const P = cameraProjectionMatrix as N, V = cameraViewMatrix as N;
    const ortho = P.element(3).w.greaterThan(0.5);
    const M = ['vxM0', 'vxM1', 'vxM2'].map((n) => attribute(n, 'vec4') as N), I = ['vxI0', 'vxI1', 'vxI2'].map((n) => attribute(n, 'vec4') as N);
    const X = attribute('vxX', 'vec4') as N;
    const toWorld = (p: N) => vec3(dot(M[0], vec4(p, 1)), dot(M[1], vec4(p, 1)), dot(M[2], vec4(p, 1)));
    // (vertex: the level, from the pixels a level-0 cell covers at the box's centre; its fraction past the whole level
    // is the share of pixels dithered to the next coarser level, so a tree moving away changes level a pixel at a time)
    const row0 = int(X.x).mul(L * ENTRY_ROWS);
    const a0 = table.element(row0) as N, a1 = table.element(row0.add(1)) as N;
    const centre = toWorld(a0.xyz.add(a1.xyz.mul(a0.w).mul(0.5)));
    const px0 = a0.w.mul(X.z).mul(P.element(1).y).mul((screenSize as N).y).mul(0.5).div(max(length(centre.sub(cameraPosition)), 1e-3));
    const f = clamp(log2(uLod.div(px0)), 0, L - 1);
    const fineL = caster ? float(shadowLevel) : select(ortho, float(shadowLevel), floor(f));
    const coarseL = caster || !dither ? fineL : select(ortho, fineL, clamp(fineL.add(1), 0, L - 1));
    const frac = caster || !dither ? float(0) : select(ortho, float(0), f.sub(floor(f)));
    const rowF = row0.add(int(fineL).mul(ENTRY_ROWS)), rowC = row0.add(int(coarseL).mul(ENTRY_ROWS));
    const k = int(attribute('vxSlab', 'float'));
    // (the box drawn: slab k of both levels, so either level's cells are inside it; an empty slab adds nothing)
    const slabBox = (row: N) => {
      const c = table.element(row) as N, lo = table.element(row.add(SLAB_ROW).add(k.mul(2))) as N, hi = table.element(row.add(SLAB_ROW + 1).add(k.mul(2))) as N;
      // (grown by half a cell on every side: two slabs meeting at a band's edge then overlap, so no row of pixels
      // falls between their faces where float rounding puts the two edges a hair apart (the seam line seen when the
      // eye stood level with a band's edge); the march still clips to the slab's own box, so nothing is drawn twice)
      return { lo: c.xyz.add(lo.xyz.sub(0.5).mul(c.w)), hi: c.xyz.add(hi.xyz.add(0.5).mul(c.w)), empty: hi.x.lessThanEqual(lo.x) };
    };
    const bF = slabBox(rowF), bC = slabBox(rowC);
    const lo = select(bF.empty, bC.lo, select(bC.empty, bF.lo, min(bF.lo, bC.lo)));
    const hi = select(bF.empty, bC.hi, select(bC.empty, bF.hi, max(bF.hi, bC.hi)));
    const corner = toWorld(lo.add((positionGeometry as N).mul(hi.sub(lo))));
    const pre = caster ? 'vxC' : 'vxV';
    const vI = I.map((r, j) => varying(r, `${pre}I${j}`) as N);
    // (per instance to the fragment: the two levels' rows, the dither's share, the fade; the slab and up scale)
    const vRows = varying(vec4(float(rowF), float(rowC), frac, X.y), `${pre}Rows`) as N;
    const vSlab = varying(vec2(float(k), X.z), `${pre}Slab`) as N;
    const fade = vRows.w;

    // (fragment: this pixel's level, then the ray in that level's cell space, through the inverse transform)
    const row = int(select(voxelFadeNoise().lessThan(vRows.z), vRows.y, vRows.x)).toVar(`${pre}Row`);
    const s0 = (table.element(row) as N).toVar(`${pre}S0`), s1 = table.element(row.add(1)) as N, s2 = table.element(row.add(2)) as N;
    const sr = row.add(SLAB_ROW).add(int(vSlab.x).mul(2));
    const sLo = table.element(sr) as N, sHi = table.element(sr.add(1)) as N;
    const fragW = positionWorld as N;
    const forward = vec3(V.element(0).z, V.element(1).z, V.element(2).z).negate();
    const dirW = select(ortho, forward, fragW.sub(cameraPosition)) as N;
    const toPlant = (w: N) => vec3(dot(vI[0], w), dot(vI[1], w), dot(vI[2], w));
    const o = toPlant(vec4(fragW, 1)).sub(s0.xyz).div(s0.w);
    const d = toPlant(vec4(dirW, 0)).div(s0.w);
    const tMin = select(ortho, float(-1e9), float(-1)) as N;
    const hit = ((wgslFn(MARCH) as N)({ o, d0: d, tMin, s1, s2, slo: sLo.xyz, shi: sHi.xyz, thr: max(voxelNoise(0), 0.002), idx: idxN, col: colN }) as N).toVar(`${pre}Hit`);
    const hitW = fragW.add(dirW.mul(hit.w)).toVar(`${pre}HitW`);
    const clip = P.mul(V).mul(vec4(hitW, 1));
    const mask = hit.x.greaterThanEqual(0).and(voxelFadeNoise().lessThan(fade));
    // (box depth: every vertex of a tree at the depth of its crown's centre, so trees sort as whole trees in the order
    // they are drawn, and no shader depth is written)
    const cc = P.mul(V).mul(vec4(centre, 1)), vc = P.mul(V).mul(vec4(corner, 1));
    const treeClip = vec4(vc.xy, cc.z.div(cc.w).mul(vc.w), vc.w);
    return { corner, ortho, hit, hitW, depth: clip.z.div(clip.w), mask, row, vI, V, treeClip, upScale: vSlab.y, shadowCell: (table.element(row0.add(shadowLevel * ENTRY_ROWS)) as N).w };
  };

  // ---- the camera's material ----
  const c = build(false);
  const fetch = wgslFn(FETCH) as N;
  const cellCol = (fetch({ p: c.hit.xyz, t: colN }) as N).toVar('vxCol'), cellShade = (fetch({ p: c.hit.xyz, t: shadeN }) as N).toVar('vxShade');
  // (octahedral decode, in plant space; to world by the inverse's transpose, which keeps normals normal under an
  // uneven scale; then to view)
  const e = cellShade.xy.mul(2).sub(1) as N, nz = float(1).sub(abs(e.x)).sub(abs(e.y)) as N;
  const fold = vec2(float(1).sub(abs(e.y)).mul(sign(e.x)), float(1).sub(abs(e.x)).mul(sign(e.y)));
  const exy = select(nz.lessThan(0), fold, e) as N;
  const nPlant = normalize(vec3(exy.x, exy.y, nz));
  const nWorld = (normalize(c.vI[0].xyz.mul(nPlant.x).add(c.vI[1].xyz.mul(nPlant.y)).add(c.vI[2].xyz.mul(nPlant.z))) as N).toVar('vxNW') as N;
  const nView = normalize(c.V.mul(vec4(nWorld, 0)).xyz);
  // (the b byte: spread in the low 7 bits, bark in the top one: voxel-pack.ts shadeB)
  const bByte = floor(cellShade.z.mul(255).add(0.5));
  const barkBit = bByte.greaterThanEqual(127.5);
  const spread = clamp(bByte.sub(select(barkBit, float(128), float(0))).div(127), 0, 1).toVar('vxSpread');
  const leafy = select(barkBit, float(0), float(1)).toVar('vxLeafy');
  const occ = cellShade.a.toVar('vxOcc');
  const lambert = (options.shading ?? forestShading.model) === 'lambert';
  const m = lambert ? new VoxelLambertMaterial() : new VoxelMaterial();
  const tr = table.element(c.row.add(4)) as N;
  m.vx = { mean: nView, spread, leafy, trans: tr.xyz, occ };
  m.side = frontFaces ? THREE.FrontSide : THREE.BackSide;
  m.positionNode = c.corner;
  // (in an orthographic (shadow) pass the boxes collapse to a point: a vertexNode bypasses castShadowPositionNode)
  if (depthMode === 'box') m.vertexNode = select(c.ortho, vec4(0, 0, 2, 1), c.treeClip);
  // (never drawn into a shadow map: the caster does that)
  (m as N).castShadowPositionNode = vec3(0, 0, 0);
  // (the colour as the cluster material's: the occlusion darkens the light, not the colour)
  // (T-1148: on leaf cells, the cluster material's crown-depth term (material.ts leafColour, the same formula: leaves
  // deep in a crown duller and bluer, outer ones warmer), from the cell's occlusion and how far its mean normal faces
  // up in the plant's frame (the leaf's own facing in the cluster material; here the mean, shortened by the spread).
  // The other per-leaf factors are folded into the leaf mean (voxel-colour.ts).)
  const cellRGB = cellCol.rgb.mul((table.element(c.row.add(3)) as N).rgb);
  if (options.match === false) m.colorNode = vec4(cellRGB, 1);
  else {
    const out = clamp(occ.sub(0.3).div(0.7), 0, 1), o = out.mul(mix(float(0.5), float(1), nPlant.y.mul(spread).mul(0.5).add(0.5)));
    const lumC = dot(cellRGB, vec3(0.3, 0.6, 0.1));
    const deep = mix(vec3(lumC), cellRGB, o.mul(0.25).add(0.8)).mul(vec3(0.8, 0.83, 0.88).add(vec3(0.16, 0.13, 0.04).mul(pow(o, 2.5))));
    m.colorNode = vec4(mix(cellRGB, deep, leafy), 1);
  }
  m.normalNode = nView;
  if (m instanceof MeshStandardNodeMaterial) {
    m.metalness = 0;
    // (the cluster material's roughness, bark 0.95 and leaves 0.72, its lobe widened by the cell's spread: Toksvig's
    // variance (1 - s) / s added to the squared width, width = roughness²)
    const r = mix(float(0.95), float(0.72), leafy), a2 = r.mul(r).mul(r).mul(r).add(float(1).sub(spread).div(max(spread, 0.05)));
    m.roughnessNode = min(sqrt(sqrt(a2)), 1);
  }
  m.maskNode = c.mask;
  if (depthMode === 'hit') m.depthNode = c.depth;
  // (the sun's shadow looked up at the hit, moved out along the cell's normal by one and a half of the caster's
  // cells: the caster marches the coarsest level, whose surface stands up to a coarse cell proud of the fine one, so
  // without the offset a crown's own sunlit face falls in its own shadow (normal-offset shadows, Holbert, "Saying
  // Goodbye to Shadow Acne", GDC 2011))
  (m as N).receivedShadowPositionNode = c.hitW.add(nWorld.mul(c.shadowCell.mul(c.upScale).mul(1.5)));
  m.name = 'foliage-voxel-far';
  withOutput(m);

  // ---- the caster: orthographic passes only, the coarsest level ----
  const kc = build(true);
  const mc = new MeshBasicNodeMaterial();
  mc.side = THREE.BackSide;
  mc.positionNode = select(kc.ortho, kc.corner, vec3(0, 0, 0));
  mc.colorNode = vec4(0, 0, 0, 1);
  mc.maskNode = kc.mask;
  mc.depthNode = kc.depth;
  mc.colorWrite = false; mc.depthWrite = false;
  mc.name = 'foliage-voxel-caster';

  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.name = 'foliage-voxel-forest';
  const caster = new THREE.Mesh(geo, mc);
  caster.frustumCulled = false; caster.receiveShadow = false;
  Object.defineProperty(caster, 'castShadow', { get: () => mesh.castShadow, set: () => {} });
  caster.name = 'foliage-voxel-caster';
  mesh.add(caster);

  // ---- instances ----
  let src = new Float32Array(0), count = 0, sortedFor = '';
  const write = (order: Uint32Array | null) => {
    for (let i = 0; i < count; i++) data.set(src.subarray((order ? order[i] : i) * STRIDE, ((order ? order[i] : i) + 1) * STRIDE), i * STRIDE);
    buf.needsUpdate = true;
  };
  // (box depth: near to far before the camera's draw, so the early depth test drops what nearer boxes hide; redone
  // only when the camera or the instances moved)
  if (frontFaces) {
    const order = new Uint32Array(capacity), dist = new Float32Array(capacity);
    mesh.onBeforeRender = (_r, _s, camera) => {
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera || !count) return;
      const p = camera.matrixWorld.elements, key = `${p[12]},${p[13]},${p[14]},${count}`;
      if (key === sortedFor) return;
      sortedFor = key;
      for (let i = 0; i < count; i++) { order[i] = i; dist[i] = Math.hypot(src[i * STRIDE + 3] - p[12], src[i * STRIDE + 7] - p[13], src[i * STRIDE + 11] - p[14]); }
      const o = order.subarray(0, count);
      o.sort((a, b) => dist[a] - dist[b]);
      write(o);
    };
  }

  return {
    mesh, caster, pack, lodPx,
    setInstances(transforms, species, fade) {
      count = Math.min(capacity, species.length);
      if (src.length < count * STRIDE) src = new Float32Array(capacity * STRIDE);
      for (let i = 0; i < count; i++) {
        const up = affineOf(transforms, i * 16, src, i * STRIDE);
        src[i * STRIDE + 24] = species[i]; src[i * STRIDE + 25] = fade ? fade[i] : 1; src[i * STRIDE + 26] = up; src[i * STRIDE + 27] = 0;
      }
      sortedFor = '';
      write(null);
      geo.instanceCount = count;
    },
    setTone(s, r, g, b) { for (let l = 0; l < L; l++) rows[(s * L + l) * ENTRY_ROWS + 3]?.set(r, g, b, 0); },
    dispose() { geo.dispose(); m.dispose(); mc.dispose(); tCol.dispose(); tShade.dispose(); tIdx.dispose(); },
  };
}
