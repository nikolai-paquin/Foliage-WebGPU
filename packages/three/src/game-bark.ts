// The game near form's bark, baked from the detailed bark (T-951). The leaf near form (createLeafNearPlant) keeps the
// detailed plant's bark mesh at a lower detail; drawing it with the detailed bark material costs about as much as the
// leaves again (T-948), and the game tier's small tiling picture (gameBarkTexture) came out pale, smooth and banded
// beside it: a picture 64 texels round on every stem, whatever its girth, and drawn from the recipe's colours rather
// than from what the detailed shader makes of them. So the detailed bark material itself is rendered into a picture
// of the mesh's own surface once, at bake time, and the near form wears that picture in a plain lit material.
//
// Method: a texture-space bake (light-map style, as in Heckbert, "Adaptive Radiosity Textures for Bidirectional Ray
// Tracing", 1990, and the "render to texture space" lighting of Borshukov and Lewis, "Realistic Human Face Rendering
// for The Matrix Reloaded", 2003): each stem of the bark mesh is a tube, a run of rings whose bark u climbs round it
// and whose v is metres along, so each is laid out as its own rectangle in one atlas (shelf packing, tallest first,
// after Jylänki, "A Thousand Ways to Pack the Bin", 2010) and the mesh is drawn with its vertices placed at their atlas
// coordinates while every other input of the detailed shader (rest position, trunk space, girth, occlusion) stays as
// it is. The shader's own colour, cavity, roughness and normal (as a tangent-space normal in the chart's frame) are
// read back; empty texels are filled from their neighbours so mips do not bleed the background into the bark.
import * as THREE from 'three';
import { addWind, type WindSettings, type WindUniforms } from './wind';
import { occlusionFragment } from './glsl/leaf';
import { gpuHooks } from './index';

/** One baked bark atlas: the colour picture (rgb, sRGB; a, the furrows' cavity) and the surface picture (rgb, the
 * tangent-space normal; a, the roughness), each `size` square, and the atlas coordinate of every vertex of the mesh. */
export interface BarkAtlas { size: number; colour: THREE.DataTexture; surface: THREE.DataTexture; uv: Float32Array; density: number; charts: number; bytes: number;
  /** The mesh to draw with the atlas: the baked mesh's attributes and corners copied where a triangle crossed two
   * charts, its `uv` the atlas coordinates. */
  geometry: THREE.BufferGeometry }

/** Charts for a tube mesh's stems (see the file's head): returns each vertex's atlas coordinate (0..1) and the atlas
 * size and texels per metre chosen. `want` texels a metre (64: about what a 60° view at 1080 lines gives a metre 15 m
 * away, where the detailed tier takes over); held to `max` texels square, the density falls to fit. */
export function barkCharts(positions: ArrayLike<number>, uvs: ArrayLike<number>, indices: ArrayLike<number>, want = 64, max = 1024) {
  const nv = uvs.length / 2, par = new Int32Array(nv);
  for (let i = 0; i < nv; i++) par[i] = i;
  const find = (x: number) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < indices.length; t += 3) { const a = find(indices[t]); par[find(indices[t + 1])] = a; par[find(indices[t + 2])] = a; }
  // (stems as core's barkStems reads them: rings are runs of rising u in one connected piece; rings follow on into one
  // stem while their v keeps rising; vertices outside a ring, caps and the like, go with the stem they follow)
  const stem = new Int32Array(nv).fill(0);
  const S: { u0: number; u1: number; v0: number; v1: number; r: number }[] = [];
  let lastV = -Infinity, lastRoot = -1;
  for (let i = 0; i < nv;) {
    let j = i + 1;
    while (j < nv && uvs[j * 2] > uvs[(j - 1) * 2] - 1e-6 && find(j) === find(i)) j++;
    const n = j - i;
    if (n >= 3) {
      let v = 0, cx = 0, cy = 0, cz = 0;
      for (let k = i; k < j; k++) { v += uvs[k * 2 + 1]; cx += positions[k * 3]; cy += positions[k * 3 + 1]; cz += positions[k * 3 + 2]; }
      v /= n; cx /= n; cy /= n; cz /= n;
      let r = 0;
      for (let k = i; k < j; k++) r += Math.hypot(positions[k * 3] - cx, positions[k * 3 + 1] - cy, positions[k * 3 + 2] - cz);
      const root = find(i);
      if (!S.length || root !== lastRoot || v < lastV - 1e-3) S.push({ u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, r: 0 });
      S[S.length - 1].r = Math.max(S[S.length - 1].r, r / n);
      lastV = v; lastRoot = root;
    }
    if (!S.length) S.push({ u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, r: 0 });
    const s = S[S.length - 1];
    for (let k = i; k < j; k++) { stem[k] = S.length - 1; s.u0 = Math.min(s.u0, uvs[k * 2]); s.u1 = Math.max(s.u1, uvs[k * 2]); s.v0 = Math.min(s.v0, uvs[k * 2 + 1]); s.v1 = Math.max(s.v1, uvs[k * 2 + 1]); }
    i = j;
  }
  // (each chart in metres: round, the widest ring's girth; along, its length in bark v; a 2-texel gutter round each.
  // A stem's texels a metre fall with the square root of its girth against the trunk's, to a third: a twig is a few
  // pixels wide where the trunk is tens, and the trunk is what is seen of the bark)
  const rMax = Math.max(1e-4, ...S.map((s) => s.r)), f = S.map((s) => Math.min(1, Math.max(1 / 3, Math.sqrt(s.r / rMax))));
  const G = 2, area = S.reduce((a, s, k) => a + Math.max(1e-3, 2 * Math.PI * s.r) * Math.max(1e-3, s.v1 - s.v0) * f[k] * f[k], 0);
  let size = 64;
  while (size < max && size * size * 0.6 < area * want * want) size *= 2;
  let density = Math.min(want, Math.sqrt((size * size * 0.6) / Math.max(1e-6, area)));
  // (density: the trunk's texels a metre)
  // (shelf packing, tallest first. If the charts do not fit, the atlas doubles up to `max`, then the density falls by a
  // tenth and the packing is redone; many tiny charts (a creeping juniper's hundreds of stems) can need more room than
  // their area says, for each is at least 3 × 2 texels and a gutter: past 40 tries the gutter and the least size go to
  // one texel, and a chart still left over is drawn from the atlas's corner texel)
  const order = S.map((_, k) => k);
  let place: ([number, number, number, number] | undefined)[] = [];
  for (let tries = 0, g = G, mw = 3, mh = 2; tries < 80; tries++) {
    if (tries === 40) { g = 1; mw = 2; mh = 1; }
    const dim = S.map((s, k) => [Math.max(mw, Math.round(2 * Math.PI * s.r * density * f[k])), Math.max(mh, Math.min(size - 2 * g, Math.round((s.v1 - s.v0) * density * f[k])))]);
    order.sort((a, b) => dim[b][1] - dim[a][1] || a - b);
    place = new Array(S.length);
    let x = 0, y = 0, shelf = 0, ok = true;
    for (const k of order) {
      const [w, h] = dim[k], W = Math.min(w, size - 2 * g);
      if (x + W + 2 * g > size) { x = 0; y += shelf; shelf = 0; }
      if (y + h + 2 * g > size) { ok = false; break; }
      place[k] = [x + g, y + g, W, h];
      x += W + 2 * g; shelf = Math.max(shelf, h + 2 * g);
    }
    if (ok) break;
    if (size < max) size *= 2; else density *= 0.9;
  }
  // (a vertex's place in chart c: its u and v in that stem's ranges, held inside the chart. A triangle whose corners lie
  // in two charts, where stems are welded at a fork or a bark is not laid out as rings of rising u, is drawn in the
  // chart of its first corner, the others copied into it: `source` names the vertex each copy is of)
  const at = (i: number, c: number, out: number[]) => {
    const s = S[c], [x, y, w, h] = place[c] ?? [size - 1, size - 1, 0, 0];
    const fu = s.u1 > s.u0 ? Math.min(1, Math.max(0, (uvs[i * 2] - s.u0) / (s.u1 - s.u0))) : 0.5, fv = s.v1 > s.v0 ? Math.min(1, Math.max(0, (uvs[i * 2 + 1] - s.v0) / (s.v1 - s.v0))) : 0.5;
    out.push((x + fu * w) / size, (y + fv * h) / size);
  };
  const uvl: number[] = [], source: number[] = [], copy = new Map<number, number>(), index = new Uint32Array(indices.length);
  for (let i = 0; i < nv; i++) at(i, stem[i], uvl);
  let cross = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const c = stem[indices[t]];
    if (stem[indices[t + 1]] !== c || stem[indices[t + 2]] !== c) cross++;
    for (let k = 0; k < 3; k++) {
      const i = indices[t + k];
      if (stem[i] === c) { index[t + k] = i; continue; }
      const key = i * S.length + c;
      let j = copy.get(key);
      if (j === undefined) { j = nv + source.length; source.push(i); copy.set(key, j); at(i, c, uvl); }
      index[t + k] = j;
    }
  }
  return { uv: new Float32Array(uvl), index, source: Int32Array.from(source), size, density, charts: S.length, chartOf: stem, cross };
}

/** A copy of the detailed bark material that draws the mesh into its atlas (see the file's head): 'colour' writes the
 * shader's linear base colour and its cavity, 'surface' the normal in the chart's frame (x round, y along, z out) and
 * the roughness. */
function bakeMaterial(m: THREE.Material, mode: 'colour' | 'surface', px: number) {
  const c = m.clone(), before = m.onBeforeCompile, key = m.customProgramCacheKey();
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    s.vertexShader = 'attribute vec2 barkAtlasUv;\n' + s.vertexShader.replace(/\}\s*$/, '  gl_Position = vec4(barkAtlasUv * 2.0 - 1.0, 0.0, 1.0);\n}');
    // (the detailed shader chooses how much of its pattern to draw by a pixel's size, through the screen-space
    // derivatives; here a pixel is an atlas texel, and `px` (below 1) has it drawn as for a texel that much smaller,
    // a nearer view, the picture's mips standing in for the distance)
    s.fragmentShader = `#define fwidth(x) (fwidth(x) * ${px.toFixed(3)})\n#define dFdx(x) (dFdx(x) * ${px.toFixed(3)})\n#define dFdy(x) (dFdy(x) * ${px.toFixed(3)})\n` + s.fragmentShader;
    // (both windings: a chart may lie either way up; the normal is never turned for the face seen)
    s.fragmentShader = s.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
    const cav = /\bgBarkCav\b/.test(s.fragmentShader) ? 'gBarkCav' : '1.0', rough = /\bgBarkRgh\b/.test(s.fragmentShader) ? 'gBarkRgh' : 'roughnessFactor';
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', mode === 'colour' ? `gl_FragColor = vec4(material.diffuseColor, ${cav});`
      // (the chart's frame: drawn in atlas space, the screen's x and y are the chart's round and along, so the
      // position's screen derivatives are the surface's tangents in those directions)
      : `{ vec3 gN = normalize(vNormal), gT = dFdx(-vViewPosition), gB = dFdy(-vViewPosition);
  gT = normalize(gT - gN * dot(gN, gT)); gB = normalize(gB - gN * dot(gN, gB) - gT * dot(gT, gB));
  vec3 nn = normalize(normal);
  gl_FragColor = vec4(vec3(dot(nn, gT), dot(nn, gB), dot(nn, gN)) * 0.5 + 0.5, ${rough}); }`);
  };
  c.customProgramCacheKey = () => `${key}-barkbake1${mode}${px}`;
  c.side = THREE.DoubleSide;
  return c;
}

/** The bake's pixel scale (see bakeMaterial): 1, a texel as itself (T-951: 0.5 drew the bark lighter at 15 m, by 4 to
 * 12 RGB units on five trees). */
const BAKE_PX = 1;

/** Bakes `mesh` (a bark mesh wearing the detailed bark material) into a BarkAtlas with `renderer` (its state is put
 * back). The mesh and its material are left as they were; the atlas's `geometry` is the one to draw it on. */
export function bakeBarkAtlas(renderer: THREE.WebGLRenderer, mesh: THREE.Mesh, want = 64, max = 1024): BarkAtlas {
  if ((renderer as { isWebGPURenderer?: boolean }).isWebGPURenderer) throw new Error('bakeBarkAtlas: under WebGPU use bakeBarkAtlasAsync');
  const { g, ch, size, scene, bm, cam } = atlasJob(mesh, want, max);
  const float = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLRenderTarget(size, size, { type: float ? THREE.FloatType : THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
  const out: (Float32Array | Uint8Array)[] = [], sc = float ? 1 : 1 / 255, mats: THREE.Material[] = [];
  try {
    renderer.setClearColor(0x000000, 0); renderer.autoClear = true; renderer.shadowMap.enabled = false;
    for (const mode of ['colour', 'surface'] as const) {
      const m = bakeMaterial(mesh.material as THREE.Material, mode, BAKE_PX);
      mats.push(m); bm.material = m;
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      const buf = float ? new Float32Array(size * size * 4) : new Uint8Array(size * size * 4);
      renderer.readRenderTargetPixels(target, 0, 0, size, size, buf);
      out.push(buf);
    }
  } finally {
    renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto; renderer.shadowMap.enabled = was.shadows;
    target.dispose(); for (const m of mats) m.dispose();
  }
  return atlasFinish(out, sc, size, g, ch);
}

/** bakeBarkAtlas's twin for a WebGPU renderer (T-1117a), whose pixels are read back asynchronously; on a WebGL
 * renderer it is bakeBarkAtlas itself. The drawing is tsl/game.ts's (hook `gameBake`): the detailed node material's
 * bake copy, a float target, the screen output off round the draws. */
export async function bakeBarkAtlasAsync(renderer: THREE.WebGLRenderer, mesh: THREE.Mesh, want = 64, max = 1024): Promise<BarkAtlas> {
  const api = gpuHooks.gameBake?.() as GameBakeHook | undefined;
  if (!(renderer as { isWebGPURenderer?: boolean }).isWebGPURenderer || !api) return bakeBarkAtlas(renderer, mesh, want, max);
  const { g, ch, size, scene, bm, cam } = atlasJob(mesh, want, max);
  // (each triangle wound one way in the atlas, so the bake copy never sees a back face, whose normal three would turn
  // round: the classic bake writes faceDirection = 1 instead. A drawing-only index; the atlas's own is left as it is)
  const I = ch.index.slice(), A = ch.uv;
  for (let t = 0; t < I.length; t += 3) {
    const [i, j, k] = [I[t], I[t + 1], I[t + 2]];
    if ((A[j * 2] - A[i * 2]) * (A[k * 2 + 1] - A[i * 2 + 1]) - (A[j * 2 + 1] - A[i * 2 + 1]) * (A[k * 2] - A[i * 2]) < 0) { I[t + 1] = k; I[t + 2] = j; }
  }
  const dg = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) dg.setAttribute(k, a);
  dg.setIndex(new THREE.BufferAttribute(I, 1));
  bm.geometry = dg;
  const r = renderer as unknown as { getRenderTarget(): unknown; setRenderTarget(t: unknown): void; getClearColor(c: THREE.Color): THREE.Color; getClearAlpha(): number; setClearColor(c: THREE.ColorRepresentation, a: number): void; autoClear: boolean; shadowMap: { enabled: boolean }; render(s: THREE.Scene, c: THREE.Camera): void };
  const target = api.target(size, size, false);
  const was = { target: r.getRenderTarget(), clear: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), auto: r.autoClear, shadows: r.shadowMap.enabled };
  const out: Float32Array[] = [], mats: THREE.Material[] = [];
  try {
    for (const mode of ['colour', 'surface'] as const) {
      const m = api.material(mesh.material as THREE.Material, 'atlas', mode);
      mats.push(m); bm.material = m;
      r.setClearColor(0x000000, 0); r.autoClear = true; r.shadowMap.enabled = false;
      r.setRenderTarget(target);
      api.output(false);
      // (the page's own target, clear colour and shadow map put back before the read-back is awaited: left set, the
      // page's frames in between were drawn into the bake's target, ground-report T-1115, or built their materials
      // with the shadow map off, T-1130)
      try { r.render(scene, cam); } finally { api.output(true); r.setRenderTarget(was.target); r.setClearColor(was.clear, was.alpha); r.autoClear = was.auto; r.shadowMap.enabled = was.shadows; }
      out.push(await api.read(renderer, target, size, size));
    }
  } finally {
    r.setRenderTarget(was.target); r.setClearColor(was.clear, was.alpha); r.autoClear = was.auto; r.shadowMap.enabled = was.shadows;
    target.dispose(); for (const m of mats) m.dispose();
  }
  return atlasFinish(out, 1, size, g, ch);
}

/** What a WebGPU page's tsl/game.ts lends a bake (its GameBakeGPU, written out here so this file needs no three/webgpu). */
export interface GameBakeHook {
  target(w: number, h: number, depth: boolean): THREE.RenderTarget;
  read(renderer: unknown, target: THREE.RenderTarget, w: number, h: number): Promise<Float32Array>;
  output(on: boolean): void;
  material(m: THREE.Material, kind: 'albedo' | 'atlas', mode: 'colour' | 'normal' | 'surface', px?: { value: number }): THREE.Material;
}

/** The atlas's charts, the mesh laid out for them and the scene and camera it is drawn with (bakeBarkAtlas's first half). */
function atlasJob(mesh: THREE.Mesh, want: number, max: number) {
  const g0 = mesh.geometry, P = g0.getAttribute('position'), U = g0.getAttribute('uv'), I = g0.index!;
  const ch = barkCharts(P.array as Float32Array, U.array as Float32Array, I.array as Uint32Array, want, max), size = ch.size;
  // (the mesh as the atlas needs it: the copied corners appended, the index pointing at them; `barkAtlasUv` the atlas)
  const g = new THREE.BufferGeometry(), n0 = P.count, nx = ch.source.length;
  for (const [k, a] of Object.entries(g0.attributes)) {
    const src = a as THREE.BufferAttribute, d = src.itemSize, arr = new (src.array.constructor as Float32ArrayConstructor)((n0 + nx) * d);
    arr.set(src.array as Float32Array);
    for (let j = 0; j < nx; j++) for (let q = 0; q < d; q++) arr[(n0 + j) * d + q] = (src.array as Float32Array)[ch.source[j] * d + q];
    g.setAttribute(k, new THREE.BufferAttribute(arr, d, src.normalized));
  }
  g.setIndex(new THREE.BufferAttribute(ch.index, 1));
  g.setAttribute('barkAtlasUv', new THREE.BufferAttribute(ch.uv, 2));
  const scene = new THREE.Scene(), bm = new THREE.Mesh(g, mesh.material);
  bm.frustumCulled = false;
  scene.add(bm);
  // (a camera for the view-space inputs only: the plant seen from in front, a little way off)
  const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  g0.computeBoundingSphere();
  const bs = g0.boundingSphere!;
  cam.position.set(bs.center.x, bs.center.y, bs.center.z + bs.radius * 3 + 1); cam.lookAt(bs.center); cam.updateMatrixWorld(true);
  return { g, ch, size, scene, bm, cam };
}

/** The read-back pictures made into a BarkAtlas (bakeBarkAtlas's second half). */
function atlasFinish(out: (Float32Array | Uint8Array)[], sc: number, size: number, g: THREE.BufferGeometry, ch: ReturnType<typeof barkCharts>): BarkAtlas {
  // (covered texels: anything drawn in either pass, the clear being 0 everywhere; a drawn normal's z is above 0)
  const N = size * size, has = new Uint8Array(N), A = new Float32Array(N * 4), B = new Float32Array(N * 4);
  for (let t = 0; t < N; t++) {
    for (let j = 0; j < 4; j++) { A[t * 4 + j] = out[0][t * 4 + j] * sc; B[t * 4 + j] = out[1][t * 4 + j] * sc; }
    const drawn = A[t * 4] + A[t * 4 + 1] + A[t * 4 + 2] + A[t * 4 + 3] > 0 || B[t * 4 + 2] > 0;
    has[t] = drawn ? 1 : 0;
  }
  // (empty texels: rounds of their covered neighbours' mean, so the gutters and the mips carry the chart's own colour)
  for (let pass = 0; pass < 6; pass++) {
    const now = has.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const t = y * size + x;
      if (has[t]) continue;
      let n = 0; const s = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const u = yy * size + xx;
        if (has[u]) { n++; for (let j = 0; j < 4; j++) { s[j] += A[u * 4 + j]; s[j + 4] += B[u * 4 + j]; } }
      }
      if (n) { for (let j = 0; j < 4; j++) { A[t * 4 + j] = s[j] / n; B[t * 4 + j] = s[j + 4] / n; } now[t] = 1; }
    }
    has.set(now);
  }
  const toSrgb = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
  const cd = new Uint8Array(N * 4), sd = new Uint8Array(N * 4);
  for (let t = 0; t < N; t++) {
    if (!has[t]) { A[t * 4 + 3] = 1; B[t * 4] = 0.5; B[t * 4 + 1] = 0.5; B[t * 4 + 2] = 1; B[t * 4 + 3] = 0.9; }
    for (let j = 0; j < 3; j++) cd[t * 4 + j] = toSrgb(A[t * 4 + j]);
    cd[t * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, A[t * 4 + 3])));
    for (let j = 0; j < 4; j++) sd[t * 4 + j] = Math.round(255 * Math.min(1, Math.max(0, B[t * 4 + j])));
  }
  const tex = (d: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  g.deleteAttribute('barkAtlasUv');
  g.setAttribute('uv', new THREE.BufferAttribute(ch.uv, 2));
  return { size, colour: tex(cd, true), surface: tex(sd, false), uv: ch.uv, density: ch.density, charts: ch.charts, bytes: Math.round(2 * N * 4 * 4 / 3), geometry: g };
}

/** The near form's bark material for a baked atlas: a MeshStandardMaterial in the plant's wind whose colour,
 * normal, roughness and cavity come from the atlas, the cavity laid on the light as the detailed bark lays it
 * (glsl/bark.ts barkCavity). The mesh's `uv` must be the atlas coordinates. */
/** Options of the near bark material (T-951, for the cost study): `bias`, the mip bias (−1); `normal: false`, no
 * surface picture (no normal or roughness from it: one texture read, roughness 0.92). */
export interface BarkAtlasLook { bias?: number; normal?: boolean }
export function barkAtlasMaterial(a: BarkAtlas, shared: WindUniforms, settings: WindSettings, look: BarkAtlasLook = {}): THREE.MeshStandardMaterial {
  if (gpuHooks.barkAtlas) return gpuHooks.barkAtlas(a, shared, settings, look) as THREE.MeshStandardMaterial; // (WebGPU: the TSL material, tsl/game.ts)
  const m = addWind(new THREE.MeshStandardMaterial({ map: a.colour, metalness: 0, roughness: 1 }), shared, settings), wind = m.onBeforeCompile;
  m.userData.barkAtlas = a;
  const nrm = look.normal ?? true, bias = look.bias ?? -1;
  const own = { uBarkSurf: { value: a.surface }, uBarkBias: { value: bias } };
  m.onBeforeCompile = (s, r) => {
    wind.call(m, s, r);
    Object.assign(s.uniforms, own);
    // (the crown's occlusion on the bark, the mesh's own attribute, as the detailed bark has it: glsl/leaf.ts
    // occlusionFragment)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float occlusion;\nvarying float vOcc;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOcc = occlusion;');
    let f = s.fragmentShader;
    f = f.replace('#include <common>', '#include <common>\nuniform sampler2D uBarkSurf; uniform float uBarkBias;\nvec4 gSurf; float gCav;');
    // (the picture read a mip level sharper than the screen asks (a bias of −1): the detailed bark is worked out
    // afresh at every pixel and keeps its dark marks crisp where a filtered picture of them fades to grey)
    f = f.replace('#include <map_fragment>', 'diffuseColor *= texture2D(map, vMapUv, uBarkBias);\ngCav = diffuseColor.a; diffuseColor.a = 1.0; ' + (nrm ? 'gSurf = texture2D(uBarkSurf, vMapUv, uBarkBias);' : 'gSurf = vec4(0.5, 0.5, 1.0, 0.92);'));
    f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gSurf.a;');
    // (the chart's frame from the screen derivatives of the position and atlas coordinate, as three's own
    // getTangentFrame, each axis made unit, since a chart's texels may be longer one way than the other)
    if (nrm) f = f.replace('#include <normal_fragment_maps>', `{ vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition); vec2 st0 = dFdx(vMapUv), st1 = dFdy(vMapUv);
  vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
  vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float lt = length(T), lb = length(B);
  if (lt > 0.0 && lb > 0.0) { vec3 mn = gSurf.xyz * 2.0 - 1.0; normal = normalize(T / lt * mn.x + B / lb * mn.y + normal * mn.z); } }`);
    f = f.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularF90 = 0.5;');
    f = f.replace('#include <common>', '#include <common>\nvarying float vOcc;');
    f = f.replace('#include <aomap_fragment>', occlusionFragment + 'reflectedLight.indirectDiffuse *= gCav;\nreflectedLight.indirectSpecular *= gCav;\nreflectedLight.directDiffuse *= mix(0.85, 1.0, gCav);\n#include <aomap_fragment>');
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `foliage-leafnear-barkatlas-2${nrm ? '' : '-flat'}`;
  // (the textures go with the material made at the bake; a variant made later over the same atlas leaves them)
  if (look.normal === undefined && look.bias === undefined) m.addEventListener('dispose', () => { a.colour.dispose(); a.surface.dispose(); });
  return m;
}
