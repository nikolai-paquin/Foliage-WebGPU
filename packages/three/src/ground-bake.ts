// The ground's floor baked from its own plants (T-974): the litter and mat recipes a ground recipe names are grown,
// laid over a square `span` metres across by floorLayout (@foliage/core/ground, every piece that crosses an edge laid
// again on the far side, so the square repeats without a seam) and drawn from straight above with an orthographic
// camera, once for colour and once for data, into four pictures in Crag's "stone ground" format (Crag docs/EXPORT.md):
//  - colour: the plants' own materials under an even white light from all round (an ambient light, no sun), so the
//    picture is their colour as lit by the sky alone, sRGB; the bare soil under them a tiling noise of its colour;
//  - height: from a data pass that writes each pixel's world height (the top-most surface: the depth test keeps the
//    highest), red 0..255 over 0..heightRange metres;
//  - normal: the surfaces' own normals (turned to face up, as the leaf cards are two-sided) mixed half and half with
//    the normals of the height picture by central differences, so a leaf's edge shows as a step; x right, y down the
//    rows (+z), z up, each 127.5 + 127.5 × the part;
//  - orm: occlusion in red, the plants' own occlusion estimate (their `occlusion` attribute) times a cavity term (how
//    far a pixel lies below the mean height round it, the "cavity map" idea of Miller, "Hemispherical Visibility
//    Approximations: Ambient Occlusion", 1994, reduced to a height-field blur), roughness in green from the
//    materials, blue 0.
// The alpha of each leaf's picture is honoured in the data pass (a pixel the leaf's alpha leaves out is discarded),
// so the height and normals follow the leaves' own outlines. Needs WebGL 2 with float colour buffers (all current
// browsers); returns null without them. Written for this project; no code copied.
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { floorLayout, floorRelief, meanColour, paintFloor, sampleNoise, tileNoise, GROUND_DEFAULTS, type GroundRecipe } from '@foliage/core/ground';
import { createPlant, gpuHooks, Plant } from './index';
import { fieldGroundColour } from './grass-field';

/** A baked ground: the four pictures (RGBA bytes, row by row, the first row at z = 0) and what they cover. */
export interface BakedGround {
  id: string; size: number; span: number; heightRange: number;
  colour: Uint8Array; normal: Uint8Array; orm: Uint8Array; height: Uint8Array;
  /** The share of the square under litter, grass or stones (not bare soil). */
  cover: number;
  /** The colour picture's mean, sRGB and linear (0..1). */
  meanColour: { srgb: [number, number, number]; linear: [number, number, number] };
  /** The mean colour (linear) before it was matched to the cover's far colour, and that colour (null: not matched). */
  unmatched: [number, number, number]; matched: [number, number, number] | null;
  /** Milliseconds the bake took (grow, draw, read back). */
  ms: number;
  /** T-1014: the floor's drifts (createGroundMaterial): a pixel's piece rank (0 on soil, stones and baked grass) and
   * its lightness over its own layer's mean (each a byte, rank then lightness x 100, capped at 255), the two fill
   * colours (linear), how much (`amount`) and the hue drift. Packed into the orm texture's free blue and alpha by
   * groundTextures; the exported orm picture is unchanged. Absent: no drifts. */
  drift?: { mask: Uint8Array; fill: [[number, number, number], [number, number, number]]; amount: number; hue: number };
}

export interface BakeOptions {
  /** Pixels a side, 1024 or 2048 (default the recipe's `size`, else 1024). */
  size?: number;
  /** Grow detail of the floor's plants (default 1). */
  detail?: number;
  /** Match the picture's mean to the cover grass's far colour as far as the grass is baked in (default true). */
  match?: boolean;
}

/** A recipe by id, as the game has it (the studio's plants/ folder; a game's own list). */
export type RecipeOf = (id: string) => Recipe | undefined;

const hex = (c: string) => new THREE.Color(c);

/** The data pass's shader: height and the surface's normal (and the occlusion, `uGcMode` 1) of the top-most surface,
 * as floats; a pixel the material's picture leaves out (alpha under its alphaTest) is not drawn.
 * T-1001: with `reach` (a laid piece's own reach, m, before its scale) mode 1 also writes in blue how far the pixel lies
 * from the piece's foot as a share of the piece's scaled reach, and in alpha 2 + the piece's place in the layout's list
 * (`uGcId`, set per piece before it is drawn; T-1014, T-1001 wrote its tone), from which the read-back takes its tone,
 * litter and rank; 1 in alpha for the soil and stones. */
function dataMaterial(src: THREE.Material | null, roughness: number, soil: boolean, reach = 0, rims: Rims | null = null): THREE.ShaderMaterial {
  if (gpuHooks.groundData) return gpuHooks.groundData(src, roughness, soil, reach, rims) as never; // (WebGPU: tsl/ground.ts, gpu-hooks.ts)
  const map = (src as THREE.MeshStandardMaterial | null)?.map ?? null, cut = map ? ((src as THREE.Material).alphaTest || 0.5) : 0;
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uGcMap: { value: map }, uGcCut: { value: cut }, uGcRough: { value: roughness }, uGcMode: { value: 0 }, uGcSoil: { value: soil ? 1 : 0 }, uGcReach: { value: reach }, uGcId: { value: 0 }, ...(reach > 0 && rims ? rims.uniforms : {}) },
    defines: reach > 0 && rims ? { GC_DISSOLVE: 1 } : {},
    vertexShader: `
attribute float occlusion;
varying vec3 vGcN;
varying float vGcY, vGcOcc;
varying vec2 vGcUv;
varying vec2 vGcOff, vGcW;
uniform float uGcReach;
void main() {
  vec4 gcP = vec4(position, 1.0);
  vec3 gcN = normal;
#ifdef USE_INSTANCING
  gcP = instanceMatrix * gcP; gcN = mat3(instanceMatrix) * gcN;
#endif
  vec4 gcW = modelMatrix * gcP;
  vGcY = gcW.y; vGcN = normalize(mat3(modelMatrix) * gcN); vGcUv = uv; vGcOcc = occlusion;
  vGcOff = (gcW.xz - modelMatrix[3].xz) / max(1e-4, uGcReach * length(modelMatrix[0].xyz)); vGcW = gcW.xz;
  gl_Position = projectionMatrix * viewMatrix * gcW;
}`,
    fragmentShader: `
uniform sampler2D uGcMap;
uniform float uGcCut, uGcRough, uGcMode, uGcSoil, uGcReach, uGcId;
varying vec3 vGcN;
varying float vGcY, vGcOcc;
varying vec2 vGcUv;
varying vec2 vGcOff, vGcW;
#ifdef GC_DISSOLVE
${DISSOLVE_HEAD}
#endif
void main() {
#ifdef GC_DISSOLVE
${DISSOLVE_BODY}
#endif
  if (uGcCut > 0.0 && texture2D(uGcMap, vGcUv).a < uGcCut) discard;
  vec3 gcN = normalize(vGcN);
  if (gcN.y < 0.0) gcN = -gcN;
  gl_FragColor = uGcMode < 0.5 ? vec4(vGcY, gcN.x, gcN.z, uGcRough) : vec4(uGcSoil > 0.5 ? 1.0 : clamp(vGcOcc, 0.0, 1.0), 1.0 - uGcSoil, uGcReach > 0.0 ? length(vGcOff) : 0.0, uGcReach > 0.0 ? 2.0 + uGcId : 1.0);
}`,
  });
}

// T-1001: the laid pieces' rims dissolved into what lies under them. Over the outer `floor.edge` of a piece's reach
// (its distance from its foot over its scaled reach, plus a coarse tiling noise about a piece across that rags the
// line) its coverage falls smoothly from 1 to 0, and each fragment is kept only where the coverage is above a fine
// tiling noise (about 2.5 cm grains): stochastic transparency (Enderton, Sintorn, Shirley and Luebke, "Stochastic
// Transparency", I3D 2010) with a grained threshold, so over the rim the litter, mat or soil under the piece shows
// through in growing specks, and from afar, filtered, the piece is alpha-blended into the layer under it with no
// outline. The same test in the colour and the data pass, so heights and normals follow. Both noises are read at the
// place over the span, so the square still tiles.
export interface Rims { uniforms: Record<string, THREE.IUniform> }
const DISSOLVE_HEAD = 'uniform sampler2D uGcCoarse, uGcFine;\nuniform float uGcEdge, uGcSpanD, uGcFineRep;';
const DISSOLVE_BODY = `  { float gcT = length(vGcOff) + uGcEdge * 1.2 * (texture2D(uGcCoarse, vGcW / uGcSpanD).r - 0.5);
    float gcA = 1.0 - smoothstep(1.0 - uGcEdge, 1.0, gcT);
    if (gcA < texture2D(uGcFine, vGcW / uGcSpanD * uGcFineRep).r * 0.98 + 0.01) discard; }`;
function rimsOf(g: GroundRecipe, meanR: number, disposables: { dispose(): void }[]): Rims | null {
  const edge = g.floor.edge ?? GROUND_DEFAULTS.floorEdge, span = g.span, seed = g.seed ?? 1;
  if (edge <= 0) return null;
  const tex = (v: Float32Array) => {
    const px = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++) { px[i * 4] = Math.round(v[i] * 255); px[i * 4 + 3] = 255; }
    const t = new THREE.DataTexture(px, 256, 256);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    disposables.push(t);
    return t;
  };
  const coarse = tex(tileNoise(seed + 13, 256, Math.min(64, Math.max(4, Math.round(span / Math.max(0.05, meanR))))));
  const fine = tex(tileNoise(seed + 14, 256, 64)), rep = Math.max(1, Math.round(span / (64 * 0.025)));
  return { uniforms: { uGcCoarse: { value: coarse }, uGcFine: { value: fine }, uGcEdge: { value: edge }, uGcSpanD: { value: span }, uGcFineRep: { value: rep } } };
}
/** A copy of a piece's colour material that dissolves its rim (above) for a piece of reach `reach` (m, unscaled). */
export function dissolving(m: THREE.Material, reach: number, rims: Rims): THREE.Material {
  if (gpuHooks.groundDissolve) return gpuHooks.groundDissolve(m, reach, rims) as THREE.Material; // (WebGPU: tsl/ground.ts)
  const c = m.clone(), before = m.onBeforeCompile, key = m.customProgramCacheKey();
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    Object.assign(s.uniforms, rims.uniforms, { uGcReach: { value: reach } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uGcReach;\nvarying vec2 vGcOff, vGcW;')
      .replace('#include <project_vertex>', '{ vec2 gcW = (modelMatrix * vec4(transformed, 1.0)).xz; vGcW = gcW; vGcOff = (gcW - modelMatrix[3].xz) / max(1e-4, uGcReach * length(modelMatrix[0].xyz)); }\n#include <project_vertex>');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vGcOff, vGcW;\n${DISSOLVE_HEAD}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${DISSOLVE_BODY}`);
  };
  c.customProgramCacheKey = () => `${key}-gcrim1`;
  return c;
}

/** Bakes a ground recipe's floor. `recipes` gives the litter (and grass, for floor.cover) recipes by id; the add-on
 * kinds (litter) need @foliage/three/extras loaded first, which this does when a recipe asks for it. Returns null
 * without WebGL 2 float colour buffers. */
export async function bakeGround(renderer: THREE.WebGLRenderer, g: GroundRecipe, recipes: RecipeOf, options: BakeOptions = {}): Promise<BakedGround | null> {
  const t0 = performance.now();
  // (WebGPU, T-1115: the draws and read-backs go through the hook, tsl/ground.ts; float targets are always there)
  const gpu = !!gpuHooks.groundBake && (renderer as unknown as { isWebGPURenderer?: boolean }).isWebGPURenderer === true;
  if (!gpu) {
    const gl = renderer.getContext();
    if (!(gl instanceof WebGL2RenderingContext) || !renderer.extensions.has('EXT_color_buffer_float')) return null;
  }
  const S = options.size ?? g.size ?? 1024, span = g.span, detail = options.detail ?? 1;
  const litterR = g.floor.litter.map((s) => recipes(s.id)), grassR = (g.cover?.grass ?? []).map((s) => recipes(s.id));
  if ([...litterR, ...grassR].some((r) => r && r.kind !== 'grass' && r.kind !== 'flower' && r.kind !== 'fern' && r.kind !== 'tree' && r.kind !== 'bush')) await import('./extras');
  const plant = (r: Recipe | undefined) => (r ? createPlant(grow({ ...normalise(r), detail } as Recipe), normalise(r)) : null);
  const litter = litterR.map(plant), grass = (g.floor.cover ?? 0) > 0 ? grassR.map(plant) : [];
  // (T-986: each litter's second form, the same recipe grown from another seed: floorLayout gives every other piece
  // to it, so the square is not one mat's outline over and over)
  // (T-1014: and with its holes 0.4 as large: a holed mat's holes, alike in every piece, read from 25 m as an even
  // field of pocks on the savanna and pale dots on the steppe; so half the pieces have small ones)
  const litter2 = litterR.map((r) => (r ? plant({ ...r, seed: (r.seed ?? 1) + 7919, ...(r.structure && typeof (r.structure as { holes?: number }).holes === 'number' ? { structure: { ...r.structure, holes: (r.structure as { holes: number }).holes * 0.4 } } : {}) } as Recipe) : null));
  // (a piece's reach: the largest horizontal distance of its box from its foot)
  const reach = (p: Plant | null) => { if (!p) return 0.5; const b = new THREE.Box3().setFromObject(p); return Math.max(0.05, -b.min.x, b.max.x, -b.min.z, b.max.z); };
  const lr = litter.map(reach), gr = grass.map(reach), lr2 = litter2.map(reach);
  // (T-1001: a piece's body, the radius holding 80% of its vertices round its foot: the dense part whose outline would
  // be stamped, where the box's reach is set by a stray blade or leaf; the rims are measured against it)
  const body = (p: Plant | null) => {
    if (!p) return 0.5;
    const d: number[] = [];
    for (const part of Object.values(p.parts)) { const a = part?.geometry.attributes.position; if (a) for (let i = 0; i < a.count; i += 1 + (a.count >> 14)) d.push(Math.hypot(a.getX(i), a.getZ(i))); }
    d.sort((x, y) => x - y);
    return Math.max(0.03, d[Math.floor(d.length * 0.8)] ?? 0.5);
  };
  const lb = litter.map(body), lb2 = litter2.map(body);
  // (a piece's copies across the edges are laid by the larger of its two forms' reach, so neither form is cut at the seam)
  const pieces = floorLayout(g, (kind, i) => (kind === 'litter' ? Math.max(lr[i], lr2[i]) : gr[i] ?? 0.5));
  const idOf = new Map(pieces.map((p, i) => [p, i] as const));

  const scene = new THREE.Scene(), datas: THREE.ShaderMaterial[] = [], swaps: { mesh: THREE.Mesh; colour: THREE.Material | THREE.Material[]; data: THREE.ShaderMaterial }[] = [];
  const disposables: { dispose(): void }[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const grassData: THREE.ShaderMaterial[] = [];
  // (the plants are drawn one mesh a piece, not instanced: the leaf shader turns an instance's colour by a hash of its
  // place (the wind's phase, glsl/wind.ts fwPhase), which would give a piece and its copy a span over different colours
  // and so a seam; a plain mesh's phase is its own. The stones, plain material, are instanced.)
  let meanR = 0, nR = 0;
  for (const q of pieces) if (q.kind === 'litter' && q.x >= 0 && q.x < span && q.z >= 0 && q.z < span) { meanR += lb[q.index] * q.scale; nR++; }
  const rims = rimsOf(g, nR ? meanR / nR : 0.3, disposables);
  const instance = (geometry: THREE.BufferGeometry, material0: THREE.Material, list: typeof pieces, rough: number, colours?: THREE.Color[], colourOnly = false, own = 0) => {
    if (!list.length) return;
    // (T-1001: a litter piece's rim dissolved, in colour and data alike; the cover's grass and the stones as they were)
    const rim = own > 0 && !colourOnly ? rims : null, material = rim ? dissolving(material0, own, rim) : material0;
    if (material !== material0) disposables.push(material);
    const data = dataMaterial(material0, rough, false, own, rim);
    // (the cover's grass is in the colour picture only: its blades would make the height picture a metre deep)
    if (colourOnly) { data.visible = false; grassData.push(data); }
    datas.push(data);
    const matrix = (p: (typeof pieces)[number]) => {
      // (T-992: a stone is a flat, longish pebble, 0.55 to 1 as wide as long by its turn and sunk to half its height:
      // as round domes 0.35 high their height-made normals lit each as a bright-rimmed disc, bubbles under the caustics)
      const e = 0.55 + 0.45 * ((Math.sin(p.yaw * 7.3) + 1) / 2);
      const s = p.kind === 'stone' ? new THREE.Vector3(p.scale, p.scale * 0.12, p.scale * e) : new THREE.Vector3(p.scale, p.scale, p.scale);
      return m4.compose(new THREE.Vector3(p.x, p.kind === 'stone' ? -p.scale * 0.04 : 0, p.z), q.setFromAxisAngle(up, p.yaw), s);
    };
    if (colours) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((p, i) => { mesh.setMatrixAt(i, matrix(p)); mesh.setColorAt(i, colours[p.index]); });
      mesh.frustumCulled = false;
      scene.add(mesh);
      swaps.push({ mesh, colour: material, data });
      return;
    }
    for (const p of list) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false; mesh.matrix.copy(matrix(p)); mesh.frustumCulled = false;
      // (T-1001, T-1014: the piece's place in the layout into the data pass, set as each piece is drawn: one data
      // material serves them all)
      if (own > 0) { const id = idOf.get(p) ?? 0; mesh.onBeforeRender = () => { data.uniforms.uGcId.value = id; data.uniformsNeedUpdate = true; }; }
      scene.add(mesh);
      mesh.updateMatrixWorld(true);
      swaps.push({ mesh, colour: material, data });
    }
  };
  const addPlant = (p: Plant | null, kind: 'litter' | 'grass', i: number, variant?: number) => {
    if (!p) return;
    const list = pieces.filter((x) => x.kind === kind && x.index === i && (variant === undefined || (x.variant ?? 0) === variant));
    for (const part of Object.values(p.parts)) {
      if (!part) continue;
      const mat = part.material as THREE.MeshStandardMaterial;
      instance(part.geometry, mat, list, mat.roughness ?? 0.8, undefined, kind === 'grass', kind === 'grass' ? gr[i] : variant === 1 ? lb2[i] : lb[i]);
    }
  };
  litter.forEach((p, i) => addPlant(p, 'litter', i, 0));
  litter2.forEach((p, i) => addPlant(p, 'litter', i, 1));
  grass.forEach((p, i) => addPlant(p, 'grass', i));
  // (stones by colour only: low flattened balls, each its own shade of the recipe's colours)
  const st = g.floor.stones;
  if (st && st.share > 0) {
    const geo = new THREE.IcosahedronGeometry(0.5, 2), mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    geo.setAttribute('occlusion', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(1), 1));
    disposables.push(geo, mat);
    instance(geo, mat, pieces.filter((p) => p.kind === 'stone'), 0.85, st.colours.map(hex));
  }
  // (the soil: a tiling noise of its colour, lighter and darker in patches and grains, on a plane at y = 0 a little
  // larger than the square, so the camera's edge pixels see it)
  const n = 256, noise = tileNoise((g.seed ?? 1) + 7, n, 8), soilPx = new Uint8Array(n * n * 4), soil = hex(g.floor.soil);
  const grain = tileNoise((g.seed ?? 1) + 8, n, 64);
  for (let i = 0; i < n * n; i++) {
    // (T-986: the patches' swing halved, 0.3 to 0.16, its mean kept: on bare sand at 0.3 the noise's 8 lattice cells
    // a span read from 25 m up as an even mottle of blots in rows, the strand line's and the dune's whole floor)
    const k = 0.85 + 0.16 * noise[i] + 0.16 * (grain[i] - 0.5), c = soil.clone().convertLinearToSRGB();
    soilPx[i * 4] = Math.min(255, c.r * 255 * k); soilPx[i * 4 + 1] = Math.min(255, c.g * 255 * k); soilPx[i * 4 + 2] = Math.min(255, c.b * 255 * k); soilPx[i * 4 + 3] = 255;
  }
  const soilTex = new THREE.DataTexture(soilPx, n, n);
  soilTex.colorSpace = THREE.SRGBColorSpace; soilTex.wrapS = soilTex.wrapT = THREE.RepeatWrapping; soilTex.repeat.set(3, 3);
  soilTex.magFilter = THREE.LinearFilter; soilTex.minFilter = THREE.LinearFilter; soilTex.needsUpdate = true;
  const plane = new THREE.PlaneGeometry(span * 3, span * 3).rotateX(-Math.PI / 2).translate(span / 2, -0.002, span / 2);
  plane.setAttribute('occlusion', new THREE.BufferAttribute(new Float32Array(plane.attributes.position.count).fill(1), 1));
  // (its texture coordinates repeat the noise exactly once a span, so the soil tiles with the square)
  const pu = plane.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pu.count; i++) pu.setXY(i, pu.getX(i), pu.getY(i));
  const soilMat = new THREE.MeshStandardMaterial({ map: soilTex, roughness: 0.95 });
  const soilMesh = new THREE.Mesh(plane, soilMat);
  scene.add(soilMesh);
  const soilData = dataMaterial(null, 0.95, true);
  swaps.push({ mesh: soilMesh, colour: soilMat, data: soilData });
  datas.push(soilData);
  disposables.push(plane, soilMat, soilTex);
  // (an even light from all round: three's ambient light of intensity π gives a white Lambert surface its own colour)
  scene.add(new THREE.AmbientLight(0xffffff, Math.PI));

  // The camera: straight down at the square, its right +x and its up -z, so a read-back row 0 (the bottom of the
  // picture) is z = span; rows are turned over after reading so the first row is z = 0.
  // (high above, 2 km: the leaf shader takes its view direction from the point's place relative to the eye, which for
  // an orthographic camera near the ground would differ from one side of the square to the other and so break the
  // seam; from 2 km it is the same everywhere to a few thousandths of a degree)
  const cam = new THREE.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 1980, 2020);
  cam.position.set(span / 2, 2000, span / 2); cam.up.set(0, 0, -1); cam.lookAt(span / 2, 0, span / 2); cam.updateMatrixWorld();
  let colourRaw: Uint8Array, dataA: Float32Array, dataB: Float32Array, dataC: Float32Array;
  if (gpu) ({ colourRaw, dataA, dataB, dataC } = await gpuHooks.groundBake!(renderer, scene, cam, S, swaps, datas, grassData));
  else {
    const prev = { target: renderer.getRenderTarget(), tone: renderer.toneMapping, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadow: renderer.shadowMap.enabled };
    renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = true; renderer.shadowMap.enabled = false;
    const colourRT = new THREE.WebGLRenderTarget(S, S, { samples: 4, colorSpace: THREE.SRGBColorSpace, type: THREE.UnsignedByteType });
    const dataRT = new THREE.WebGLRenderTarget(S, S, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(colourRT); renderer.render(scene, cam);
    colourRaw = new Uint8Array(S * S * 4);
    renderer.readRenderTargetPixels(colourRT, 0, 0, S, S, colourRaw);
    for (const s of swaps) s.mesh.material = s.data;
    renderer.setClearColor(0x000000, 0);
    dataA = new Float32Array(S * S * 4); dataB = new Float32Array(S * S * 4);
    renderer.setRenderTarget(dataRT); renderer.render(scene, cam);
    renderer.readRenderTargetPixels(dataRT, 0, 0, S, S, dataA);
    for (const d of datas) d.uniforms.uGcMode.value = 1;
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(dataRT, 0, 0, S, S, dataB);
    // (which pixels show the cover's grass on top: the grass alone over the others drawn but not written, mode 1's green)
    dataC = new Float32Array(grassData.length ? S * S * 4 : 0);
    if (grassData.length) {
      for (const d of datas) d.colorWrite = false;
      for (const d of grassData) { d.visible = true; d.colorWrite = true; }
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(dataRT, 0, 0, S, S, dataC);
    }
    for (const s of swaps) s.mesh.material = s.colour;
    renderer.setRenderTarget(prev.target); renderer.toneMapping = prev.tone; renderer.setClearColor(prev.clear, prev.alpha); renderer.autoClear = prev.auto; renderer.shadowMap.enabled = prev.shadow;
    colourRT.dispose(); dataRT.dispose();
  }

  function matchCover(colour: Uint8Array, isGrass: Uint8Array): [number, number, number] | null {
  // (with the cover's grass baked in, the picture's mean is matched to the field's far colour, fieldGroundColour,
  // weighted by the grasses' shares: far off the ground is this picture alone and reads as the sward. The bake sees the blades lit evenly from all round, the field's fitted colour is a
  // sward in its own shade, and far off the field hands over to this picture; channel by channel in linear light)
  const fc = Math.min(1, g.floor.cover ?? 0);
  let matched: [number, number, number] | null = null;
  if (fc > 0 && grassR.length && options.match !== false) {
    const total = (g.cover?.grass ?? []).reduce((s, x) => s + x.share, 0) || 1, far = [0, 0, 0];
    grassR.forEach((r, i) => { if (!r) return; const c = fieldGroundColour(normalise(r)); far[0] += (c.r * g.cover!.grass[i].share) / total; far[1] += (c.g * g.cover!.grass[i].share) / total; far[2] += (c.b * g.cover!.grass[i].share) / total; });
    // (the grass's own pixels are scaled so their mean is the field's far colour; the rest are left as baked)
    const gm = [0, 0, 0];
    let gn = 0;
    const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    for (let p = 0; p < S * S; p++) if (isGrass[p]) { gn++; for (let c = 0; c < 3; c++) gm[c] += lin(colour[p * 4 + c]); }
    const k = gm.map((m, c) => (gn ? far[c] / Math.max(1e-4, m / gn) : 1));
    const lut = [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => { const l = (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4) * k[c]; return Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)); }));
    for (let p = 0; p < S * S; p++) if (isGrass[p]) for (let c = 0; c < 3; c++) colour[p * 4 + c] = lut[c][colour[p * 4 + c]];
    // (T-975: then the whole picture's mean is drawn toward the field's far colour by the share of the ground under
    // grass, so where the field ends on a sward the floor beyond it is no lighter or yellower than the sward was)
    const amount = g.cover?.amount ?? 1, now = meanColour(colour).linear, want = now.map((m, c) => m * (1 - amount) + far[c] * amount);
    const k2 = now.map((m, c) => want[c] / Math.max(1e-4, m));
    const lut2 = [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => { const l = lin(v) * k2[c]; return Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)); }));
    for (let p = 0; p < S * S; p++) for (let c = 0; c < 3; c++) colour[p * 4 + c] = lut2[c][colour[p * 4 + c]];
    matched = far as [number, number, number];
  }
    return matched;
  }
  // Read back: rows turned over (see the camera), then the four pictures worked out on the CPU, wrapping at the edges.
  const row = (j: number) => (S - 1 - j) * S;
  const H = new Float32Array(S * S), occ = new Float32Array(S * S), rough = new Float32Array(S * S), nx = new Float32Array(S * S), nz = new Float32Array(S * S);
  const colour = new Uint8Array(S * S * 4);
  let covered = 0, lo = Infinity, hi = -Infinity;
  const isGrass = new Uint8Array(S * S), litterAt = new Uint8Array(S * S), rimD = new Float32Array(S * S), shade = new Float32Array(S * S);
  // (T-1014: which layer is on top, 0 the soil and stones, 1 + n litter n; and the piece's rank)
  const layer = new Uint8Array(S * S), rankAt = new Float32Array(S * S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const p = j * S + i, r = row(j) + i;
    H[p] = dataA[r * 4]; nx[p] = dataA[r * 4 + 1]; nz[p] = dataA[r * 4 + 2]; rough[p] = dataA[r * 4 + 3] || 0.95;
    occ[p] = dataB[r * 4]; covered += dataB[r * 4 + 1] > 0.5 || (dataC.length && dataC[r * 4 + 1] > 0.5) ? 1 : 0;
    if (dataC.length && dataC[r * 4 + 1] > 0.5) isGrass[p] = 1;
    if (dataB[r * 4 + 1] > 0.5) litterAt[p] = 1;
    if (dataB[r * 4 + 3] > 1.5) {
      const piece = pieces[Math.round(dataB[r * 4 + 3] - 2)];
      rimD[p] = Math.max(1e-3, dataB[r * 4 + 2]); shade[p] = piece?.tone ?? 0;
      if (piece?.kind === 'litter') { layer[p] = 1 + piece.index; rankAt[p] = piece.rank ?? 0; }
    }
    for (let c = 0; c < 4; c++) colour[p * 4 + c] = c === 3 ? 255 : colourRaw[r * 4 + c];
  }
  const rimA = softRims(g, S, colour, H, rimD, shade, pieces, (kind, i) => (kind === 'litter' ? lb[i] : gr[i] ?? 0.5));
  // (T-975: the litter's grade, before anything is matched or painted)
  const tone = g.floor.tone;
  if (tone && (tone.saturation !== undefined || tone.tint || tone.gain)) {
    const sat = tone.saturation ?? 1, tint = (tone.tint ? hex(tone.tint).convertLinearToSRGB() : new THREE.Color(1, 1, 1)).multiplyScalar(tone.gain ?? 1);
    for (let p = 0; p < S * S; p++) {
      if (!litterAt[p] || isGrass[p]) continue;
      const r = colour[p * 4], gg = colour[p * 4 + 1], b = colour[p * 4 + 2], l = 0.3 * r + 0.59 * gg + 0.11 * b;
      colour[p * 4] = Math.min(255, Math.max(0, (l + (r - l) * sat) * tint.r)); colour[p * 4 + 1] = Math.min(255, Math.max(0, (l + (gg - l) * sat) * tint.g)); colour[p * 4 + 2] = Math.min(255, Math.max(0, (l + (b - l) * sat) * tint.b));
    }
  }
  const before = meanColour(colour);
  const matched = matchCover(colour, isGrass);
  // (T-975: the soil's relief under everything, then the paints over it: moss, dark soil, snow, flecks)
  const relief = floorRelief(g, S);
  if (relief) for (let p = 0; p < S * S; p++) H[p] += relief[p];
  const painted = paintFloor(g, S, { colour, height: H, rough, litter: litterAt });
  const drift = driftOf(g, S, colour, layer, rankAt, isGrass);
  for (let p = 0; p < S * S; p++) { lo = Math.min(lo, H[p]); hi = Math.max(hi, H[p]); }
  const range = Math.max(1e-3, hi - lo), px = span / S;
  // (the mean height round each pixel: a box blur 1.5 cm across, twice, separable and wrapping)
  const blur = (src: Float32Array, rad: number) => {
    const a = new Float32Array(S * S), b = new Float32Array(S * S), k = 1 / (2 * rad + 1);
    for (let j = 0; j < S; j++) { let s = 0; for (let d = -rad; d <= rad; d++) s += src[j * S + ((d + S) % S)]; for (let i = 0; i < S; i++) { a[j * S + i] = s * k; s += src[j * S + ((i + rad + 1) % S)] - src[j * S + ((i - rad + S) % S)]; } }
    for (let i = 0; i < S; i++) { let s = 0; for (let d = -rad; d <= rad; d++) s += a[((d + S) % S) * S + i]; for (let j = 0; j < S; j++) { b[j * S + i] = s * k; s += a[((j + rad + 1) % S) * S + i] - a[((j - rad + S) % S) * S + i]; } }
    return b;
  };
  const rad = Math.max(1, Math.round(0.0075 / px)), mean = blur(blur(H, rad), rad);
  const normal = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4), height = new Uint8Array(S * S * 4);
  const at = (i: number, j: number) => H[((j + S) % S) * S + ((i + S) % S)];
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const p = j * S + i;
    // (the height picture's normal, its slope limited so one leaf's step reads as an edge, not a wall)
    const dx = Math.max(-2, Math.min(2, (at(i + 1, j) - at(i - 1, j)) / (2 * px))), dz = Math.max(-2, Math.min(2, (at(i, j + 1) - at(i, j - 1)) / (2 * px)));
    const gy = Math.sqrt(Math.max(0, 1 - nx[p] * nx[p] - nz[p] * nz[p]));
    // (bare soil takes its normal from the height picture alone, so its relief shows in full; a leaf half its own)
    const own = litterAt[p] ? 0.5 * rimA[p] : 0, hl = Math.hypot(dx, 1, dz);
    let x = own * nx[p] - (1 - own) * dx / hl, z = own * nz[p] - (1 - own) * dz / hl, y = own * gy + (1 - own) / hl;
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    normal[p * 4] = Math.round(127.5 + 127.5 * x); normal[p * 4 + 1] = Math.round(127.5 + 127.5 * z); normal[p * 4 + 2] = Math.round(127.5 + 127.5 * y); normal[p * 4 + 3] = 255;
    const cav = Math.min(1, Math.max(0.35, 1 - (mean[p] - H[p]) * 40));
    // (T-1014: over a piece's dissolved rim its occlusion goes to none with its colour: before, a small piece, all rim,
    // kept its own dark occlusion as a hard-edged disc, the savanna's and steppe's even pocks seen from 25 m)
    orm[p * 4] = Math.round(255 * Math.min(1, Math.max(0, 1 - (litterAt[p] ? rimA[p] : 1) * (1 - occ[p] * cav)))); orm[p * 4 + 1] = Math.round(255 * Math.min(1, Math.max(0, rough[p]))); orm[p * 4 + 3] = 255;
    const hv = Math.round((255 * (H[p] - lo)) / range);
    height[p * 4] = hv; height[p * 4 + 1] = hv; height[p * 4 + 2] = hv; height[p * 4 + 3] = 255;
  }
  for (const p of [...litter, ...litter2, ...grass]) p?.dispose();
  datas.forEach((d) => d.dispose());
  disposables.forEach((d) => d.dispose());
  return { id: g.id, size: S, span, heightRange: range, colour, normal, orm, height, cover: Math.min(1, covered / (S * S) + painted * (1 - covered / (S * S))), meanColour: meanColour(colour), unmatched: before.linear, matched, ms: performance.now() - t0, ...(drift ? { drift } : {}) };
}

/** T-1014: what the floor material's drifts need from the bake (BakedGround.drift): each layer's mean colour over the
 * pixels where it lies on top (linear), each pixel's piece rank and its lightness over its layer's mean, and the two
 * fill colours: the recipe's `floor.drift.colours`, else the means of the two layers that cover most of the square
 * (the second only where it covers a fifth of it, else the first again). Null when the drift's amount is 0. */
function driftOf(g: GroundRecipe, S: number, colour: Uint8Array, layer: Uint8Array, rankAt: Float32Array, isGrass: Uint8Array): BakedGround['drift'] | null {
  const amount = g.floor.drift?.amount ?? GROUND_DEFAULTS.driftAmount, hue = g.floor.drift?.hue ?? GROUND_DEFAULTS.driftHue;
  if (amount <= 0 && hue <= 0) return null;
  const L = g.floor.litter.length + 1, sum = new Float64Array(L * 3), cnt = new Float64Array(L);
  const lin = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  for (let p = 0; p < S * S; p++) {
    if (isGrass[p]) continue;
    const k = layer[p];
    cnt[k]++; for (let c = 0; c < 3; c++) sum[k * 3 + c] += lin[colour[p * 4 + c]];
  }
  const mean = Array.from({ length: L }, (_, k) => [0, 1, 2].map((c) => (cnt[k] ? sum[k * 3 + c] / cnt[k] : 0)) as [number, number, number]);
  const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const mask = new Uint8Array(S * S * 2);
  for (let p = 0; p < S * S; p++) {
    const k = isGrass[p] ? 0 : layer[p], m = Math.max(1e-4, lum(mean[k]));
    const l = lum([lin[colour[p * 4]], lin[colour[p * 4 + 1]], lin[colour[p * 4 + 2]]]);
    mask[p * 2] = isGrass[p] ? 0 : Math.round(255 * rankAt[p]);
    mask[p * 2 + 1] = Math.min(255, Math.round((100 * l) / m));
  }
  const order = Array.from(cnt.keys()).sort((a, b) => cnt[b] - cnt[a] || a - b);
  const a = mean[order[0]], b = order.length > 1 && cnt[order[1]] >= 0.2 * S * S ? mean[order[1]] : a;
  const own = (g.floor.drift?.colours ?? []).map((c) => new THREE.Color(c).toArray() as [number, number, number]);
  const fill: [[number, number, number], [number, number, number]] = own.length ? [own[0], own[1] ?? own[0]] : [a, b];
  return { mask, fill, amount, hue };
}

/** A box blur `rad` pixels each way of an S x S picture, along rows then columns, wrapping (so it tiles). */
function wrapBlur(src: Float32Array, S: number, rad: number): Float32Array {
  const a = new Float32Array(S * S), b = new Float32Array(S * S), k = 1 / (2 * rad + 1);
  for (let j = 0; j < S; j++) { let s = 0; for (let d = -rad; d <= rad; d++) s += src[j * S + ((d % S) + S) % S]; for (let i = 0; i < S; i++) { a[j * S + i] = s * k; s += src[j * S + ((i + rad + 1) % S)] - src[j * S + (((i - rad) % S) + S) % S]; } }
  for (let i = 0; i < S; i++) { let s = 0; for (let d = -rad; d <= rad; d++) s += a[(((d % S) + S) % S) * S + i]; for (let j = 0; j < S; j++) { b[j * S + i] = s * k; s += a[((j + rad + 1) % S) * S + i] - a[((((j - rad) % S) + S) % S) * S + i]; } }
  return b;
}

/** T-1001: the soft rims of the laid pieces and their own shades, worked on the read-back pictures in place.
 * - Shade: each piece's colour lightened or darkened by up to 7% and warmed or cooled by 3% by its `tone` (from
 *   floorLayout, the same for a piece and its wrapped copies), so pieces of one litter are not all one colour.
 * - Rim: over the outer `edge` of a piece's reach (`rimD`, the pixel's distance from the piece's foot over its reach,
 *   from the data pass), its edge ragged by a tiling noise about a mean piece across, the piece's own mean colour and
 *   height (a blur 2 cm across) go over to the ground's round it (a blur about 0.6 of a mean piece across, a
 *   two-pass box approximating a Gaussian): c' = c - (1 - a) (c_near - c_round), so the piece's grain is kept but the
 *   step of its mean colour at its outline, which drew the outline, is gone. Alpha compositing of a piece over what
 *   lies round it (Porter and Duff, "Compositing Digital Images", 1984), with the layer under it taken as the
 *   ground's mean round the rim, as the data pass keeps only the top surface. Returns each pixel's alpha (1 off rims),
 *   which also weighs how much of the piece's own normal is kept. */
function softRims(g: GroundRecipe, S: number, colour: Uint8Array, H: Float32Array, rimD: Float32Array, shade: Float32Array, pieces: ReturnType<typeof floorLayout>, radius: (kind: 'litter' | 'grass', i: number) => number): Float32Array {
  const span = g.span, px = span / S, edge = g.floor.edge ?? GROUND_DEFAULTS.floorEdge, alpha = new Float32Array(S * S).fill(1);
  for (let p = 0; p < S * S; p++) {
    if (rimD[p] <= 0) continue;
    const t = shade[p], k = 1 + 0.07 * t;
    colour[p * 4] = Math.min(255, Math.max(0, colour[p * 4] * k * (1 + 0.03 * t))); colour[p * 4 + 1] = Math.min(255, Math.max(0, colour[p * 4 + 1] * k)); colour[p * 4 + 2] = Math.min(255, Math.max(0, colour[p * 4 + 2] * k * (1 - 0.03 * t)));
  }
  if (edge <= 0) return alpha;
  let sum = 0, n = 0;
  for (const q of pieces) if (q.kind === 'litter' && q.x >= 0 && q.x < span && q.z >= 0 && q.z < span) { sum += radius('litter', q.index) * q.scale; n++; }
  const meanR = n ? sum / n : 0.3, big = Math.max(2, Math.round((0.6 * meanR) / px)), small = Math.max(1, Math.round(0.01 / px));
  const nz = tileNoise((g.seed ?? 1) + 13, 256, Math.min(64, Math.max(4, Math.round(span / Math.max(0.05, meanR)))));
  const lo = 1 - edge;
  let any = false;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const p = j * S + i;
    if (rimD[p] <= 0) continue;
    const t = rimD[p] + edge * (sampleNoise(nz, 256, span, (i + 0.5) * px, (j + 0.5) * px) - 0.5) * 1.2;
    const u = Math.min(1, Math.max(0, (t - lo) / Math.max(1e-3, edge)));
    alpha[p] = 1 - u * u * (3 - 2 * u);
    if (alpha[p] < 1) any = true;
  }
  if (!any) return alpha;
  const ch = new Float32Array(S * S);
  for (let c = 0; c < 4; c++) {
    if (c === 3) { for (let p = 0; p < S * S; p++) ch[p] = H[p]; } else for (let p = 0; p < S * S; p++) ch[p] = colour[p * 4 + c];
    const near = wrapBlur(wrapBlur(ch, S, small), S, small), round = wrapBlur(wrapBlur(ch, S, big), S, big);
    for (let p = 0; p < S * S; p++) {
      if (alpha[p] >= 1) continue;
      const v = ch[p] - (1 - alpha[p]) * (near[p] - round[p]);
      if (c === 3) H[p] = v; else colour[p * 4 + c] = Math.min(255, Math.max(0, Math.round(v)));
    }
  }
  return alpha;
}

/** The four pictures as three.js textures: tiling, mipmapped, colour in sRGB and the rest linear. */
export function groundTextures(b: BakedGround): { colour: THREE.DataTexture; normal: THREE.DataTexture; orm: THREE.DataTexture; height: THREE.DataTexture } {
  // (T-978: the colour filtered across 4 samples at a slant, the normal and orm pictures across 2: at 8 the floor's
  // five reads cost about 0.5 ms more over a full view at 1920 x 1080 @2, and the slant where 8 differs from 4 is the far
  // floor, mostly under grass)
  const tex = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, b.size, b.size);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = srgb ? 4 : 2;
    t.needsUpdate = true;
    return t;
  };
  // (T-1014: the drift's rank and lightness in the orm texture's blue and alpha, which the exported picture leaves 0
  // and 255: no extra texture and no extra read a pixel)
  let orm = b.orm;
  if (b.drift) { orm = b.orm.slice(); for (let p = 0; p < b.size * b.size; p++) { orm[p * 4 + 2] = b.drift.mask[p * 2]; orm[p * 4 + 3] = b.drift.mask[p * 2 + 1]; } }
  return { colour: tex(b.colour, true), normal: tex(b.normal, false), orm: tex(orm, false), height: tex(b.height, false) };
}

/** A lit material that lays the baked ground by place: texture coordinates are the world (x, z) over `span`, so any
 * mesh (the game's terrain) wears it without coordinates of its own. The normal picture's y runs down the rows (+z),
 * which is the world's +z here.
 * So the square does not show as a grid of repeats far off, it is laid in triangular patches (`patches` squares
 * across, default 1.7), each corner of the triangle grid throwing the picture by an offset of its own (a hash of the
 * corner), and the three throws blended by the pixel's place in its triangle, the weights raised to a power so the
 * blend is short and the ground's contrast is kept: the hex-tiling of Mikkelsen, "Practical Real-Time Hex-Tiling",
 * JCGT 11(3), 2022, on a triangle grid. Three reads of each picture a pixel in place of one.
 * T-986: with Mikkelsen's turns as well: each corner also turns the picture by its own angle, up to `turn` degrees
 * (floorTurn: 180, or 12 where ripples, furrows or rows give the floor a direction), and the normal picture's
 * read is turned back by the same angle (its x and y by the transposed turn), so a feature of the square is not
 * seen again the same way round. With offsets alone, a 4 m square's bare-soil gaps read from 25 m as one arc
 * stamped across the steppe every 4 m. */
// T-975: a large-scale variation over the laid picture, so that from 25 m up or across a hillside the ground does
// not read as one square over and over: a tiling patch noise read at three world scales that share no common period
// with each other or the square (53 m, 19.3 m and 7.9 m, the second and third turned), brightening and darkening the
// colour by up to `macro` (default 0.08) and tinting it a little toward straw where light. The "detail and macro
// texture" idea of game terrain (Andersson, "Terrain Rendering in Frostbite Using Procedural Shader Splatting",
// SIGGRAPH course 2007).
// T-978: the world patches (recipe floor.world) read the same texture: four independent tiling noises packed in its
// red, green, blue and alpha (the macro's in red), read at four fixed world scales (the macro's three and a fourth,
// 2.9 m, for small patches and the patches' grain), so the macro and every patch together cost four texture reads a
// pixel (T-975 read three a patch and one more for its grain, up to 19). A patch is one channel (the first three
// patches green, blue, alpha; a fourth red, so it follows the macro's dark and light) summed over the four scales with
// weights set by its size (worldWeights). Patches a ground does not use are compiled out.
const MACRO_N = 128, OCT = [53, 19.3, 7.9, 2.9];
// (each read's turn as the shader's mat2 (a, b, c, d) takes a place (x, z) to (a x + c z, b x + d z), and its offset)
const OCT_TURN: [number, number, number, number][] = [[1, 0, 0, 1], [0.8, -0.6, 0.6, 0.8], [0.28, 0.96, -0.96, 0.28], [0.6, -0.8, 0.8, 0.6]], OCT_OFF = [0, 0.37, 0.71, 0.13];
let macroTex: THREE.DataTexture | null = null;
let worldVals: Float32Array[] | null = null;
const worldNoises = () => (worldVals ??= [9173, 9174, 9175, 9176].map((seed) => tileNoise(seed, MACRO_N, 4)));
function groundMacro(): THREE.DataTexture {
  if (macroTex) return macroTex;
  const v = worldNoises(), n = MACRO_N, px = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 4; c++) px[i * 4 + c] = Math.round(v[c][i] * 255);
  macroTex = new THREE.DataTexture(px, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  macroTex.wrapS = macroTex.wrapT = THREE.RepeatWrapping; macroTex.magFilter = THREE.LinearFilter; macroTex.minFilter = THREE.LinearMipmapLinearFilter; macroTex.generateMipmaps = true; macroTex.needsUpdate = true;
  return macroTex;
}
/** A world patch's weights over the four scales: the patch's size s wants features about s across, which the
 * tiling noise (four lattice cells to its period, and two finer octaves) has at a period of about 6 s; each scale
 * weighs by its nearness to that in log terms, so a 5 m patch is mostly the 19.3 m and 53 m reads, a 1.5 m patch the
 * 7.9 m and 2.9 m. */
export function worldWeights(scale: number): [number, number, number, number] {
  const want = Math.log(6 * scale), w = OCT.map((p) => Math.exp(-(((Math.log(p) - want) / 0.9) ** 2)) + 0.04);
  const t = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / t) as [number, number, number, number];
}
const channelOf = (i: number) => [1, 2, 3, 0][i];
/** The world noise of patch i at a place (x, z), as the floor shader reads it (bilinear, wrapping). */
function worldNoise(i: number, scale: number, x: number, z: number): number {
  const v = worldNoises()[channelOf(i)], w = worldWeights(scale);
  let s = 0;
  for (let o = 0; o < 4; o++) { const [a, b, c, d] = OCT_TURN[o]; s += w[o] * sampleNoise(v, MACRO_N, 1, (a * x + c * z) / OCT[o] + OCT_OFF[o], (b * x + d * z) / OCT[o] + OCT_OFF[o]); }
  return s;
}
/** The threshold above which a world patch's noise lies over `share` of the ground (its quantile over 160 x 160
 * places across 400 m). */
export function worldThreshold(i: number, scale: number, share: number): number {
  if (share >= 1) return -1;
  if (share <= 0) return 2;
  const v: number[] = [];
  for (let j = 0; j < 160; j++) for (let k = 0; k < 160; k++) v.push(worldNoise(i, scale, k * 2.5 + 0.37, j * 2.5 + 0.61));
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor((1 - share) * v.length))];
}

/** T-982: sets the feet of up to 8 trunks or rocks on a ground material (createGroundMaterial): discs (x, z, radius m)
 * round which the floor darkens, out to 2.6 radii. */
export function setGroundFeet(m: THREE.Material, discs: { x: number; z: number; radius: number }[]): void {
  const f = m.userData.gcFeet as { value: THREE.Vector4[] } | undefined, n = m.userData.gcFeetN as { value: number } | undefined;
  if (!f || !n) return;
  n.value = Math.min(8, discs.length);
  for (let i = 0; i < n.value; i++) f.value[i].set(discs[i].x, discs[i].z, discs[i].radius, 0);
}

export function createGroundMaterial(b: BakedGround, textures = groundTextures(b), options: { normalScale?: number; patches?: number; macro?: number; world?: GroundRecipe['floor']['world']; graze?: GroundRecipe['floor']['graze']; turn?: number } = {}): THREE.MeshStandardMaterial {
  // (WebGPU, T-1115: the TSL floor, tsl/ground.ts, handed what this file works out on the CPU for the shader)
  if (gpuHooks.groundFloor) {
    const Wg = (options.world ?? []).slice(0, 4);
    return gpuHooks.groundFloor(b, textures, options, { macro: groundMacro(), thresholds: Wg.map((q, i) => worldThreshold(i, q.scale, q.share)), weights: [0, 1, 2, 3].map((i) => worldWeights(Wg[i]?.scale ?? 1)) }) as THREE.MeshStandardMaterial;
  }
  const m = new THREE.MeshStandardMaterial({ map: textures.colour, normalMap: textures.normal, aoMap: textures.orm, roughnessMap: textures.orm, roughness: 1, metalness: 0 });
  m.normalScale.set(options.normalScale ?? 1, options.normalScale ?? 1);
  // (the colour is blended from all three throws; the normal and orm pictures are read once, at the throw that weighs
  // most: with the weights raised to the fifth power one throw nearly always dominates, and a normal's or roughness's
  // step where two throws meet does not show as a colour's would. Five reads a pixel in place of three, not nine.)
  const patches = options.patches ?? 1.7;
  const tri = (pic: string) => (patches > 0 ? `(texture2D(${pic}, gcR0 * vGcPlace + gcO0) * gcW.x + texture2D(${pic}, gcR1 * vGcPlace + gcO1) * gcW.y + texture2D(${pic}, gcR2 * vGcPlace + gcO2) * gcW.z)` : `texture2D(${pic}, vGcPlace)`);
  const one = (pic: string) => (patches > 0 ? `texture2D(${pic}, gcRM * vGcPlace + gcOM)` : `texture2D(${pic}, vGcPlace)`);
  const W = (options.world ?? []).slice(0, 4), lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const D = b.drift && patches > 0 ? b.drift : null;
  m.defines = { GC_WORLD: W.length, GC_GRAZE: options.graze ? 1 : 0, GC_DRIFT: D ? 1 : 0 };
  // (T-982: the feet of trunks and rocks standing on the floor (setFeet, up to 8 discs: x, z, radius): the floor darkened
  // round each, from 0.55 at the disc's edge to none at 2.6 radii, the light the trunk and its roots take from the sky
  // there, so a trunk does not meet a sunlit or evenly lit floor on a hard line. Ambient occlusion of a cylinder on a
  // plane, after Zhukov, Iones and Kronin, "An ambient light illumination model", 1998 (obscurance falling off with the
  // distance to the occluder), reduced to a radial ramp.)
  const feet = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) }, feetN = { value: 0 };
  m.userData.gcFeet = feet; m.userData.gcFeetN = feetN;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGcFeet = feet; shader.uniforms.uGcFeetN = feetN;
    shader.uniforms.uGcGraze = { value: new THREE.Vector4(...(options.graze ? new THREE.Color(options.graze.colour).toArray() : [1, 1, 1]), options.graze?.amount ?? 1) };
    shader.uniforms.uGcSpan = { value: b.span };
    shader.uniforms.uGcPatch = { value: Math.max(1e-3, patches) };
    shader.uniforms.uGcTurn = { value: ((options.turn ?? 180) * Math.PI) / 180 };
    shader.uniforms.uGcMacro = { value: groundMacro() };
    shader.uniforms.uGcMacroAmp = { value: options.macro ?? 0.08 };
    shader.uniforms.uGcWCol = { value: Array.from({ length: 8 }, (_, k) => { const q = W[k >> 1]; return q ? new THREE.Color(q.colours[Math.min(q.colours.length - 1, k & 1)]) : new THREE.Color(); }) };
    shader.uniforms.uGcWPar = { value: Array.from({ length: 4 }, (_, i) => { const q = W[i]; return q ? new THREE.Vector4(worldThreshold(i, q.scale, q.share), 0, Math.max(0.004, 0.2 * (q.soft ?? 0.3)), 1) : new THREE.Vector4(2, 1, 0.01, 0); }) };
    shader.uniforms.uGcWW = { value: Array.from({ length: 4 }, (_, i) => new THREE.Vector4(...worldWeights(W[i]?.scale ?? 1))) };
    shader.uniforms.uGcWSurf = { value: Array.from({ length: 4 }, (_, i) => new THREE.Vector2(W[i]?.rough ?? -1, W[i]?.flat ?? 0)) };
    shader.uniforms.uGcMeanLum = { value: Math.max(0.005, lum(b.meanColour.linear)) };
    // (T-1014: the drifts: amount, hue, the picture's texels a span, and the two fill colours; the lattice's warp in
    // squares, a quarter of a patch and at most 3 m)
    shader.uniforms.uGcDrift = { value: new THREE.Vector4(D?.amount ?? 0, D?.hue ?? 0, b.size, 0) };
    shader.uniforms.uGcFillA = { value: new THREE.Vector3(...(D?.fill[0] ?? [0, 0, 0])) };
    shader.uniforms.uGcFillB = { value: new THREE.Vector3(...(D?.fill[1] ?? [0, 0, 0])) };
    shader.uniforms.uGcWarp = { value: Math.min(3, 0.25 * patches * b.span) / b.span };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uGcSpan;\nvarying vec2 vGcPlace;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGcPlace = (modelMatrix * vec4(transformed, 1.0)).xz / uGcSpan;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vGcPlace;
uniform float uGcPatch, uGcMacroAmp, uGcSpan, uGcMeanLum, uGcTurn, uGcWarp;
uniform vec4 uGcDrift;
uniform vec3 uGcFillA, uGcFillB;
uniform sampler2D uGcMacro;
uniform vec3 uGcWCol[8];
uniform vec4 uGcWPar[4], uGcWW[4];
uniform vec2 uGcWSurf[4];
uniform vec4 uGcFeet[8];
uniform int uGcFeetN;
uniform vec4 uGcGraze;
float gcWRough = -1.0, gcWFlat = 0.0, gcDrop = 0.0;
vec2 gcThrow(vec2 c) { return fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5453); }
mat2 gcTurnOf(vec2 c) { float a = (fract(sin(dot(c, vec2(419.2, 371.9))) * 43758.5453) - 0.5) * 2.0 * uGcTurn; float co = cos(a), si = sin(a); return mat2(co, si, -si, co); }
mat2 gcRM = mat2(1.0);`)
      .replace('#include <map_fragment>', patches <= 0 ? `vec4 sampledDiffuseColor = texture2D(map, vGcPlace);\ndiffuseColor *= sampledDiffuseColor;` : `vec2 gcWp = vGcPlace * uGcSpan;
// (the four reads at the four world scales, each turned and offset so no lattice lines up: see groundMacro)
vec4 gcN0 = texture2D(uGcMacro, gcWp / 53.0), gcN1 = texture2D(uGcMacro, mat2(0.8, -0.6, 0.6, 0.8) * gcWp / 19.3 + 0.37);
vec4 gcN2 = texture2D(uGcMacro, mat2(0.28, 0.96, -0.96, 0.28) * gcWp / 7.9 + 0.71);
// (T-1014: the patches' triangle lattice warped by the two slow noises, up to uGcWarp squares, so its triangles are
// of many sizes and shapes and the hand-over lines between throws are not straight: domain warping, after Perlin and
// Hoffert, "Hypertexture", SIGGRAPH 1989. Only the lattice moves; each throw still reads the picture by place.)
vec2 gcS = mat2(1.0, 0.0, -0.57735027, 1.15470054) * ((vGcPlace + (vec2(gcN0.r, gcN1.r) - 0.5) * 2.0 * uGcWarp) / uGcPatch);
vec2 gcI = floor(gcS), gcF = fract(gcS);
vec3 gcW; vec2 gcC0, gcC1, gcC2;
if (gcF.x + gcF.y < 1.0) { gcW = vec3(1.0 - gcF.x - gcF.y, gcF.x, gcF.y); gcC0 = gcI; gcC1 = gcI + vec2(1.0, 0.0); gcC2 = gcI + vec2(0.0, 1.0); }
else { gcW = vec3(gcF.x + gcF.y - 1.0, 1.0 - gcF.y, 1.0 - gcF.x); gcC0 = gcI + vec2(1.0); gcC1 = gcI + vec2(1.0, 0.0); gcC2 = gcI + vec2(0.0, 1.0); }
gcW = pow(gcW, vec3(5.0)); gcW /= gcW.x + gcW.y + gcW.z;
vec2 gcO0 = gcThrow(gcC0), gcO1 = gcThrow(gcC1), gcO2 = gcThrow(gcC2);
vec2 gcOM = gcW.x > max(gcW.y, gcW.z) ? gcO0 : gcW.y > gcW.z ? gcO1 : gcO2;
mat2 gcR0 = gcTurnOf(gcC0), gcR1 = gcTurnOf(gcC1), gcR2 = gcTurnOf(gcC2);
gcRM = gcW.x > max(gcW.y, gcW.z) ? gcR0 : gcW.y > gcW.z ? gcR1 : gcR2;
vec4 sampledDiffuseColor = ${tri('map')};
diffuseColor *= sampledDiffuseColor;
vec4 gcOrm = ${one('roughnessMap')};
#if GC_DRIFT > 0
// T-1014: the floor's second scale. Over drifts some 10 to 40 m across (the slow noises, never repeating with the
// square) a share of the square's pieces, the highest ranked first (the orm picture's blue), take the fill colour
// with their own light and dark kept (its alpha: the pixel's lightness over its layer's mean). keep: the rank above
// which a piece is recoloured, from 1 (as baked) down to 1 - amount. Near, the threshold is taken per pixel; far,
// where a texel of the picture's small mip levels averages several pieces and the soil, the averaged rank no longer
// says which piece lies there, so the recoloured share is taken in the mean: (pieces' cover, twice the mean rank) x
// (1 - keep). The two are crossed over by the mip level. Threshold masks over a ranked set, as in the stochastic
// transparency used for the rims (Enderton and others, 2010).
{ float gcKn = 0.55 * gcN0.b + 0.3 * gcN1.a + 0.15 * gcN2.g;
  float gcKeep = 1.0 - uGcDrift.x * (1.0 - smoothstep(0.3, 0.62, gcKn));
  float gcNear = smoothstep(gcKeep - 0.05, gcKeep + 0.05, gcOrm.b) * step(0.02, gcOrm.b);
  float gcFar = min(1.0, 2.0 * gcOrm.b) * (1.0 - gcKeep);
  vec2 gcDx = dFdx(vGcPlace) * uGcDrift.z, gcDy = dFdy(vGcPlace) * uGcDrift.z;
  float gcLod = 0.5 * log2(max(1e-6, max(dot(gcDx, gcDx), dot(gcDy, gcDy))));
  float gcD = mix(gcNear, gcFar, smoothstep(1.5, 3.5, gcLod));
  // (the recoloured piece keeps half its own light and dark, and below its occlusion and relief are eased the same
  // way, so a mat that is no longer there does not leave its holes and lumps behind as dark pocks)
  vec3 gcFill = mix(uGcFillA, uGcFillB, smoothstep(0.3, 0.7, 0.6 * gcN0.a + 0.4 * gcN1.b)) * (0.5 + 0.5 * gcOrm.a * 2.55);
  diffuseColor.rgb = mix(diffuseColor.rgb, gcFill, gcD);
  gcDrop = gcD;
  // (and the hue warmed and cooled over drifts of their own)
  float gcH = (0.6 * gcN0.g + 0.4 * gcN1.b - 0.5) * 2.0 * uGcDrift.y;
  diffuseColor.rgb *= vec3(1.0 + gcH, 1.0, 1.0 - gcH); }
#endif
{
#if GC_WORLD > 0
  vec4 gcN3 = texture2D(uGcMacro, mat2(0.6, -0.8, 0.8, 0.6) * gcWp / 2.9 + 0.13);
  float gcL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / uGcMeanLum;
  mat4 gcOct = mat4(gcN0.gbar, gcN1.gbar, gcN2.gbar, gcN3.gbar);
${W.map((_, i) => `  {
    vec4 gcP = uGcWPar[${i}];
    float gcV = dot(vec4(gcOct[0][${i}], gcOct[1][${i}], gcOct[2][${i}], gcOct[3][${i}]), uGcWW[${i}]), gcA = smoothstep(gcP.x - gcP.z, gcP.x + gcP.z, gcV);
    vec3 gcC = mix(uGcWCol[${i * 2}], uGcWCol[${i * 2 + 1}], gcOct[3][${3 - i}]) * clamp(0.35 + 0.65 * gcL, 0.4, 1.7);
    diffuseColor.rgb = mix(diffuseColor.rgb, gcC, gcA);
    if (uGcWSurf[${i}].x >= 0.0) gcWRough = mix(gcWRough < 0.0 ? 1.0 : gcWRough, uGcWSurf[${i}].x, gcA);
    gcWFlat = max(gcWFlat, uGcWSurf[${i}].y * gcA);
  }
`).join('')}#endif
  float gcM = gcN0.r + 0.6 * gcN1.r + 0.35 * gcN2.r - 0.97;
  diffuseColor.rgb *= 1.0 + uGcMacroAmp * gcM * 1.6;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 1.0, 0.86), clamp(gcM * 1.5, 0.0, 1.0) * uGcMacroAmp * 3.0);
  for (int gcK = 0; gcK < 8; gcK++) {
    if (gcK >= uGcFeetN) break;
    float gcD = length(gcWp - uGcFeet[gcK].xy) / max(1e-3, uGcFeet[gcK].z);
    diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(1.0, 2.6, gcD));
  }
#if GC_GRAZE > 0
  // (T-982: seen at a grazing angle the floor goes over to the sward's side-on colour, floor.graze: from a sine of
  // 0.12 (7 degrees, 14 m from an eye 1.7 m up) to 0.03 (2 degrees, 57 m), where the field has thinned away)
  // (its light and dark kept: the colour times the pixel's lightness against the floor's mean)
  diffuseColor.rgb = mix(diffuseColor.rgb, uGcGraze.rgb * clamp(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / uGcMeanLum, 0.6, 1.4), uGcGraze.a * (1.0 - smoothstep(0.03, 0.12, abs(dot(normalize(vNormal), normalize(vViewPosition))))));
#endif
  }`)
      .replace('#include <roughnessmap_fragment>', `${patches > 0 ? '' : `vec4 gcOrm = ${one('roughnessMap')};`}\nfloat roughnessFactor = gcWRough >= 0.0 ? mix(roughness * gcOrm.g, gcWRough, 0.85) : roughness * gcOrm.g;`)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= mix(gcOrm.r, 1.0, 0.6 * gcDrop);')
      // (a frame on the surface's own world normal N, its first axis the world's +x laid on the surface and its second
      // N's cross with that, which is +z on level ground; so the picture tilts with a slope)
      .replace('#include <normal_fragment_maps>', `vec3 gcN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
vec3 gcX = normalize(vec3(1.0, 0.0, 0.0) - gcN * gcN.x + vec3(0.0, 0.0, 1e-4));
vec3 gcZ = cross(gcX, gcN);
vec3 gcT = ${one('normalMap')}.xyz * 2.0 - 1.0;
gcT.xy = transpose(gcRM) * gcT.xy;
gcT.xy *= normalScale * (1.0 - 0.8 * gcWFlat) * (1.0 - 0.5 * gcDrop);
normal = normalize((viewMatrix * vec4(gcX * gcT.x + gcZ * gcT.y + gcN * gcT.z, 0.0)).xyz);`);
  };
  m.customProgramCacheKey = () => `foliage-ground-floor-8-${patches > 0 ? 1 : 0}-${W.length}${options.graze ? '-g' : ''}${D ? '-d' : ''}`;
  // (an aoMap and normalMap need uv attributes to compile their chunks' varyings; the place stands in for them)
  m.userData.groundSpan = b.span;
  return m;
}
