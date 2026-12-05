// Ground cover under WebGPU (T-1115): the TSL stand-ins for the GLSL in ground-bake.ts and ground-flecks.ts, and the
// floor bake's draws and read-backs on a WebGPURenderer. A translation of this project's own GLSL, part by part, in
// the same order; read the comments there for the why of each step. Hooks (gpu-hooks.ts), each called from the
// classic file beside the line it stands in for:
//   groundData      dataMaterial: the bake's data pass (height, normal, roughness; occlusion, cover, rim distance and
//                   the piece's place in mode 1), a plain NodeMaterial with its own vertex and fragment output;
//   groundDissolve  dissolving: a laid piece's rim dissolved by a grained threshold (stochastic transparency after
//                   Enderton, Sintorn, Shirley and Luebke, "Stochastic Transparency", I3D 2010). Marks the material;
//                   groundBake applies it once every colour material is a node material;
//   groundBake      the colour pass and the three data passes into RenderTargets, read back with
//                   readRenderTargetPixelsAsync, rows turned to WebGL's order so the CPU code after is unchanged;
//   groundFloor     createGroundMaterial: the baked square laid by place in hex-tiled throws (Mikkelsen, "Practical
//                   Real-Time Hex-Tiling", JCGT 11(3), 2022), the macro variation (Andersson, "Terrain Rendering in
//                   Frostbite Using Procedural Shader Splatting", 2007), world patches, drifts, the feet of trunks
//                   (Zhukov, Iones and Kronin, "An ambient light illumination model", 1998) and the grazing colour;
//   groundFlecks    createFlecks' material: a flower head as a quad turned to the eye, kept by its share of coverage
//                   (Cook, Halstead, Planck and Ryu, "Stochastic Simplification of Aggregate Detail", 2007).
// This file belongs with the WebGPU entry (it imports ./output and ../gpu-plain, which must exist once per page); the
// ground's own entry reaches it only through the hook table. registerGroundGPU() fills the table.
import * as THREE from 'three';
import { MeshLambertNodeMaterial, MeshStandardNodeMaterial, NodeMaterial, type WebGPURenderer } from 'three/webgpu';
import * as tsl from 'three/tsl';
import { gpuHooks } from '../index';
import { withOutput, screenOutput } from './output';
import { adoptPlain } from '../gpu-plain';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
// (TSL's TypeScript types reject a lot of valid graphs: the functions are taken untyped, as tsl/field.ts does)
const {
  Discard, Fn, If, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, cross, dFdx, dFdy, dot, float,
  floor, fract, length, log2, mat3, mat4, max, min, mix, modelWorldMatrix, normalViewGeometry, normalize, positionViewDirection,
  positionWorld, pow, property, reference, select, sin, smoothstep, sqrt, step, texture, uniformArray, varying, vec2, vec3, vec4,
  instancedBufferAttribute, instancedDynamicBufferAttribute,
} = tsl as N;

type U = { value: N };
type Rims = { uniforms: Record<string, U> };

/** An InstancedMesh's own matrix as a node (null for a plain mesh): its four columns read as views of the mesh's
 * instanceMatrix, so they share its GPU buffer and follow its updates. The GLSL reads `instanceMatrix` itself where
 * three.js's instancing would hand over a normal transformed by the inverse transpose; here as there, the plain one. */
function instanceMatrixOf(object: N): N | null {
  const im = object?.isInstancedMesh ? (object.instanceMatrix as THREE.InstancedBufferAttribute) : null;
  if (!im) return null;
  const f = im.usage === THREE.DynamicDrawUsage ? instancedDynamicBufferAttribute : instancedBufferAttribute;
  return mat4(...[0, 4, 8, 12].map((o) => f(new THREE.InterleavedBufferAttribute(im as N, 4, o))));
}

/** The rim's dissolve test (ground-bake.ts DISSOLVE_BODY): discards where the piece's coverage at its rim falls under
 * the fine grain. `off` the place from the piece's foot over its scaled reach, `w` the world (x, z). */
function dissolveTest(u: Record<string, U>, off: N, w: N): void {
  const r = (k: string, t = 'float') => reference('value', t, u[k]);
  const span = r('uGcSpanD'), edge = r('uGcEdge');
  const coarse = texture(u.uGcCoarse.value, w.div(span)).r, fine = texture(u.uGcFine.value, w.div(span).mul(r('uGcFineRep'))).r;
  const t = length(off).add(edge.mul(1.2).mul(coarse.sub(0.5)));
  const a = float(1).sub(smoothstep(float(1).sub(edge), 1, t));
  If(a.lessThan(fine.mul(0.98).add(0.01)), () => { Discard(); });
}

// ---- the data pass (dataMaterial) ----
let dataKeys = 0;
class GroundDataMaterial extends NodeMaterial {
  uniforms!: Record<string, U>;
  uniformsNeedUpdate = false;
  gcRims: Rims | null = null;
  setup(builder: N) {
    const u = this.uniforms, r = (k: string, t = 'float') => reference('value', t, u[k]);
    // (the vertex: the place and normal by the instance's matrix, if any, then the model's: as the GLSL)
    const im = instanceMatrixOf(builder.object);
    let p: N = vec4(attribute('position', 'vec3'), 1), n: N = attribute('normal', 'vec3');
    if (im) { p = im.mul(p); n = mat3(im).mul(n); }
    const w = modelWorldMatrix.mul(p);
    this.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(w));
    const vY = varying(w.y, 'vGcY'), vN = varying(normalize(mat3(modelWorldMatrix).mul(n)), 'vGcN');
    const vUv = varying(attribute('uv', 'vec2'), 'vGcUv'), vOcc = varying(attribute('occlusion', 'float'), 'vGcOcc');
    const reach = u.uGcReach.value as number;
    const vW = varying(w.xz, 'vGcW');
    const vOff = varying(w.xz.sub(modelWorldMatrix.element(3).xz).div(max(1e-4, r('uGcReach').mul(length(modelWorldMatrix.element(0).xyz)))), 'vGcOff');
    const map = u.uGcMap.value as THREE.Texture | null, cut = u.uGcCut.value as number, rims = this.gcRims;
    this.fragmentNode = Fn(() => {
      if (rims) dissolveTest(u, vOff, vW);
      // (sampled outside the If: WGSL wants its derivatives in uniform control flow)
      if (map && cut > 0) { const a = texture(map, vUv).a; If(a.lessThan(r('uGcCut')), () => { Discard(); }); }
      const n0 = normalize(vN), nn = select(n0.y.lessThan(0), n0.negate(), n0);
      const soil = r('uGcSoil');
      const m0 = vec4(vY, nn.x, nn.z, r('uGcRough'));
      const m1 = vec4(select(soil.greaterThan(0.5), 1, clamp(vOcc, 0, 1)), float(1).sub(soil), reach > 0 ? length(vOff) : 0, reach > 0 ? r('uGcId').add(2) : 1);
      // (mode 2: drawn for its depth only, writing the clear colour: see groundBake's grass pass)
      return select(r('uGcMode').greaterThan(1.5), vec4(0), select(r('uGcMode').lessThan(0.5), m0, m1));
    })();
    return super.setup(builder);
  }
}

/** dataMaterial's stand-in (same arguments). The callers set `uniforms.uGcMode`, `uniforms.uGcId`, `visible`,
 * `colorWrite`: the same plain objects drive this material. */
function groundData(src: THREE.Material | null, roughness: number, soil: boolean, reach = 0, rims: Rims | null = null): THREE.Material {
  const s = src as N;
  // (a leaf's atlas is kept off `map` under WebGPU, on userData.textures: tsl/leaf.ts)
  const map: THREE.Texture | null = s?.map ?? s?.userData?.textures?.[0] ?? null, cut = map ? (s.alphaTest || 0.5) : 0;
  const m = new GroundDataMaterial();
  m.side = THREE.DoubleSide;
  m.fog = false;
  m.uniforms = { uGcMap: { value: map }, uGcCut: { value: cut }, uGcRough: { value: roughness }, uGcMode: { value: 0 }, uGcSoil: { value: soil ? 1 : 0 }, uGcReach: { value: reach }, uGcId: { value: 0 }, ...(reach > 0 && rims ? rims.uniforms : {}) };
  m.gcRims = reach > 0 && rims ? rims : null;
  m.name = 'ground-data';
  // (a program of its own: three.js shares a built node graph between materials whose graphs hash alike, and with it
  // the uniform nodes, which then read the first material's objects (its reach, cut, roughness, map). Seen as the
  // oak-wood's and bog's rims dissolved by another litter's reach. A bake has a few dozen of these.)
  const key = `ground-data-${++dataKeys}`;
  m.customProgramCacheKey = () => key;
  return m as unknown as THREE.Material;
}

/** dissolving's stand-in: the material is marked (its reach and the rims) and returned as it is; groundBake applies
 * the test once the colour materials are node materials (a classic one is swapped for its plain stand-in first). The
 * bake's plants are its own, grown for it alone, so the material is not shared with anything else. */
function groundDissolve(m: THREE.Material, reach: number, rims: Rims): THREE.Material {
  m.userData.gcDissolve = { reach, rims };
  return m;
}

/** Puts the rim test in front of a node material's own colour setup (the leaf material overrides setupDiffuseColor
 * and never reaches three's maskNode, so the test goes in here). */
function applyDissolve(m: N): void {
  const d = m.userData?.gcDissolve as { reach: number; rims: Rims } | undefined;
  if (!d || m.gcDissolved) return;
  m.gcDissolved = true;
  const reachU = { value: d.reach };
  const before = m.setupDiffuseColor.bind(m);
  m.setupDiffuseColor = (builder: N) => {
    const w = positionWorld.xz;
    const off = w.sub(modelWorldMatrix.element(3).xz).div(max(1e-4, reference('value', 'float', reachU).mul(length(modelWorldMatrix.element(0).xyz))));
    dissolveTest(d.rims.uniforms, off, w);
    return before(builder);
  };
  // (and a program of its own, for the same reason as the data materials': its reach is its own)
  const key = `${m.customProgramCacheKey()}-gcrim-${++dataKeys}`;
  m.customProgramCacheKey = () => key;
  m.needsUpdate = true;
}

/** Turns rows over (WebGPU reads a picture from its top row, WebGL from its bottom). */
function flipRows<T extends Uint8Array | Float32Array>(a: T, S: number): T {
  const row = S * 4, out = new (a.constructor as new (n: number) => T)(a.length);
  for (let j = 0; j < S; j++) out.set(a.subarray((S - 1 - j) * row, (S - j) * row), j * row);
  return out;
}

/** A bake material drawn under a projection mirrored top to bottom (groundBake's colour pass): its screen-space
 * derivatives in y are turned back, so a tangent frame built from them (the blades' fibre tilt, leaf-grit.ts fwTilt)
 * keeps its hand. three.js writes TSL's dFdy as `- dpdy` (GL's y up against WebGPU's y down); here it is `dpdy`. In a
 * program of its own, so a look-alike material drawn the right way up never shares it. The bake's materials are its
 * own (its plants are grown for it alone). */
function mirrorDerivatives(m: N): void {
  if (!m?.isNodeMaterial || m.gcMirrored) return;
  m.gcMirrored = true;
  const setup = m.setup.bind(m);
  m.setup = (builder: N) => {
    const get = builder.getMethod.bind(builder);
    builder.getMethod = (method: string, output: string | null = null) => (method === 'dFdy' ? 'dpdy' : get(method, output));
    return setup(builder);
  };
  const key = `${m.customProgramCacheKey()}-gcmirror-${++dataKeys}`;
  m.customProgramCacheKey = () => key;
  m.needsUpdate = true;
}

type Swap = { mesh: THREE.Mesh; colour: THREE.Material | THREE.Material[]; data: N };
/** The bake's draws on a WebGPURenderer: the colour pass (the plants' own node materials, a classic one swapped for
 * its plain stand-in), then the data passes, each read back; rows given in WebGL's order. The renderer's state is put
 * back after. Outputs linear (screenOutput 0), as WebGL's bake into a render target is. */
async function groundBake(renderer: WebGPURenderer, scene: THREE.Scene, cam: THREE.Camera, S: number, swaps: Swap[], datas: N[], grassData: N[]): Promise<{ colourRaw: Uint8Array; dataA: Float32Array; dataB: Float32Array; dataC: Float32Array }> {
  adoptPlain(renderer, scene);
  for (const s of swaps) { s.colour = s.mesh.material; for (const m of [s.colour].flat()) applyDissolve(m); }
  const prev = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadow: renderer.shadowMap.enabled, out: screenOutput.value };
  renderer.autoClear = true; renderer.shadowMap.enabled = false; screenOutput.value = 0;
  const colourRT = new THREE.RenderTarget(S, S, { samples: 4, colorSpace: THREE.SRGBColorSpace, type: THREE.UnsignedByteType });
  const dataRT = new THREE.RenderTarget(S, S, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  try {
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(colourRT);
    // (T-1146: the colour pass drawn upside down, as WebGL draws it. WebGL through ANGLE (Metal here) keeps GL's
    // bottom-up rows in a render target by drawing the picture upside down in the native framebuffer, and so the four
    // multisample points fall mirrored against the scene. The floor's blades are thinner than a texel and lie many deep,
    // so which blade a sample point sees, and so the resolved colour, depends on where the points fall: drawn the right
    // way up, WebGPU's meadow had the same blades in the same places but differed texel by texel (6.87 of 255; a test
    // colouring each texel by its blade's height, 4.72). So: the camera's top and bottom swapped (the picture mirrored,
    // its rows then already in WebGL's order, so not turned); every mesh marked as mirrored for this draw, so three.js
    // turns its front face (WebGPUBackend and WebGPUPipelineUtils read the sign of matrixWorld's determinant), and
    // culling and front_facing are as drawn the right way up; and dFdy turned back in each material (mirrorDerivatives).
    // Meadow then 0.04. The data passes have one sample a texel and matched already: drawn as they were, rows turned.)
    const mirrored = (cam as THREE.OrthographicCamera).clone();
    [mirrored.top, mirrored.bottom] = [mirrored.bottom, mirrored.top];
    mirrored.updateProjectionMatrix();
    const marked: THREE.Matrix4[] = [];
    scene.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const w = o.matrixWorld as N;
      w.determinantAffine = () => -THREE.Matrix4.prototype.determinantAffine.call(w);
      marked.push(w);
      for (const m of [(o as THREE.Mesh).material].flat()) mirrorDerivatives(m);
    });
    try { renderer.render(scene, mirrored); } finally { for (const m of marked) delete (m as N).determinantAffine; }
    const colourRaw = new Uint8Array((await renderer.readRenderTargetPixelsAsync(colourRT, 0, 0, S, S)) as Uint8Array);
    for (const s of swaps) s.mesh.material = s.data;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(dataRT); renderer.render(scene, cam);
    const dataA = flipRows(new Float32Array((await renderer.readRenderTargetPixelsAsync(dataRT, 0, 0, S, S)) as Float32Array), S);
    for (const d of datas) d.uniforms.uGcMode.value = 1;
    renderer.render(scene, cam);
    const dataB = flipRows(new Float32Array((await renderer.readRenderTargetPixelsAsync(dataRT, 0, 0, S, S)) as Float32Array), S);
    let dataC = new Float32Array(grassData.length ? S * S * 4 : 0);
    if (grassData.length) {
      // (the others drawn for their depth, writing zeros, the clear colour, rather than with colorWrite off: under WebGPU
      // the colour still reached the target and their mode-1 green read as grass, cliff-top-turf 246,312 grass texels
      // against WebGL's 144,146)
      for (const d of datas) d.uniforms.uGcMode.value = 2;
      for (const d of grassData) { d.visible = true; d.uniforms.uGcMode.value = 1; }
      renderer.render(scene, cam);
      dataC = flipRows(new Float32Array((await renderer.readRenderTargetPixelsAsync(dataRT, 0, 0, S, S)) as Float32Array), S);
    }
    return { colourRaw, dataA, dataB, dataC };
  } finally {
    for (const s of swaps) s.mesh.material = s.colour;
    renderer.setRenderTarget(prev.target); renderer.setClearColor(prev.clear, prev.alpha); renderer.autoClear = prev.auto; renderer.shadowMap.enabled = prev.shadow;
    screenOutput.value = prev.out;
    colourRT.dispose(); dataRT.dispose();
  }
}

// ---- the floor (createGroundMaterial) ----
interface FloorOptions { normalScale?: number; patches?: number; macro?: number; world?: { colours: string[]; scale: number; share: number; soft?: number; rough?: number; flat?: number }[]; graze?: { colour: string; amount?: number }; turn?: number }
/** What createGroundMaterial works out on the CPU for the shader (the macro texture, the world patches' thresholds and
 * weights), handed over so this file needs nothing of the ground's entry. */
export interface FloorExtra { macro: THREE.Texture; thresholds: number[]; weights: [number, number, number, number][] }
type Baked = { span: number; size: number; meanColour: { linear: [number, number, number] }; drift?: { fill: [[number, number, number], [number, number, number]]; amount: number; hue: number } };
type Textures = { colour: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture; height: THREE.Texture };

const lumOf = (c: N) => dot(c, vec3(0.2126, 0.7152, 0.0722));
/** GLSL mat2(a, b, c, d) * v (columns (a, b) and (c, d)). */
const turn2 = (a: number, b: number, c: number, d: number, v: N) => vec2(v.x.mul(a).add(v.y.mul(c)), v.x.mul(b).add(v.y.mul(d)));

function groundFloor(b: Baked, textures: Textures, options: FloorOptions = {}, extra: FloorExtra): THREE.MeshStandardMaterial {
  const m = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  m.normalScale.set(options.normalScale ?? 1, options.normalScale ?? 1);
  const patches = options.patches ?? 1.7, W = (options.world ?? []).slice(0, 4), lum3 = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const D = b.drift && patches > 0 ? b.drift : null;
  const feet = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) }, feetN = { value: 0 };
  m.userData.gcFeet = feet; m.userData.gcFeetN = feetN; m.userData.groundSpan = b.span;
  const span = b.span, patch = Math.max(1e-3, patches), turnA = ((options.turn ?? 180) * Math.PI) / 180, amp = options.macro ?? 0.08;
  const meanLum = Math.max(0.005, lum3(b.meanColour.linear)), warp = Math.min(3, 0.25 * patches * b.span) / b.span;
  const feetA = uniformArray(feet.value, 'vec4'), feetNU = reference('value', 'float', feetN);
  const graze = options.graze ? new THREE.Vector4(...new THREE.Color(options.graze.colour).toArray(), options.graze.amount ?? 1) : null;
  const { colour: mapT, normal: normalT, orm: ormT } = textures, macro = extra.macro;
  // (what the colour works out and the roughness, occlusion and normal read after it: shared through properties, set
  // in the colour node, which three.js builds first)
  const pOrm = property('vec4', 'gcOrm'), pUvM = property('vec2', 'gcUvM'), pCo = property('float', 'gcCo'), pSi = property('float', 'gcSi');
  const pDrop = property('float', 'gcDrop'), pRough = property('float', 'gcWRough'), pFlat = property('float', 'gcWFlat');
  const place = positionWorld.xz.div(span);
  m.colorNode = Fn(() => {
    pRough.assign(-1); pFlat.assign(0); pDrop.assign(0); pCo.assign(1); pSi.assign(0);
    if (patches <= 0) {
      pUvM.assign(place);
      pOrm.assign(texture(ormT, place));
      return texture(mapT, place);
    }
    const wp = place.mul(span);
    const n0 = texture(macro, wp.div(53)).toVar(), n1 = texture(macro, turn2(0.8, -0.6, 0.6, 0.8, wp).div(19.3).add(0.37)).toVar();
    const n2 = texture(macro, turn2(0.28, 0.96, -0.96, 0.28, wp).div(7.9).add(0.71)).toVar();
    // (the triangle lattice, warped)
    const q = place.add(vec2(n0.r, n1.r).sub(0.5).mul(2 * warp)).div(patch);
    const s = vec2(q.x.sub(q.y.mul(0.57735027)), q.y.mul(1.15470054));
    const I = floor(s), F = fract(s), lower = F.x.add(F.y).lessThan(1);
    let w: N = select(lower, vec3(float(1).sub(F.x).sub(F.y), F.x, F.y), vec3(F.x.add(F.y).sub(1), float(1).sub(F.y), float(1).sub(F.x)));
    const c0 = select(lower, I, I.add(1)), c1 = I.add(vec2(1, 0)), c2 = I.add(vec2(0, 1));
    w = pow(w, vec3(5)).toVar();
    w = w.div(w.x.add(w.y).add(w.z)).toVar();
    const thr = (c: N) => fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))).mul(43758.5453));
    const ang = (c: N) => fract(sin(dot(c, vec2(419.2, 371.9))).mul(43758.5453)).sub(0.5).mul(2 * turnA);
    const o0 = thr(c0).toVar(), o1 = thr(c1).toVar(), o2 = thr(c2).toVar();
    const a0 = ang(c0).toVar(), a1 = ang(c1).toVar(), a2 = ang(c2).toVar();
    // (mat2(co, si, -si, co) * v)
    const rot = (a: N, v: N) => vec2(cos(a).mul(v.x).sub(sin(a).mul(v.y)), sin(a).mul(v.x).add(cos(a).mul(v.y)));
    const first = w.x.greaterThan(max(w.y, w.z)), second = w.y.greaterThan(w.z);
    const oM = select(first, o0, select(second, o1, o2)), aM = select(first, a0, select(second, a1, a2)).toVar();
    pCo.assign(cos(aM)); pSi.assign(sin(aM));
    pUvM.assign(rot(aM, place).add(oM));
    const tri = (t: THREE.Texture) => texture(t, rot(a0, place).add(o0)).mul(w.x).add(texture(t, rot(a1, place).add(o1)).mul(w.y)).add(texture(t, rot(a2, place).add(o2)).mul(w.z));
    const col = vec4(tri(mapT)).toVar();
    pOrm.assign(texture(ormT, pUvM));
    if (D) {
      // (the drifts: see the GLSL; dFdx taken here, in uniform control flow)
      const kn = n0.b.mul(0.55).add(n1.a.mul(0.3)).add(n2.g.mul(0.15));
      const keep = float(1).sub(float(D.amount).mul(float(1).sub(smoothstep(0.3, 0.62, kn))));
      const near = smoothstep(keep.sub(0.05), keep.add(0.05), pOrm.b).mul(step(0.02, pOrm.b));
      const far = min(1, pOrm.b.mul(2)).mul(float(1).sub(keep));
      const dx = dFdx(place).mul(b.size), dy = dFdy(place).mul(b.size);
      const lod = log2(max(1e-6, max(dot(dx, dx), dot(dy, dy)))).mul(0.5);
      const d = mix(near, far, smoothstep(1.5, 3.5, lod));
      const fill = mix(vec3(...D.fill[0]), vec3(...D.fill[1]), smoothstep(0.3, 0.7, n0.a.mul(0.6).add(n1.b.mul(0.4)))).mul(pOrm.a.mul(2.55).mul(0.5).add(0.5));
      col.rgb.assign(mix(col.rgb, fill, d));
      pDrop.assign(d);
      const h = n0.g.mul(0.6).add(n1.b.mul(0.4)).sub(0.5).mul(2 * D.hue);
      col.rgb.mulAssign(vec3(h.add(1), 1, float(1).sub(h)));
    }
    if (W.length) {
      const n3 = texture(macro, turn2(0.6, -0.8, 0.8, 0.6, wp).div(2.9).add(0.13));
      const L = lumOf(col.rgb).div(meanLum).toVar();
      const comp = ['g', 'b', 'a', 'r'] as const;
      W.forEach((qq, i) => {
        const th = extra.thresholds[i], soft = Math.max(0.004, 0.2 * (qq.soft ?? 0.3)), ww = extra.weights[i];
        const v = dot(vec4(n0[comp[i]], n1[comp[i]], n2[comp[i]], n3[comp[i]]), vec4(...ww));
        const a = smoothstep(th - soft, th + soft, v).toVar();
        const cA = new THREE.Color(qq.colours[0]), cB = new THREE.Color(qq.colours[Math.min(qq.colours.length - 1, 1)]);
        const c = mix(vec3(cA.r, cA.g, cA.b), vec3(cB.r, cB.g, cB.b), n3[comp[3 - i]]).mul(clamp(L.mul(0.65).add(0.35), 0.4, 1.7));
        col.rgb.assign(mix(col.rgb, c, a));
        if ((qq.rough ?? -1) >= 0) pRough.assign(mix(select(pRough.lessThan(0), 1, pRough), qq.rough, a));
        pFlat.assign(max(pFlat, a.mul(qq.flat ?? 0)));
      });
    }
    const M = n0.r.add(n1.r.mul(0.6)).add(n2.r.mul(0.35)).sub(0.97).toVar();
    col.rgb.mulAssign(M.mul(amp * 1.6).add(1));
    col.rgb.assign(mix(col.rgb, col.rgb.mul(vec3(1.06, 1, 0.86)), clamp(M.mul(1.5), 0, 1).mul(amp * 3)));
    for (let k = 0; k < 8; k++) {
      const f = feetA.element(k), d = length(wp.sub(f.xy)).div(max(1e-3, f.z));
      col.rgb.mulAssign(select(float(k).lessThan(feetNU), mix(0.55, 1, smoothstep(1, 2.6, d)), 1));
    }
    if (graze) {
      const g = abs(dot(normalize(normalViewGeometry), positionViewDirection));
      col.rgb.assign(mix(col.rgb, vec3(graze.x, graze.y, graze.z).mul(clamp(lumOf(col.rgb).div(meanLum), 0.6, 1.4)), float(graze.w).mul(float(1).sub(smoothstep(0.03, 0.12, g)))));
    }
    return col;
  })();
  m.roughnessNode = select(pRough.greaterThanEqual(0), mix(pOrm.g, pRough, 0.85), pOrm.g);
  m.aoNode = mix(pOrm.r, 1, pDrop.mul(0.6));
  // (the normal: a frame on the surface's world normal, the picture's x along world +x laid on it; the read turned back
  // by the throw's turn; to view space)
  m.normalNode = Fn(() => {
    const nW = normalize(vec4(normalViewGeometry, 0).mul(cameraViewMatrix).xyz);
    const X = normalize(vec3(1, 0, 0).sub(nW.mul(nW.x)).add(vec3(0, 0, 1e-4))), Z = cross(X, nW);
    const t = texture(normalT, pUvM).xyz.mul(2).sub(1).toVar();
    const tx = pCo.mul(t.x).add(pSi.mul(t.y)), ty = pSi.negate().mul(t.x).add(pCo.mul(t.y));
    const k = reference('normalScale', 'vec2', m).mul(float(1).sub(pFlat.mul(0.8))).mul(float(1).sub(pDrop.mul(0.5)));
    const v = X.mul(tx.mul(k.x)).add(Z.mul(ty.mul(k.y))).add(nW.mul(t.z));
    return normalize(cameraViewMatrix.mul(vec4(v, 0)).xyz);
  })();
  m.name = 'ground-floor';
  return withOutput(m) as unknown as THREE.MeshStandardMaterial;
}

// ---- the flecks (ground-flecks.ts) ----
function groundFlecks(flat: number): THREE.MeshLambertMaterial {
  const m = new MeshLambertNodeMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const pix = { value: 0.001 };
  m.userData.gcPix = pix;
  const setup = m.setup.bind(m);
  m.setup = (builder: N) => {
    const im = instanceMatrixOf(builder.object);
    let c: N = vec4(attribute('gcHead', 'vec3'), 1), sc: N = float(1), rk: N = attribute('gcRank', 'float');
    if (im) { c = im.mul(c); sc = length(im.element(0).xyz); rk = fract(rk.add(dot(im.element(3).xz, vec2(7.54877666, 5.69840291)))); }
    const wc = modelWorldMatrix.mul(c), mv = cameraViewMatrix.mul(wc);
    const r = attribute('gcSize', 'float').mul(sc), draw = max(r, mv.z.negate().mul(reference('value', 'float', pix)).mul(0.75));
    const v = normalize(cameraPosition.sub(wc.xyz)), s2 = v.y.mul(v.y), seen = sqrt(s2.add(float(flat * flat).mul(float(1).sub(s2))));
    const p = attribute('position', 'vec3');
    const clip = cameraProjectionMatrix.mul(vec4(mv.xy.add(p.xy.mul(draw)), mv.z, mv.w));
    m.vertexNode = select(rk.greaterThan(seen.mul(r.mul(r)).div(draw.mul(draw))), vec4(2, 2, 2, 1), clip);
    return setup(builder);
  };
  m.name = 'ground-flecks';
  return withOutput(m) as unknown as THREE.MeshLambertMaterial;
}

export const hooks: Partial<typeof gpuHooks> = { groundData, groundDissolve, groundBake, groundFloor, groundFlecks };

let done = false;
/** Turns the ground's factories (ground-bake.ts, ground-flecks.ts) over to the TSL versions on this page (once). */
export function registerGroundGPU(): void {
  if (done) return;
  done = true;
  Object.assign(gpuHooks, hooks);
}
