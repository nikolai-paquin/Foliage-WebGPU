// @foliage/three/impostor: the far level of detail. A plant drawn from many directions into an atlas once, then shown
// as one camera-facing quad (2 triangles) that picks and blends the frames nearest the view and is lit by the
// scene's own lights from a normal atlas. A separate entry point, so the runtime (@foliage/three) does not carry it.
//
// The technique is Brucks' octahedral impostor ("Octahedral Impostors", Ryan Brucks, 2018): frames laid out on a
// hemi-octahedral grid of view directions (Meyer et al., "A Survey of Efficient Representations for Independent Unit
// Vectors", 2010; see octa.ts), the three frames round the view blended by their grid triangle's weights, and each
// frame's texture coordinates found by meeting the view ray with that frame's own plane, so the blend lines up.
// Written for this project from those descriptions; no code copied.
import * as THREE from 'three';
import { grow, normalise, type PlantGeometry, type Recipe } from '@foliage/core';
import { createPlant, createWindUniforms, disposeObject, gpuHooks, updateWind, windPars, type BarkTextures, type Plant, type Scene, type WindUniforms } from '@foliage/three';
import { atlasLayout, fadeStep, frameBasis, frameDirection, frameRect, IMPOSTOR_SIZES } from './octa';

export { encodeHemiOct, decodeHemiOct, frameDirection, frameBasis, frameBlend, nearestFrame, atlasLayout, frameRect, cropUv, depthWeights, fadeStep, IMPOSTOR_SIZES } from './octa';

export interface ImpostorOptions {
  /** Frames across the atlas (N × N directions; default 6). */
  frames?: number;
  /** Texels across the atlas (default 1024). */
  size?: number;
  /** Samples a texel each way while drawing (default 2: 4 samples, so edges keep their coverage). */
  supersample?: number;
  /** The grown geometry, if it is at hand (else the recipe is grown). */
  geometry?: PlantGeometry;
  /** The plant's scanned bark pack, loaded (see loadBarkPack), so the impostor wears the bark the plant does. Bake
   * after it has arrived; without it the procedural bark is baked. */
  bark?: BarkTextures | null;
}

/** A baked impostor: two RGBA8 atlases (rows from the bottom, texture v up) and where the plant sat. */
export interface ImpostorBake {
  frames: number;
  size: number;
  /** Texels across one frame. */
  cell: number;
  /** Colour (sRGB) and coverage (alpha): the plant's own colour with its occlusion, unlit. Empty texels hold the
   * colour of the nearest covered one (dilated), so mipmaps do not fringe. */
  colour: Uint8Array;
  /** The frame camera's view-space normal x and y (· 0.5 + 0.5; z ≥ 0 rebuilt from them), depth through the bounding
   * sphere (blue, 0 near) and occlusion with a leaf mask (alpha: leaves 0.5 + 0.5 · occlusion, bark 0.5 · occlusion). */
  normal: Uint8Array;
  /** Each frame's crop, four numbers a frame in frame order (i + j · frames): [centre x, centre y, half width, half
   * height] of the rectangle the frame's texels cover, in sphere radii about the centre on that frame's plane. */
  rects: number[];
  /** The bounding sphere the frames were framed on, in the plant's own space (root at the origin). */
  centre: [number, number, number];
  radius: number;
  /** The plant's box (for fitting on a stage) and height (for the sway). */
  min: [number, number, number];
  max: [number, number, number];
  /** The farthest any point stands from the trunk's axis, across the ground. */
  reach: number;
  /** The share of frame texels at least half covered. */
  coverage: number;
}

// (patches a plant material's fragment output: its colour, or its normal, depth, occlusion and leaf mask)
function bakePatch(m: THREE.Material, mode: 'albedo' | 'normal', depth: { value: THREE.Vector2 }) {
  const before = m.onBeforeCompile.bind(m), key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (s, r) => {
    before(s, r);
    s.uniforms.uImpDepth = depth;
    const occ = /\bvOcc\b/.test(s.fragmentShader) ? 'clamp(vOcc, 0.0, 1.0)' : '1.0';
    // (leaves, blades and petals are thin and let light through; bark does not. The shader that lights them says.)
    const leaf = /gLeafTrans/.test(s.fragmentShader);
    // The colour is the material's own, unlit, linear (sRGB is applied on the way out): the impostor is lit again by
    // the scene. The normal pass: the frame camera's view-space normal x, y (z ≥ 0 is rebuilt), depth through the
    // sphere, and in alpha the occlusion, leaves in 0.5..1 and bark in 0..0.5.
    const out = mode === 'albedo'
      ? 'gl_FragColor = vec4(diffuseColor.rgb, 1.0);'
      : `gl_FragColor = vec4(normalize(normal).xy * 0.5 + 0.5, 0.002 + 0.998 * clamp((vViewPosition.z - uImpDepth.x) / uImpDepth.y, 0.0, 1.0), ${leaf ? '0.5 + 0.5 * ' : '0.5 * '}${occ});`;
    s.fragmentShader = '#define FW_BAKE\n' + s.fragmentShader.replace('void main() {', 'uniform vec2 uImpDepth;\nvoid main() {').replace('#include <opaque_fragment>', out);
  };
  m.customProgramCacheKey = () => `${key()}-imp2-${mode}`;
  m.needsUpdate = true;
}

// (the plant twice, its materials patched to draw colour and to draw normal, depth and occlusion, in a scene of its own)
function bakePlants(geometry: PlantGeometry, recipe: Recipe, bark: BarkTextures | null | undefined, depth: { value: THREE.Vector2 }) {
  const plants: Plant[] = (['albedo', 'normal'] as const).map((mode) => {
    const p = createPlant(geometry, recipe, { bark: bark ?? null });
    p.update(0, 0);
    p.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) for (const x of [m].flat()) bakePatch(x, mode, depth); });
    return p;
  });
  const scene = new THREE.Scene();
  scene.add(...plants);
  return { plants, scene };
}

/** Compiles a bake's shader programs without holding the page (KHR_parallel_shader_compile, through three's
 * compileAsync), so the bake that follows only draws. The programs live while the returned function is not called. */
async function warmBake(renderer: THREE.WebGLRenderer, recipe: Recipe, geometry: PlantGeometry, bark: BarkTextures | null | undefined) {
  const { plants, scene } = bakePlants(geometry, recipe, bark, { value: new THREE.Vector2(1, 1) });
  // (compiled as the bake draws them: into a render target, so linear and without tone mapping)
  const target = new THREE.WebGLRenderTarget(1, 1), was = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  const done = renderer.compileAsync(scene, new THREE.OrthographicCamera());
  renderer.setRenderTarget(was);
  await done;
  return () => { target.dispose(); for (const p of plants) p.dispose(); };
}

const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const byte = (c: number) => Math.max(0, Math.min(255, Math.round(c * 255)));
const snap = (c: number, levels: number) => byte(Math.round(Math.max(0, Math.min(1, c)) * (levels - 1)) / (levels - 1));

/** Grows the cover of covered texels into the empty ones of one frame (each pass takes the mean of covered
 * neighbours), then fills what is left with the frame's mean, so filtering never reaches black. Two texels of
 * smear (with the crop's margin) cover the mip levels a far quad uses; past them one flat colour, which compresses to nothing. */
function dilate(data: Uint8Array, filled: Uint8Array, size: number, x0: number, y0: number, cell: number, channels: number[], passes = 2) {
  const sum = new Float64Array(4);
  let n0 = 0;
  const mean = new Float64Array(4);
  for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
    const t = (y0 + y) * size + x0 + x;
    if (filled[t]) { n0++; for (const c of channels) mean[c] += data[t * 4 + c]; }
  }
  if (!n0) return;
  let grown = filled.slice();
  for (let pass = 0; pass < passes; pass++) {
    let changed = 0;
    const next = grown.slice();
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const t = (y0 + y) * size + x0 + x;
      if (grown[t]) continue;
      let n = 0;
      sum.fill(0);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= cell || yy >= cell) continue;
        const u = (y0 + yy) * size + x0 + xx;
        if (!grown[u]) continue;
        n++;
        for (const c of channels) sum[c] += data[u * 4 + c];
      }
      if (!n) continue;
      for (const c of channels) data[t * 4 + c] = Math.round(sum[c] / n);
      next[t] = 1;
      changed++;
    }
    grown = next;
    if (!changed) break;
  }
  for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
    const t = (y0 + y) * size + x0 + x;
    // (snapped to a coarse step: the flat fill then takes one palette entry and nothing to compress)
    if (!grown[t]) for (const c of channels) data[t * 4 + c] = Math.round(mean[c] / n0 / 8) * 8;
  }
}

/** Bakes a plant's impostor with `renderer` (any WebGL renderer: the stage's will do; its state is put back). The
 * plant is drawn with its own materials (and its scanned bark pack, if given), wind at rest, from frames × frames
 * directions over the upper hemisphere, orthographic, each frame cropped to the plant's own outline from that side
 * (see frameRect): once for colour (unlit, linear, stored sRGB) and once for normal, depth, occlusion and leaf. */
export function bakeImpostor(renderer: THREE.WebGLRenderer, input: Recipe, options: ImpostorOptions = {}): ImpostorBake {
  const recipe = normalise(input);
  const geometry = options.geometry ?? grow(recipe);
  const points: Float32Array[] = [];
  for (const part of Object.values(geometry.parts)) { const p = part?.positions; if (p) points.push(p); }
  return bakeFrames(renderer, options, geometry.bounds, points, (depth) => {
    const { plants, scene } = bakePlants(geometry, recipe, options.bark, depth);
    return { plants, scene, dispose: () => { for (const p of plants) p.dispose(); } };
  });
}

/** T-963: bakes an impostor of any object (a Plant, a GamePlant, a Group, a Mesh) by drawing it, as it stands in its
 * own space, into the frames: the same atlases as bakeImpostor, its materials patched on copies (the object itself is
 * left as it was). The frames are framed on the object's own vertices. Its wind is held at rest only if its materials'
 * wind is (call its update(0, 0) first). */
export function bakeObjectImpostor(renderer: THREE.WebGLRenderer, object: THREE.Object3D, options: Omit<ImpostorOptions, 'geometry' | 'bark'> = {}): ImpostorBake {
  object.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(object.matrixWorld).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  const points: Float32Array[] = [], min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  object.traverse((o) => {
    const mesh = o as THREE.Mesh, pos = mesh.isMesh ? mesh.geometry?.attributes.position : undefined;
    if (!pos || !mesh.visible) return;
    m.multiplyMatrices(toLocal, mesh.matrixWorld);
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m).toArray(out, i * 3);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], out[i * 3 + k]); max[k] = Math.max(max[k], out[i * 3 + k]); }
    }
    points.push(out);
  });
  const bounds = { min: min as [number, number, number], max: max as [number, number, number] };
  return bakeFrames(renderer, options, bounds, points, (depth) => {
    // (two copies, one a pass, each mesh wearing a copy of its material with the bake's patch: a material's copy keeps
    // its onBeforeCompile (wind, leaf light) and cache key, which three's clone does not carry)
    const made: THREE.Material[] = [];
    const copy = (mode: 'albedo' | 'normal') => {
      // (a flat copy: each mesh at its place in the object's own space; classes such as Plant cannot be cloned)
      const root = new THREE.Group();
      object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible) return;
        const one = (src: THREE.Material) => {
          const c = src.clone();
          c.onBeforeCompile = src.onBeforeCompile; c.customProgramCacheKey = src.customProgramCacheKey;
          bakePatch(c, mode, depth);
          made.push(c);
          return c;
        };
        const m = new THREE.Mesh(mesh.geometry, Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material));
        m.matrixAutoUpdate = false;
        m.matrix.multiplyMatrices(toLocal, mesh.matrixWorld);
        root.add(m);
      });
      return root;
    };
    const plants = [copy('albedo'), copy('normal')], scene = new THREE.Scene();
    scene.add(...plants);
    return { plants, scene, dispose: () => { for (const c of made) c.dispose(); } };
  });
}

/** bakeImpostor's twin for a WebGPU page (three.js's WebGPURenderer, after registerGPU and registerWorldGPU): the
 * same atlases, read back asynchronously. The plant is grown and drawn with its own (node) materials. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bakeImpostorAsync(renderer: any, input: Recipe, options: ImpostorOptions = {}): Promise<ImpostorBake> {
  const recipe = normalise(input);
  const geometry = options.geometry ?? grow(recipe);
  const points: Float32Array[] = [];
  for (const part of Object.values(geometry.parts)) { const p = part?.positions; if (p) points.push(p); }
  const plant = createPlant(geometry, recipe, { bark: options.bark ?? null });
  plant.update(0, 0);
  try { return await bakeFramesAsync(renderer, options, geometry.bounds, points, plant); } finally { plant.dispose(); }
}

/** bakeObjectImpostor's twin for a WebGPU page (see bakeImpostorAsync). The object's meshes are drawn with their own
 * materials, their output swapped for the bake's and put back after; the object itself is not moved. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bakeObjectImpostorAsync(renderer: any, object: THREE.Object3D, options: Omit<ImpostorOptions, 'geometry' | 'bark'> = {}): Promise<ImpostorBake> {
  object.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(object.matrixWorld).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  const points: Float32Array[] = [], min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const root = new THREE.Group();
  object.traverse((o) => {
    const mesh = o as THREE.Mesh, pos = mesh.isMesh ? mesh.geometry?.attributes.position : undefined;
    if (!pos || !mesh.visible) return;
    m.multiplyMatrices(toLocal, mesh.matrixWorld);
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m).toArray(out, i * 3);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], out[i * 3 + k]); max[k] = Math.max(max[k], out[i * 3 + k]); }
    }
    points.push(out);
    // (a flat copy that shares the mesh's geometry and materials, at its place in the object's own space)
    const c = new THREE.Mesh(mesh.geometry, mesh.material);
    c.matrixAutoUpdate = false;
    c.matrix.copy(m);
    root.add(c);
  });
  return bakeFramesAsync(renderer, options, { min: min as [number, number, number], max: max as [number, number, number] }, points, root);
}

// (what the two bakes share: the sphere, the frame camera, the packing of each frame's pixels; the draws and reads
// are the WebGL loop's (bakeFrames) or the WebGPU one's (bakeFramesAsync))
function framesSetup(options: Omit<ImpostorOptions, 'geometry' | 'bark'>, b: { min: ArrayLike<number>; max: ArrayLike<number> }, points: Float32Array[]) {
  const n = Math.max(2, Math.round(options.frames ?? IMPOSTOR_SIZES.default.frames));
  const size = options.size ?? IMPOSTOR_SIZES.default.size;
  const ss = Math.max(1, Math.round(options.supersample ?? 2));
  const layout = atlasLayout(n, size), cell = layout.cell, px = cell * ss;

  // The bounding sphere: the box's centre, the farthest vertex from it.
  const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  let r2 = 0, reach2 = 0;
  for (const p of points) {
    for (let i = 0; i < p.length; i += 3) {
      r2 = Math.max(r2, (p[i] - c.x) ** 2 + (p[i + 1] - c.y) ** 2 + (p[i + 2] - c.z) ** 2);
      reach2 = Math.max(reach2, p[i] ** 2 + p[i + 2] ** 2);
    }
  }
  const radius = Math.sqrt(r2) * 1.02 || 1;
  const depth = { value: new THREE.Vector2(2 * radius, 2 * radius) };
  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, radius, 5 * radius);
  camera.matrixAutoUpdate = false;
  const colour = new Uint8Array(size * size * 4), normal = new Uint8Array(size * size * 4);
  const filled = new Uint8Array(size * size), blocks = new Uint8Array(size * size);
  const rects: number[] = [];
  const deep = new Float32Array(cell * cell);
  const st = { n, size, ss, cell, px, c, radius, reach2, depth, camera, colour, normal, filled, blocks, rects, deep, covered: 0 };
  const m = new THREE.Matrix4(), rv = new THREE.Vector3(), uv = new THREE.Vector3(), dv = new THREE.Vector3();
  /** Points the camera at frame (i, j), cropped to the plant from that side; pushes the frame's crop. */
  const aim = (i: number, j: number) => {
    const d = frameDirection(i, j, n), f = frameBasis(d);
    rv.fromArray(f.right); uv.fromArray(f.up); dv.fromArray(d);
    m.makeBasis(rv, uv, dv).setPosition(c.x + d[0] * 3 * radius, c.y + d[1] * 3 * radius, c.z + d[2] * 3 * radius);
    camera.matrix.copy(m);
    camera.matrixWorldNeedsUpdate = true;
    camera.updateMatrixWorld(true);
    // (the frame cropped to the plant from this side: a margin of two texels for the dilation and filtering)
    const rect = frameRect(points, d, [c.x, c.y, c.z], radius, 4 / cell);
    rects.push(...rect);
    camera.left = (rect[0] - rect[2]) * radius; camera.right = (rect[0] + rect[2]) * radius;
    camera.bottom = (rect[1] - rect[3]) * radius; camera.top = (rect[1] + rect[3]) * radius;
    camera.updateProjectionMatrix();
    // (depth: from the sphere's near side, 2 radii deep)
    depth.value.set(2 * radius, 2 * radius);
  };
  /** Packs frame (i, j) from its two read-backs (colour pass a, normal pass nm; rows from the bottom; scale to 0..1). */
  const pack = (i: number, j: number, a: ArrayLike<number>, nm: ArrayLike<number>, scale: number) => {
    let covered = 0;
      // Down to one texel per ss × ss samples: coverage is the share of samples hit; colour and normal their mean.
      const [x0, y0] = [i * cell, j * cell];
      deep.fill(-1);
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        let hit = 0, cr = 0, cg = 0, cb = 0, nx = 0, ny = 0, dz = 0, oc = 0;
        for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
          const s = ((y * ss + sy) * px + x * ss + sx) * 4;
          if (a[s + 3] * scale < 0.5) continue;
          hit++;
          cr += a[s] * scale; cg += a[s + 1] * scale; cb += a[s + 2] * scale;
          nx += nm[s] * scale * 2 - 1; ny += nm[s + 1] * scale * 2 - 1; dz += nm[s + 2] * scale; oc += nm[s + 3] * scale;
        }
        const t = (y0 + y) * size + x0 + x, o = t * 4;
        if (!hit) continue;
        filled[t] = 1;
        const cov = hit / (ss * ss);
        if (cov >= 0.5) covered++;
        // (the mean of the covered samples, linear, then sRGB: the colour is straight, not premultiplied, and the
        // empty texels round it are dilated, so filtering mixes only the plant's own colours)
        colour[o] = byte(toSrgb(cr / hit)); colour[o + 1] = byte(toSrgb(cg / hit)); colour[o + 2] = byte(toSrgb(cb / hit)); colour[o + 3] = byte(cov);
        // (the mean normal's x, y, renormalised with its z: z is rebuilt from them, facing the camera)
        const ex = nx / hit, ey = ny / hit, l = Math.max(1, Math.hypot(ex, ey));
        // (each on a coarse step: 21 for x, y (0 exact), 32 for depth, 17 for the occlusion code (the leaf mark at a
        // half exact): the lighting does not need more, and the palette PNG then repeats far more than it changes)
        normal[o] = snap(ex / l * 0.5 + 0.5, 21); normal[o + 1] = snap(ey / l * 0.5 + 0.5, 21); normal[o + 3] = snap(oc / hit, 17);
        deep[y * cell + x] = dz / hit;
      }
      // (depth smoothed over the covered texels round each (3 × 3): the parallax step and the depth weights want the
      // crown's shape, not each leaf's, and a smooth channel costs little)
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        if (deep[y * cell + x] < 0) continue;
        let sum = 0, k = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy, v = xx >= 0 && yy >= 0 && xx < cell && yy < cell ? deep[yy * cell + xx] : -1;
          if (v >= 0) { sum += v; k++; }
        }
        normal[((y0 + y) * size + x0 + x) * 4 + 2] = snap(sum / k, 32);
      }
      // (the normal atlas in 2 × 2 blocks: normal, depth and occlusion at half the colour's resolution, which far-off
      // lighting does not miss, while the palette PNG stores each block's second texel and row as repeats)
      for (let y = 0; y < cell; y += 2) for (let x = 0; x < cell; x += 2) {
        const sum = [0, 0, 0, 0];
        let k = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          if (x + dx >= cell || y + dy >= cell) continue;
          const t = (y0 + y + dy) * size + x0 + x + dx;
          if (!filled[t]) continue;
          k++;
          for (let c = 0; c < 4; c++) sum[c] += normal[t * 4 + c];
        }
        if (!k) continue;
        // (the block's mean, snapped again to each channel's step)
        const v = [snap(sum[0] / k / 255, 21), snap(sum[1] / k / 255, 21), snap(sum[2] / k / 255, 32), snap(sum[3] / k / 255, 17)];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          if (x + dx >= cell || y + dy >= cell) continue;
          const t = (y0 + y + dy) * size + x0 + x + dx;
          blocks[t] = 1;
          normal.set(v, t * 4);
        }
      }
      dilate(colour, filled, size, x0, y0, cell, [0, 1, 2]);
      dilate(normal, blocks, size, x0, y0, cell, [0, 1, 2, 3]);
      st.covered += covered;
  };
  const result = (): ImpostorBake => ({
    frames: n, size, cell, colour, normal, rects, centre: [c.x, c.y, c.z], radius,
    min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]], reach: Math.sqrt(reach2),
    coverage: st.covered / (n * n * cell * cell),
  });
  return { ...st, aim, pack, result };
}

// (the frames' loop, shared by the two bakes: the plant drawn twice from every direction, read back, packed)
function bakeFrames(renderer: THREE.WebGLRenderer, options: Omit<ImpostorOptions, 'geometry' | 'bark'>, b: { min: ArrayLike<number>; max: ArrayLike<number> }, points: Float32Array[],
  make: (depth: { value: THREE.Vector2 }) => { plants: THREE.Object3D[]; scene: THREE.Scene; dispose(): void }): ImpostorBake {
  const f = framesSetup(options, b, points), { n, px, depth, camera } = f;
  const { plants, scene, dispose } = make(depth);

  const float = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLRenderTarget(px, px, { type: float ? THREE.FloatType : THREE.UnsignedByteType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const read = float ? new Float32Array(px * px * 4) : new Uint8Array(px * px * 4);
  const scale = float ? 1 : 1 / 255;
  const pixels: [Float32Array | Uint8Array, Float32Array | Uint8Array] = [read, read.slice()];

  // (the renderer's own state, put back after)
  const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = true;
  renderer.shadowMap.enabled = false;
  try {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      f.aim(i, j);
      for (let k = 0; k < 2; k++) {
        plants[0].visible = k === 0; plants[1].visible = k === 1;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, px, px, pixels[k]);
      }
      f.pack(i, j, pixels[0], pixels[1], scale);
    }
  } finally {
    renderer.setRenderTarget(was.target);
    renderer.setClearColor(was.clear, was.alpha);
    renderer.autoClear = was.auto;
    renderer.shadowMap.enabled = was.shadows;
    target.dispose();
    dispose();
  }
  return f.result();
}

/** The WebGPU loop (three.js's WebGPURenderer; read-backs are asynchronous there). The object's own materials draw,
 * their output swapped by the impostor bake hook (tsl/impostor.ts): every frame's colour pass first, then every
 * frame's normal pass, so each material is rebuilt twice rather than at every frame. Rows come back from the top;
 * they are turned to the WebGL order (from the bottom) before packing. The renderer's state is put back. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function bakeFramesAsync(renderer: any, options: Omit<ImpostorOptions, 'geometry' | 'bark'>, b: { min: ArrayLike<number>; max: ArrayLike<number> }, points: Float32Array[], root: THREE.Object3D): Promise<ImpostorBake> {
  const hook = gpuHooks.impostorBake;
  if (!hook) throw new Error('bakeImpostorAsync: no WebGPU bake hook (call registerWorldGPU first)');
  const f = framesSetup(options, b, points), { n, px, depth, camera } = f;
  const scene = new THREE.Scene();
  scene.add(root);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const target = new THREE.RenderTarget(px, px, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const reads: Float32Array[][] = [[], []];
  const flip = (data: Float32Array) => {
    const out = new Float32Array(px * px * 4), row = px * 4;
    for (let y = 0; y < px; y++) out.set(data.subarray((px - 1 - y) * row, (px - y) * row), y * row);
    return out;
  };
  const { screenOutput } = gpuHooks.screenOutput?.() ?? { screenOutput: null };
  // (T-1130: the bake's state (its target, a clear to nothing, no shadows, the screen output off) set round each draw
  // only and put back before the read-back is awaited: held across the waits, a page's own frames in between were
  // drawn into the bake's target, linear, and built their materials with the shadow map off)
  const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
  const put = () => {
    if (screenOutput) screenOutput.value = 1;
    renderer.setRenderTarget(was.target);
    renderer.setClearColor(was.clear, was.alpha);
    renderer.autoClear = was.auto;
    renderer.shadowMap.enabled = was.shadows;
  };
  try {
    for (let k = 0; k < 2; k++) {
      const undo = [...new Set(meshes.flatMap((m) => [m.material].flat()))].map((mat) => hook(mat, k ? 'normal' : 'albedo', depth, meshes.find((m) => [m.material].flat().includes(mat))!.geometry) as () => void);
      f.rects.length = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        f.aim(i, j);
        renderer.setClearColor(0x000000, 0);
        renderer.autoClear = true;
        renderer.shadowMap.enabled = false;
        if (screenOutput) screenOutput.value = 0;
        renderer.setRenderTarget(target);
        try { renderer.render(scene, camera); } finally { put(); }
        reads[k].push(flip(await renderer.readRenderTargetPixelsAsync(target, 0, 0, px, px) as Float32Array));
      }
      for (const u of undo) u();
    }
    for (let j = 0, t = 0; j < n; j++) for (let i = 0; i < n; i++, t++) f.pack(i, j, reads[0][t], reads[1][t], 1);
  } finally {
    put();
    target.dispose();
    scene.remove(root);
  }
  return f.result();
}

// ---- the runtime: one quad, the frames picked in the vertex shader, blended and lit in the fragment shader ----

/** The GLSL shared by both stages: the hemi-octahedral mapping and a frame's basis (as octa.ts). */
export const impostorCommon = /* glsl */ `
uniform vec3 uImpCentre;
uniform float uImpRadius;
uniform float uImpN;      // frames across
uniform float uImpCell;   // one frame's width in texture coordinates
uniform float uImpTexel;  // half a texel, in a frame's own 0..1
uniform vec4 uImpRect[IMP_FRAMES]; // each frame's crop: centre and half size in the sphere's -1..1 (octa.ts frameRect)
varying vec4 vImpUvA;     // where the view ray meets frames A and B, each -1..1 across the frame
varying vec2 vImpUvB;     // ... and frame C
varying vec3 vImpW;       // the three frames' weights
varying vec3 vImpF;       // the three frames' numbers, i + j * N
varying vec3 vImpV;       // the view direction in the plant's space (the same over the quad)
vec2 impEnc(vec3 d) { d.y = max(d.y, 0.0); d /= max(abs(d.x) + d.y + abs(d.z), 1e-6); return vec2(d.x + d.z, d.z - d.x); }
vec3 impDec(vec2 e) { vec3 p = vec3((e.x - e.y) * 0.5, 0.0, (e.x + e.y) * 0.5); p.y = max(0.0, 1.0 - abs(p.x) - abs(p.z)); return normalize(p); }
vec2 impIJ(float f) { float j = floor((f + 0.5) / uImpN); return vec2(f - j * uImpN, j); }
vec3 impDir(vec2 ij) { return impDec(ij * (2.0 / (uImpN - 1.0)) - 1.0); }
void impBasis(vec3 d, out vec3 r, out vec3 u) {
  r = vec3(d.z, 0.0, -d.x);
  float l = length(r);
  r = l < 1e-4 ? vec3(1.0, 0.0, 0.0) : r / l;
  u = cross(d, r);
}
// (a point of frame f's -1..1 inside its crop, 0..1 (octa.ts cropUv); its texture coordinates; whether it is inside)
vec2 impLocal(float f, vec2 q) { vec4 r = uImpRect[int(f + 0.5)]; return (q - r.xy) / r.zw * 0.5 + 0.5; }
vec2 impUv(float f, vec2 q) { return (impIJ(f) + clamp(impLocal(f, q), vec2(uImpTexel), vec2(1.0 - uImpTexel))) * uImpCell; }
float impInside(float f, vec2 q) { vec2 l = impLocal(f, q); return step(0.0, l.x) * step(l.x, 1.0) * step(0.0, l.y) * step(l.y, 1.0); }
`;

/** The vertex part: in place of `#include <begin_vertex>`. The quad's corner (attribute impCorner, ±1) is put facing
 * the eye in the plant's own space; the frames round the view are chosen; then the whole quad sways with the wind,
 * sheared by height (the wind's main bend and push, as the plant's own trunk leans). */
export const impostorVertex = /* glsl */ `
#ifdef USE_INSTANCING
  mat4 impModel = modelMatrix * instanceMatrix;
#else
  mat4 impModel = modelMatrix;
#endif
  vec3 impEye = (inverse(impModel) * vec4(cameraPosition, 1.0)).xyz - uImpCentre;
  vec3 impV = length(impEye) < 1e-5 ? vec3(0.0, 0.0, 1.0) : normalize(impEye);
  vec3 impR, impU;
  impBasis(impV, impR, impU);
  vec3 transformed = uImpCentre + (impR * impCorner.x + impU * impCorner.y) * uImpRadius;
  vec2 impG = (impEnc(impV) * 0.5 + 0.5) * (uImpN - 1.0);
#ifdef IMP_NEAREST
  vec2 impA = clamp(floor(impG + 0.5), 0.0, uImpN - 1.0), impB = impA, impC = impA;
  vImpW = vec3(1.0, 0.0, 0.0);
#else
  vec2 impCell = clamp(floor(impG), 0.0, uImpN - 2.0), impFr = clamp(impG - impCell, 0.0, 1.0);
  bool impLow = impFr.x + impFr.y < 1.0;
  vec2 impA = impLow ? impCell : impCell + 1.0, impB = impCell + vec2(1.0, 0.0), impC = impCell + vec2(0.0, 1.0);
  vImpW = impLow ? vec3(1.0 - impFr.x - impFr.y, impFr) : vec3(impFr.x + impFr.y - 1.0, 1.0 - impFr.y, 1.0 - impFr.x);
#endif
  vImpF = vec3(impA.x + impA.y * uImpN, impB.x + impB.y * uImpN, impC.x + impC.y * uImpN);
  vImpV = impV;
  {
    // where the line through the point along the view meets each frame's plane, in that frame's -1..1
    vec3 q = transformed - uImpCentre, fr, fu;
    vec3 fa = impDir(impA), fb = impDir(impB), fc = impDir(impC);
    vec3 qa = q - impV * dot(q, fa) / max(dot(impV, fa), 0.05);
    vec3 qb = q - impV * dot(q, fb) / max(dot(impV, fb), 0.05);
    vec3 qc = q - impV * dot(q, fc) / max(dot(impV, fc), 0.05);
    impBasis(fa, fr, fu); vImpUvA.xy = vec2(dot(qa, fr), dot(qa, fu)) / uImpRadius;
    impBasis(fb, fr, fu); vImpUvA.zw = vec2(dot(qb, fr), dot(qb, fu)) / uImpRadius;
    impBasis(fc, fr, fu); vImpUvB = vec2(dot(qc, fr), dot(qc, fu)) / uImpRadius;
  }
#ifdef IMP_LIT
  mat3 impToView = mat3(viewMatrix * impModel);
  vImpM0 = impToView[0]; vImpM1 = impToView[1]; vImpM2 = impToView[2];
#endif
  {
    float impH = clamp(transformed.y / max(uHeight, 1e-3), 0.0, 1.0), impPh = fwPhase();
    vec2 impLean = fwLocal(uBend) * (1.0 + 0.3 * sin(uTime * 1.3 + impPh * 6.2832) * step(0.001, impPh)) + fwLocal(uPush);
    transformed.xz += impLean * impH * impH * uHeight;
  }
`;

/** Two steps of parallax per frame (after Kaneko et al., "Detailed Shape Representation with Parallax Mapping",
 * 2001, as Brucks applies it to impostor frames): the frame's depth where the view ray met its plane says how far in
 * front of or behind the plane the surface is, and the lookup slides along the view by that much, so the three
 * frames' pictures of a branch far from the middle land closer together instead of showing it three times. */
const impostorShift = /* glsl */ `
vec2 impShift(float f, vec2 q) {
  vec3 d = impDir(impIJ(f)), r, u;
  impBasis(d, r, u);
  vec2 dir = vec2(dot(vImpV, r), dot(vImpV, u)) / max(dot(vImpV, d), 0.05);
  // (two steps: the depth where the first step landed is nearer the surface the ray really meets)
  vec2 p = q + dir * (1.0 - 2.0 * texture2D(uImpNormal, impUv(f, q)).b);
  return q + dir * (1.0 - 2.0 * texture2D(uImpNormal, impUv(f, p)).b);
}
`

/** The three frames' colour and normal-atlas texels, blended by depth-aware weights (octa.ts depthWeights: the grid
 * weights sharpened, times coverage, a frame whose surface lies behind the nearest one's fading out), into `impCol`;
 * coverage by the sharpened grid weights alone, so the outline does not shift with depth. Also the leaf mask and
 * occlusion (impLeaf, impOcc) from the normal atlas's alpha. */
const impostorSample = /* glsl */ `
  vec2 impQ0 = impShift(vImpF.x, vImpUvA.xy), impQ1 = impShift(vImpF.y, vImpUvA.zw), impQ2 = impShift(vImpF.z, vImpUvB);
  vec4 impS0 = texture2D(uImpColour, impUv(vImpF.x, impQ0)); impS0.a *= impInside(vImpF.x, impQ0);
  vec4 impS1 = texture2D(uImpColour, impUv(vImpF.y, impQ1)); impS1.a *= impInside(vImpF.y, impQ1);
  vec4 impS2 = texture2D(uImpColour, impUv(vImpF.z, impQ2)); impS2.a *= impInside(vImpF.z, impQ2);
  vec4 impN0 = texture2D(uImpNormal, impUv(vImpF.x, impQ0)), impN1 = texture2D(uImpNormal, impUv(vImpF.y, impQ1)), impN2 = texture2D(uImpNormal, impUv(vImpF.z, impQ2));
  vec3 impA = vec3(impS0.a, impS1.a, impS2.a), impZ = vec3(impN0.b, impN1.b, impN2.b);
  vec3 impWg = vImpW * vImpW;
  impWg /= max(impWg.x + impWg.y + impWg.z, 1e-5);
  vec3 impZc = mix(vec3(2.0), impZ, step(vec3(1e-3), impA));
  float impZm = min(min(impZc.x, impZc.y), impZc.z);
  vec3 impWa = impWg * impA * exp2(-max(impZ - impZm, 0.0) * 25.0);
  vec3 impWn = impWa / max(impWa.x + impWa.y + impWa.z, 1e-5);
  float impAlpha = dot(impWg, impA);
  vec4 impCol = vec4(impS0.rgb * impWn.x + impS1.rgb * impWn.y + impS2.rgb * impWn.z, impAlpha);
  float impCode = impN0.a * impWn.x + impN1.a * impWn.y + impN2.a * impWn.z;
  impLeaf = smoothstep(0.42, 0.58, impCode);
  impOcc = clamp(impCode * 2.0 - impLeaf, 0.0, 1.0);
`;

/** The leaves' coverage rule: soft edges by alpha to coverage where the canvas is multisampled, else a cut at a half. */
const impostorAlphaTest = /* glsl */ `
#ifdef ALPHA_TO_COVERAGE
  if (diffuseColor.a < 0.02) discard;
#else
  if (diffuseColor.a < 0.5) discard;
#endif
`;

/** The normal: each frame's view-space normal (x, y stored, z rebuilt) turned into the plant's space by that frame's
 * basis, blended by the colour weights, then into the camera's view space. In place of three's normal maps chunk. */
const impostorNormal = /* glsl */ `
{
  vec3 impN = vec3(0.0), fr, fu, fd;
  vec2 x0 = impN0.xy * 2.0 - 1.0, x1 = impN1.xy * 2.0 - 1.0, x2 = impN2.xy * 2.0 - 1.0;
  vec3 e0 = vec3(x0, sqrt(max(0.0, 1.0 - dot(x0, x0)))), e1 = vec3(x1, sqrt(max(0.0, 1.0 - dot(x1, x1)))), e2 = vec3(x2, sqrt(max(0.0, 1.0 - dot(x2, x2))));
  fd = impDir(impIJ(vImpF.x)); impBasis(fd, fr, fu); impN += (fr * e0.x + fu * e0.y + fd * e0.z) * (impWn.x + 1e-3);
  fd = impDir(impIJ(vImpF.y)); impBasis(fd, fr, fu); impN += (fr * e1.x + fu * e1.y + fd * e1.z) * impWn.y;
  fd = impDir(impIJ(vImpF.z)); impBasis(fd, fr, fu); impN += (fr * e2.x + fu * e2.y + fd * e2.z) * impWn.z;
  vec3 impNv = mat3(vImpM0, vImpM1, vImpM2) * impN;
  normal = length(impNv) > 1e-5 ? normalize(impNv) : vec3(0.0, 0.0, 1.0);
}
`;

/** The direct light on the impostor: three's own, plus on leaf texels the leaves' wrapped diffuse and the light
 * through them (glsl/leaf.ts, after Habel, Kusternig and Wimmer, "Physically Based Real-Time Translucency for
 * Leaves", 2007, much simplified), so a backlit crown glows as the real one does. After lights_physical_pars. */
const impostorLight = /* glsl */ `
void RE_Direct_Imp(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float ndl = dot(geometryNormal, directLight.direction);
  float wrapped = max(0.0, (ndl + 0.4) / 1.4) - max(ndl, 0.0);
  float back = max(0.0, -ndl);
  float forward = pow(max(0.0, dot(geometryViewDir, -directLight.direction)), 4.0);
  float through = min(back * 0.4 + forward * (0.1 + 0.45 * back), 0.45);
  float open = clamp((impOcc - 0.3) / 0.7, 0.0, 1.0);
  reflectedLight.directDiffuse += impLeaf * directLight.color * (BRDF_Lambert(material.diffuseColor) * wrapped * 0.35 + material.diffuseColor * uImpTrans * open * open * through);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Imp
`;

/** The plant's occlusion, as its own materials take it (materials.ts occlusionFragment): before aomap_fragment. */
const impostorOcclusion = /* glsl */ `
{
  float ambient = mix(0.15, 1.0, impOcc * impOcc);
  reflectedLight.indirectDiffuse *= ambient;
  reflectedLight.indirectSpecular *= ambient;
  reflectedLight.directDiffuse *= mix(0.45, 1.0, impOcc);
  reflectedLight.directSpecular *= mix(0.2, 1.0, impOcc);
}
`;

const DEPTH_UNIFORMS = ['uTime', 'uWind', 'uWindDir', 'uBend', 'uPush'] as const;

/** The atlases as textures: colour sRGB with mipmaps, normal and depth linear. */
export function impostorTextures(bake: ImpostorBake): [THREE.DataTexture, THREE.DataTexture] {
  const make = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, bake.size, bake.size, THREE.RGBAFormat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  return [make(bake.colour, true), make(bake.normal, false)];
}

export interface ImpostorMaterialOptions {
  /** The nearest frame only (no blend): cheaper, as on the phone tier. Default false. */
  nearest?: boolean;
  /** Wind uniforms to sway with (a plant's own or a scene's species'); default a still set of its own. */
  wind?: WindUniforms;
  /** T-971: each corner's own ray from the eye in place of one view direction for the whole quad (see
   * perspectiveImpostor). Default false; the forest's impostor level (world.ts impostorLevel) turns it on. */
  perspective?: boolean;
  /** T-971: how the blended coverage is cut. 'half' (default): kept at 0.5 or more (alpha to coverage where the
   * material has it). 'hash': kept where it beats a threshold hashed from the main frame's texel (see impostorHashCut). */
  cut?: 'half' | 'hash';
}

/** T-971: the coverage cut by a hashed threshold. The three frames' coverages are blended by their weights, and where
 * the crown is sparse their leaves do not line up, so the blend sits under a half over much of the outer crown and a
 * cut at a half took it away: the impostor came out 10 to 25% short of the far form's covered pixels and its outline
 * pulled in. A threshold drawn at random per texel keeps each texel with a chance equal to its coverage, so the
 * covered area is kept on average and the edge stays hard (no sky mixed in, as alpha to coverage mixes it); the
 * threshold is fixed to the main frame's texel, not the pixel, so it does not crawl as the eye moves. After Wyman and
 * McGuire, "Hashed Alpha Testing", I3D 2017 (a threshold hashed from a stable coordinate in place of 0.5); the hash is
 * pcg2d from Jarzynski and Olano, "Hash Functions for GPU Rendering", JCGT 2020. Written for this project. */
const impostorHashCut = /* glsl */ `
{
  uvec2 impHv = uvec2(floor((impWg.x >= max(impWg.y, impWg.z) ? impUv(vImpF.x, impQ0) : impWg.y >= impWg.z ? impUv(vImpF.y, impQ1) : impUv(vImpF.z, impQ2)) / (2.0 * uImpTexel * uImpCell)));
  impHv = impHv * 1664525u + 1013904223u;
  impHv.x += impHv.y * 1664525u; impHv.y += impHv.x * 1664525u;
  impHv ^= impHv >> 16u;
  impHv.x += impHv.y * 1664525u; impHv.y += impHv.x * 1664525u;
  impHv ^= impHv >> 16u;
  if (diffuseColor.a <= mix(0.02, 0.98, float(impHv.x) * (1.0 / 4294967296.0))) discard;
}
`;

/** T-971: the impostor seen in perspective. The quad's frames are looked up along one direction, from the eye to the
 * plant's centre, for every pixel: a parallel projection. The real plant is seen in perspective: a leaf at depth
 * delta nearer the eye than the centre shows (D / (D - delta)) larger, so at 150 m a crown 14 m in radius has its
 * near leaves up to 5% further out than the parallel picture puts them, and since the outline of a sparse crown is
 * made by whichever leaves stand out furthest, the impostor came out about 4% shorter and narrower than the far form
 * it was baked from (T-963 measured 6 to 8% on the extreme pixels, which a stray twig decides; 4% on the span of the
 * middle 98% of covered pixels; 1% at 600 m, where the effect is a quarter). Here each corner carries its own ray to
 * the eye: the frame planes are met along it, and the parallax step (impShift) slides along it, so each pixel's
 * depth moves its lookup by its own ray's slant, which is the perspective (to first order in the slant; the frame
 * planes are within half a grid step of the quad's, so the error of interpolating the plane-to-plane map linearly is
 * small). The quad is grown by D / (D - r) so the magnified near side is not clipped at its edge. Ray-marched
 * impostor lookups along per-pixel rays are as in Brucks, "Octahedral Impostors", 2018 (its "true" parallax); written
 * for this project as text edits of the shaders below, so the default program is the same text as before. */
export function perspectiveImpostor(vertex: string): string {
  return vertex
    .replace('vec3 transformed = uImpCentre + (impR * impCorner.x + impU * impCorner.y) * uImpRadius;',
      'float impD = max(length(impEye), uImpRadius * 1.5);\n  vec3 transformed = uImpCentre + (impR * impCorner.x + impU * impCorner.y) * uImpRadius * impD / (impD - uImpRadius);\n  vec3 impRay = normalize(impEye + uImpCentre - transformed);')
    .replace('vImpV = impV;', 'vImpV = impRay;')
    .replace(/impV \* dot\(q, f([abc])\) \/ max\(dot\(impV, f[abc]\), 0\.05\)/g, 'impRay * dot(q, f$1) / max(dot(impRay, f$1), 0.05)');
}

function impostorUniforms(bake: ImpostorBake, colour: THREE.Texture, normal: THREE.Texture | null, wind: WindUniforms) {
  const height = Math.max(0.01, bake.max[1] - bake.min[1]);
  return {
    ...Object.fromEntries(DEPTH_UNIFORMS.map((k) => [k, wind[k]])),
    uHeight: { value: height },
    uImpColour: { value: colour }, uImpNormal: { value: normal },
    uImpCentre: { value: new THREE.Vector3(...bake.centre) }, uImpRadius: { value: bake.radius },
    uImpN: { value: bake.frames }, uImpCell: { value: bake.cell / bake.size }, uImpTexel: { value: 0.5 / bake.cell },
    uImpRect: { value: rectsOf(bake) },
    // (light through the leaves: the leaf shader's, as seen far off, where its pixels mix the lit and shaded sides)
    uImpTrans: { value: 0.6 },
  };
}

/** A bake's frame crops as the shader's vec4s (a bake from before crops: every frame whole). */
function rectsOf(bake: ImpostorBake) {
  return Array.from({ length: bake.frames * bake.frames }, (_, i) => (bake.rects?.length ? new THREE.Vector4().fromArray(bake.rects, i * 4) : new THREE.Vector4(0, 0, 1, 1)));
}

/** Puts a new bake of the same plant (the same frames: after its bark pack arrived, say) into impostor materials. */
export function refillImpostor(material: THREE.Material, bake: ImpostorBake) {
  const u = material.userData.wind as ReturnType<typeof impostorUniforms>;
  const [colour, normal] = impostorTextures(bake);
  u.uImpColour.value.dispose(); u.uImpNormal.value?.dispose();
  u.uImpColour.value = colour; u.uImpNormal.value = normal;
  u.uImpRect.value = rectsOf(bake);
  gpuHooks.impostorRefill?.(material, colour, normal, u.uImpRect.value);
}

const framesDef = (bake: ImpostorBake) => `#define IMP_FRAMES ${bake.frames * bake.frames}\n`;
const vertexPars = `${windPars}\nattribute vec2 impCorner;\nuniform sampler2D uImpColour;\n${impostorCommon}`;
const fragmentPars = `uniform sampler2D uImpColour;\nuniform sampler2D uImpNormal;\nuniform float uImpTrans;\nfloat impLeaf = 0.0;\nfloat impOcc = 1.0;\n${impostorCommon}\n${impostorShift}`;

/** The impostor's material: three's standard material (so it takes the scene's lights, shadows and fog), its colour,
 * coverage and normal from the atlases, leaf texels lit as leaves (translucent) and every texel occluded as the plant
 * is. Plus the matching shadow-pass material. */
export function createImpostorMaterials(bake: ImpostorBake, textures = impostorTextures(bake), options: ImpostorMaterialOptions = {}) {
  const wind = options.wind ?? createWindUniforms();
  const own = impostorUniforms(bake, textures[0], textures[1], wind);
  // (under WebGPU: the node material of tsl/impostor.ts, with the same uniform objects; no depth material)
  if (gpuHooks.impostorMaterials) return gpuHooks.impostorMaterials(bake, textures, options, own) as { material: THREE.Material; depth: THREE.Material; textures: typeof textures };
  const nearest = options.nearest ? '#define IMP_NEAREST\n' : '';
  // (T-971: the perspective variant's vertex text; the default is impostorVertex as it was)
  const persp = options.perspective ? perspectiveImpostor(impostorVertex) : impostorVertex;
  const pkey = (options.perspective ? '-persp1' : '') + (options.cut === 'hash' ? '-hash1' : '');
  const defs = framesDef(bake);
  // (shadowSide: three draws the back faces of a front-sided material into the shadow map; the quad has only a front)
  const material = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, alphaTest: 0.5, side: THREE.FrontSide, shadowSide: THREE.DoubleSide });
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${defs}${nearest}#define IMP_LIT\n${vertexPars}\nvarying vec3 vImpM0;\nvarying vec3 vImpM1;\nvarying vec3 vImpM2;`)
      .replace('#include <begin_vertex>', persp);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${defs}${fragmentPars}\nvarying vec3 vImpM0;\nvarying vec3 vImpM1;\nvarying vec3 vImpM2;`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${impostorLight}`)
      .replace('#include <map_fragment>', `${impostorSample}\n  diffuseColor *= impCol;`)
      .replace('#include <alphatest_fragment>', options.cut === 'hash' ? impostorHashCut : impostorAlphaTest)
      .replace('#include <normal_fragment_maps>', impostorNormal)
      .replace('#include <aomap_fragment>', `${impostorOcclusion}\n#include <aomap_fragment>`);
  };
  material.customProgramCacheKey = () => `foliage-impostor-m2-${bake.frames}${nearest ? '-near' : ''}${pkey}`;
  material.userData.wind = own;
  // (the shadow pass: the same quad, facing the light, so the frames from the light's side are what cast)
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${defs}#define IMP_NEAREST\n${vertexPars}`)
      .replace('#include <begin_vertex>', persp);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${defs}${fragmentPars}`)
      .replace('#include <alphatest_fragment>', `${impostorSample}\n  if (impCol.a < 0.5) discard;`);
  };
  depth.customProgramCacheKey = () => `foliage-impostor-depth-m2-${bake.frames}${pkey}`;
  return { material, depth, textures };
}

/** The quad: four corners (impCorner ±1). Its positions only give it a box like the plant's, for fitting and culling;
 * the shader puts the corners where they belong. */
export function impostorGeometry(bake: ImpostorBake): THREE.BufferGeometry {
  // (four points with the plant's height and its reach from the trunk: what the stage measures to fit a plant)
  const y0 = bake.min[1], y1 = bake.max[1], r = bake.reach;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-r, y0, 0, r, y0, 0, 0, y1, r, 0, y1, -r]), 3));
  g.setAttribute('impCorner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...bake.centre), bake.radius * 1.2);
  g.computeBoundingBox();
  return g;
}

/** A plant's impostor as one mesh (2 triangles, one draw call), swaying in its own wind; the stage can push it. */
export class ImpostorMesh extends THREE.Mesh {
  readonly bake: ImpostorBake;
  readonly wind: WindUniforms;
  readonly stiffness: number;
  private readonly motion: { sway: number; stiffness: number };
  constructor(bake: ImpostorBake, recipe: Recipe, options: ImpostorMaterialOptions = {}) {
    const wind = options.wind ?? createWindUniforms();
    const { material, depth } = createImpostorMaterials(bake, impostorTextures(bake), { ...options, wind });
    super(impostorGeometry(bake), material);
    this.name = 'impostor';
    this.bake = bake;
    this.wind = wind;
    this.motion = recipe.motion;
    this.stiffness = recipe.motion.stiffness;
    this.customDepthMaterial = depth;
    this.castShadow = this.receiveShadow = true;
    this.frustumCulled = false;
  }
  /** Sets the wind clock (seconds) and strength (0..1). */
  update(time: number, strength: number) { updateWind(this.wind, time, strength, this.motion); }
  /** The pointer's push, world x, z (in heights at the top): brought into the quad's own frame. */
  setPush(x: number, z: number) {
    const q = this.getWorldQuaternion(new THREE.Quaternion()).invert(), v = new THREE.Vector3(x, 0, z).applyQuaternion(q);
    this.wind.uPush.value.set(v.x, v.z);
  }
  dispose() {
    const u = (this.material as THREE.Material).userData.wind as ReturnType<typeof impostorUniforms>;
    u.uImpColour.value.dispose(); u.uImpNormal.value?.dispose();
    this.customDepthMaterial?.dispose();
    disposeObject(this);
  }
}

// ---- levels of detail: full → 0.4 → 0.1 → impostor, with a short dithered cross-fade ----

/** A screen-door dither (a 4 × 4 Bayer matrix, Bayer, "An optimum method for two-level rendition of continuous-tone
 * pictures", 1973): a level keeps the pixels whose threshold falls in [uFade.x, uFade.y), so a level fading out and
 * the next fading in keep exactly complementary pixels and the pair never shows a gap or a double. */
const bayerFn = /* glsl */ `
float impBayer(vec2 p) {
  vec2 a = mod(floor(p), 4.0);
  vec2 b = mod(floor(p * 0.5), 2.0);
  vec2 c = mod(a, 2.0);
  // (the 4 × 4 matrix built from the 2 × 2 one: 4 · inner + outer, over 16)
  float inner = 2.0 * c.x + 3.0 * c.y - 4.0 * c.x * c.y;
  float outer = 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y;
  return (4.0 * inner + outer + 0.5) / 16.0;
}
`;

const ditherPars = `uniform vec2 uFade;\n${bayerFn}`;

/** Lets a material fade by dither (adds `uFade` to it; [0, 2) shows all). Its own look is unchanged. */
export function addDitherFade(m: THREE.Material, fade: { value: THREE.Vector2 }) {
  if (gpuHooks.ditherFade) { gpuHooks.ditherFade(m, fade); return; }
  const before = m.onBeforeCompile.bind(m), key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (s, r) => {
    before(s, r);
    s.uniforms.uFade = fade;
    s.fragmentShader = s.fragmentShader.replace('void main() {', `${ditherPars}\nvoid main() {\n  { float fwD = impBayer(gl_FragCoord.xy); if (fwD < uFade.x || fwD >= uFade.y) discard; }`);
  };
  m.customProgramCacheKey = () => `${key()}-fade`;
  m.needsUpdate = true;
}

export interface LodOptions {
  /** Where each level takes over, metres from the camera (scaled by the plant's world scale): one a level, the first
   * 0. Default, by the plant's height h: [0, 4h, 10h, 22h] (the last for the impostor). */
  distances?: number[];
  /** The detail of each mesh level (default [1, 0.4, 0.1]). */
  details?: number[];
  /** A renderer to bake the impostor with, or a bake already made; neither: no impostor level. */
  renderer?: THREE.WebGLRenderer;
  impostor?: ImpostorBake;
  /** The cross-fade's length as a share of the distance it happens at (default 0.08). */
  fade?: number;
  impostorOptions?: ImpostorOptions & ImpostorMaterialOptions;
  /** The plant's loaded bark pack, worn by every mesh level and baked into the impostor. */
  bark?: BarkTextures | null;
}

interface Level { object: THREE.Object3D & { update(t: number, s: number): void }; distance: number; fade: { value: THREE.Vector2 } }

/** A plant at several levels of detail, like THREE.LOD (three calls its update(camera) as it draws), the levels'
 * materials fading into one another by dither over a short band of distance instead of popping. */
export class LodPlant extends THREE.Object3D { // (not a Group: three skips the LOD hook on groups)
  readonly isLOD = true;
  autoUpdate = true;
  readonly levels: Level[] = [];
  readonly stiffness: number;
  /** The level now drawn (the lower one while two fade). */
  current = 0;
  private readonly band: number;
  private readonly _p = new THREE.Vector3();
  private readonly _c = new THREE.Vector3();

  constructor(input: Recipe, options: LodOptions = {}) {
    super();
    const recipe = normalise(input);
    this.name = recipe.name;
    this.stiffness = recipe.motion.stiffness;
    this.band = options.fade ?? 0.08;
    const details = options.details ?? [1, 0.4, 0.1];
    const grown = details.map((d) => grow({ ...recipe, detail: d }));
    const h = Math.max(0.05, grown[0].bounds.max[1] - grown[0].bounds.min[1]);
    const bake = options.impostor ?? (options.renderer ? bakeImpostor(options.renderer, recipe, { bark: options.bark, ...options.impostorOptions, geometry: grown[0] }) : null);
    const distances = options.distances ?? [0, 4 * h, 10 * h, 22 * h];
    const objects: Level['object'][] = grown.map((g) => createPlant(g, recipe, { bark: options.bark }));
    if (bake) objects.push(new ImpostorMesh(bake, recipe, options.impostorOptions));
    objects.forEach((object, i) => {
      const fade = { value: new THREE.Vector2(0, 2) };
      object.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) for (const x of [m].flat()) addDitherFade(x, fade); });
      object.visible = i === 0;
      this.levels.push({ object, distance: distances[i] ?? Infinity, fade });
      this.add(object);
    });
  }

  /** As THREE.LOD: given a camera, shows the level for its distance (two, dithered, inside a fade band). Given a
   * time (seconds) and a wind strength, sets every level's wind, as a Plant's update does. */
  update(camera: THREE.Camera | number, strength = 0) {
    if (typeof camera === 'number') { for (const l of this.levels) l.object.update(camera, strength); return; }
    // (WebGPU's shadow pass gathers the scene again through each light's shadow camera, after the eye's, and so calls
    // this with it: the levels stay those chosen for the eye. WebGL's shadow pass does not call it)
    if (isShadowCamera(this, camera)) return;
    this._c.setFromMatrixPosition(camera.matrixWorld);
    this._p.setFromMatrixPosition(this.matrixWorld);
    const scale = this.getWorldScale(new THREE.Vector3()).x || 1;
    const d = this._c.distanceTo(this._p) / scale;
    let k = 0;
    while (k + 1 < this.levels.length && d >= this.levels[k + 1].distance) k++;
    this.current = k;
    for (const [i, l] of this.levels.entries()) { l.object.visible = i === k; l.fade.value.set(0, 2); }
    // (inside the band before the next level: this one keeps the pixels under 1 - t, the next the rest)
    const next = this.levels[k + 1];
    if (next) {
      const w = next.distance * this.band, t = (d - (next.distance - w)) / w;
      if (t > 0) {
        this.levels[k].fade.value.set(0, 1 - t);
        next.fade.value.set(1 - t, 2);
        next.object.visible = true;
      }
    }
  }

  setPush(x: number, z: number) { for (const l of this.levels) (l.object as unknown as { setPush?(x: number, z: number): void }).setPush?.(x, z); }

  dispose() { for (const l of this.levels) (l.object as unknown as { dispose(): void }).dispose(); }
}

/** A plant with levels of detail and, given a renderer (or a bake), an impostor as the last. See LodPlant. */
export function createLodPlant(recipe: Recipe, options?: LodOptions): LodPlant {
  return new LodPlant(recipe, options);
}

// ---- scenes: far trees and bushes as instanced impostors ----

export interface SceneImpostorOptions {
  /** Plants farther than this from the camera (metres, in the scene's own frame) are drawn as impostors. A function
   * is asked each frame with the camera's place in the scene's frame, so the cut can follow the camera: a scene seen
   * whole through a long lens has all its plants at nearly one distance, and a fixed cut would swap them all at once. */
  beyond: number | ((eye: THREE.Vector3) => number);
  /** The cross-fade's width, a share of `beyond` (default 0.05): between beyond·(1 − band) and beyond a plant is
   * drawn both ways (all on the near side, so the scene never draws more mesh triangles than a plain swap would), each keeping complementary pixels of a screen-door dither. */
  band?: number;
  /** Nearest frame only (the phone tier). */
  nearest?: boolean;
  /** Bakes wait for this (the scene's bark packs on their way, say), so a plant is not baked twice. */
  after?: Promise<unknown>;
  /** Frames and atlas size for each bake (default IMPOSTOR_SIZES.default). */
  frames?: number;
  size?: number;
  /** T-963: instanced meshes to take in besides the tagged ones, each set with the object to bake its impostor from
   * (drawn, not grown: bakeObjectImpostor) and the wind its impostor sways in. The meshes of one set list the same
   * instances in the same order. */
  register?: { meshes: THREE.InstancedMesh[]; object: THREE.Object3D; wind?: WindUniforms }[];
}

/** Lets an instanced material keep only its share of a cross-fade, read per instance from the float attribute
 * `impFade` (the dither threshold it cuts at): the near meshes keep the pixels under it, the impostor the rest, so
 * the two never leave a gap or draw a pixel twice. Returns a function that takes the patch off again. */
function addInstanceFade(m: THREE.Material, far: boolean) {
  if (gpuHooks.impostorFade) return gpuHooks.impostorFade(m, far) as () => void;
  const before = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    s.vertexShader = s.vertexShader.replace('void main() {', 'attribute float impFade;\nvarying float vImpFade;\nvoid main() {\n  vImpFade = impFade;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', `${bayerFn}\nvarying float vImpFade;\nvoid main() {\n  if (impBayer(gl_FragCoord.xy) ${far ? '<' : '>='} vImpFade) discard;`);
  };
  m.customProgramCacheKey = () => `${key.call(m)}-ifade${far ? 1 : 0}`;
  m.needsUpdate = true;
  return () => { m.onBeforeCompile = before; m.customProgramCacheKey = key; m.needsUpdate = true; };
}

/** Cameras already found to be, or not to be, a light's shadow camera (a camera does not change between the two). */
const shadowCameras = new WeakMap<THREE.Camera, boolean>();
/** shadowCamera, looked up once per camera. */
function isShadowCamera(group: THREE.Object3D, camera: THREE.Camera) {
  let v = shadowCameras.get(camera);
  if (v === undefined) shadowCameras.set(camera, (v = shadowCamera(group, camera)));
  return v;
}

/** Whether `camera` is the shadow camera of a light in the scene `group` stands in. */
function shadowCamera(group: THREE.Object3D, camera: THREE.Camera) {
  let root = group, found = false;
  while (root.parent) root = root.parent;
  root.traverse((o) => { if ((o as THREE.DirectionalLight).shadow?.camera === camera) found = true; });
  return found;
}

/** Turns a scene's far trees and bushes into impostors: each grown tree or bush gets one baked impostor (wearing its
 * bark pack, rebaked when a pack arrives through Scene.setBark) drawn as one InstancedMesh (one draw call for all its
 * far copies), and each frame its instances are shared out between the full meshes and the impostor by distance
 * from the camera, cross-fading by dither over a short band with a little hysteresis (octa.ts fadeStep). Returns a
 * function that undoes it. The scene's stats follow what is drawn.
 *
 * Bakes are lazy: a plant is baked only once the camera first stands far enough for one of its copies to need the
 * impostor, one plant a frame after the frame that asked, its shaders compiled first without holding the page; until
 * then its copies stay full meshes, which look the same from there. `ready()` on the returned function resolves once
 * no bake is waiting, so a still screenshot can wait for the settled scene. */
export function addImpostors(group: Scene | THREE.Object3D, renderer: THREE.WebGLRenderer, options: SceneImpostorOptions): (() => void) & { ready(): Promise<void> } {
  // (T-963: any group; a Scene's stats, bark packs and bark events are followed when it has them)
  const scene = group as Scene, plainGroup = !(scene as Partial<Scene>).stats;
  if (plainGroup) Object.assign(scene, { stats: { triangles: 0, calls: 0, impostors: 0 }, barkOf: () => null });
  type Grown = [Recipe, PlantGeometry, WindUniforms];
  const groups = new Map<PlantGeometry, { grown: Grown; meshes: THREE.InstancedMesh[] }>();
  for (const o of scene.children) {
    const g = o.userData.grown as Grown | undefined;
    if (!g || !(o as THREE.InstancedMesh).isInstancedMesh || (g[0].kind !== 'tree' && g[0].kind !== 'bush')) continue;
    let e = groups.get(g[1]);
    if (!e) groups.set(g[1], (e = { grown: g, meshes: [] }));
    e.meshes.push(o as THREE.InstancedMesh);
  }
  type Entry = {
    recipe: Recipe; geometry: PlantGeometry; wind: WindUniforms; meshes: THREE.InstancedMesh[]; imp: THREE.InstancedMesh | null; all: Float32Array; at: Float32Array;
    tris: number; key: string; steps: (number | undefined)[]; nearFade: THREE.InstancedBufferAttribute; farFade: THREE.InstancedBufferAttribute;
    unpatch: Map<THREE.Material, () => void>; queued: boolean; object?: THREE.Object3D;
  };
  const entries: Entry[] = [];
  const patch = (e: Entry) => {
    for (const m of e.meshes) {
      const mat = m.material as THREE.Material;
      if (!e.unpatch.has(mat)) e.unpatch.set(mat, addInstanceFade(mat, false));
    }
  };
  const sets: { grown: Grown; meshes: THREE.InstancedMesh[]; object?: THREE.Object3D }[] = [...groups.values()];
  for (const r of options.register ?? []) sets.push({ grown: [null as unknown as Recipe, null as unknown as PlantGeometry, r.wind ?? createWindUniforms()], meshes: r.meshes, object: r.object });
  for (const { grown: [recipe, geometry, wind], meshes, object } of sets) {
    const count = meshes[0].count;
    // (padded to whole vec4s: under WebGPU the fade is read as a uniform buffer of vec4s, tsl/impostor.ts)
    const padded = Math.ceil(Math.max(1, count) / 4) * 4;
    const farFade = new THREE.InstancedBufferAttribute(new Float32Array(padded), 1), nearFade = new THREE.InstancedBufferAttribute(new Float32Array(padded).fill(2), 1);
    const all = meshes[0].instanceMatrix.array.slice() as Float32Array;
    const at = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) at.set([all[i * 16 + 12], all[i * 16 + 13], all[i * 16 + 14]], i * 3);
    const tris = meshes.reduce((s, m) => s + (m.geometry.index ? m.geometry.index.count / 3 : 0), 0);
    // (one fade attribute shared by every part of the near meshes: they list the same instances in the same order)
    for (const m of meshes) m.geometry.setAttribute('impFade', nearFade);
    const e: Entry = { recipe, geometry, wind, meshes, imp: null, all, at, tris, key: '', steps: new Array(count), nearFade, farFade, unpatch: new Map(), queued: false, ...(object ? { object } : {}) };
    patch(e);
    entries.push(e);
  }
  // (one plant's bake, its shaders compiled beforehand; a first bake makes its InstancedMesh, a later one refills it)
  let live = true;
  const build = async (e: Entry) => {
    let b: ImpostorBake;
    // (WebGPU: the asynchronous bakes, without the warm-up, which is WebGL's)
    if ((renderer as unknown as { isWebGPURenderer?: boolean }).isWebGPURenderer) {
      b = e.object ? await bakeObjectImpostorAsync(renderer, e.object, { frames: options.frames, size: options.size, supersample: 1 })
        : await bakeImpostorAsync(renderer, e.recipe, { geometry: e.geometry, frames: options.frames, size: options.size, supersample: 1, bark: scene.barkOf(e.recipe) });
      if (!live) return;
    } else if (e.object) b = bakeObjectImpostor(renderer, e.object, { frames: options.frames, size: options.size, supersample: 1 });
    else {
      const bark = scene.barkOf(e.recipe), free = await warmBake(renderer, e.recipe, e.geometry, bark);
      if (!live) return free();
      b = bakeImpostor(renderer, e.recipe, { geometry: e.geometry, frames: options.frames, size: options.size, supersample: 1, bark });
      free();
    }
    if (e.imp) return refillImpostor(e.imp.material as THREE.Material, b);
    const { material, depth } = createImpostorMaterials(b, impostorTextures(b), { wind: e.wind, nearest: options.nearest });
    const geo = impostorGeometry(b);
    geo.setAttribute('impFade', e.farFade);
    const imp = e.imp = new THREE.InstancedMesh(geo, material, e.at.length / 3);
    imp.name = 'impostor';
    imp.customDepthMaterial = depth;
    imp.castShadow = e.meshes[0].castShadow;
    imp.receiveShadow = true;
    imp.frustumCulled = false;
    imp.count = 0;
    // (soft edges on a multisampled canvas, as the stage gives what it is handed)
    const gpu = (renderer as unknown as { isWebGPURenderer?: boolean; samples?: number });
    if (gpu.isWebGPURenderer) material.alphaToCoverage = (gpu.samples ?? 0) > 0;
    else { const gl = renderer.getContext(); material.alphaToCoverage = gl.getParameter(gl.SAMPLES) > 0; }
    addInstanceFade(material, true);
    // (its shaders compiled off the page too, under the lights of the stage the scene stands on)
    let root: THREE.Object3D = scene;
    while (root.parent) root = root.parent;
    await renderer.compileAsync(imp, new THREE.PerspectiveCamera(), root as THREE.Scene);
    if (live) scene.add(imp);
  };
  // (the waiting bakes, one a frame, each after a frame has been drawn)
  const queue: Entry[] = [];
  let busy: Promise<void> | null = null;
  const nextFrame = () => new Promise<void>((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 16)));
  const ask = (e: Entry) => {
    if (e.queued) return;
    e.queued = true;
    queue.push(e);
    busy ??= (async () => {
      await options.after?.catch(() => {});
      for (let e: Entry | undefined; live && (e = queue.shift());) {
        // (a scene taken off the stage meanwhile is not baked for: a frame drawn of it later asks again)
        await nextFrame(); e.queued = false; if (live && (scene.parent || plainGroup)) await build(e);
      }
      busy = null;
    })();
  };
  // (a bark pack arriving: setBark gave the plants new bark materials; fade them too, and rebake those impostors)
  const onBark = (ev: { packs?: Record<string, unknown> }) => {
    for (const e of entries) {
      patch(e);
      const name = e.recipe?.surface.barkPack;
      if (e.imp && name && ev.packs && name in ev.packs) ask(e);
    }
  };
  scene.addEventListener('bark' as never, onBark as never);
  const baseTris = scene.stats.triangles - entries.reduce((s, e) => s + e.tris * e.meshes[0].count, 0);
  const baseCalls = scene.stats.calls;
  // The chooser: three calls an LOD's update(camera) while it gathers what to draw, before any of it is drawn; it is
  // the scene's first child, so the counts are set before the meshes are gathered.
  const eye = new THREE.Vector3(), inv = new THREE.Matrix4();
  const chooser = Object.assign(new THREE.Object3D(), {
    isLOD: true, autoUpdate: true,
    update(camera: THREE.Camera) {
      // (WebGPU's shadow pass gathers the scene again through each light's shadow camera, calling this with it: the
      // shares stay those chosen for the eye. WebGL's shadow pass does not call it)
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera && shadowCamera(scene, camera)) return;
      inv.copy(scene.matrixWorld).invert();
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
      const beyond = typeof options.beyond === 'number' ? options.beyond : options.beyond(eye), band = Math.max(1e-3, (options.band ?? 0.05) * beyond);
      let tris = baseTris, calls = baseCalls, impostors = 0;
      for (const e of entries) {
        const n = e.at.length / 3, dist = (i: number) => Math.hypot(e.at[i * 3] - eye.x, e.at[i * 3 + 1] - eye.y, e.at[i * 3 + 2] - eye.z);
        // (not baked yet: all its copies full meshes, and a bake asked for once one stands in the band or beyond)
        if (!e.imp) {
          for (let i = 0; i < n && !e.queued; i++) if (dist(i) > beyond - band) ask(e);
          tris += e.tris * n;
          continue;
        }
        let near = 0, far = 0, key = '';
        const full = e.meshes[0].instanceMatrix.array as Float32Array, imp = e.imp.instanceMatrix.array as Float32Array;
        const nf = e.nearFade.array as Float32Array, ff = e.farFade.array as Float32Array;
        for (let i = 0; i < n; i++) {
          // (the step 0..16 across the band: 0 meshes only, 16 impostor only, between both at the dither's cut)
          const k = (e.steps[i] = fadeStep((dist(i) - (beyond - band)) / band, e.steps[i]));
          key += String.fromCharCode(65 + k);
          const cut = 1 - k / 16;
          if (k < 16) { nf[near] = cut; full.set(e.all.subarray(i * 16, i * 16 + 16), (near++) * 16); }
          if (k > 0) { ff[far] = cut; imp.set(e.all.subarray(i * 16, i * 16 + 16), (far++) * 16); }
        }
        if (key !== e.key) {
          e.key = key;
          for (const m of e.meshes) { m.count = near; if (m !== e.meshes[0]) (m.instanceMatrix.array as Float32Array).set(full); m.instanceMatrix.needsUpdate = true; }
          e.imp.count = far;
          e.imp.instanceMatrix.needsUpdate = true;
          e.nearFade.needsUpdate = e.farFade.needsUpdate = true;
        }
        tris += e.tris * near + 2 * far;
        impostors += far;
        calls += (near ? 0 : -e.meshes.length) + (far ? 1 : 0);
      }
      scene.stats.triangles = tris;
      scene.stats.calls = calls;
      scene.stats.impostors = impostors;
    },
  });
  scene.add(chooser);
  scene.children.unshift(scene.children.pop()!);
  const undo = () => {
    live = false;
    scene.remove(chooser);
    scene.removeEventListener('bark' as never, onBark as never);
    for (const e of entries) {
      if (e.imp) {
        scene.remove(e.imp);
        e.imp.dispose();
        e.imp.geometry.dispose();
        const u = (e.imp.material as THREE.Material).userData.wind as ReturnType<typeof impostorUniforms>;
        u.uImpColour.value.dispose(); u.uImpNormal.value?.dispose();
        (e.imp.material as THREE.Material).dispose();
        e.imp.customDepthMaterial?.dispose();
      }
      for (const undo of e.unpatch.values()) undo();
      for (const m of e.meshes) { m.geometry.deleteAttribute('impFade'); m.count = e.at.length / 3; (m.instanceMatrix.array as Float32Array).set(e.all); m.instanceMatrix.needsUpdate = true; }
    }
  };
  return Object.assign(undo, { ready: async () => { while (busy) await busy; } });
}
