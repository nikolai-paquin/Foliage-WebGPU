// The grass field's test page (T-959): a 200 m square of rolling land from an analytic height function, a density
// mask (a winding path and a round clearing) and a tint map, and the field of one grass recipe round a walking camera.
//
//   /field.html?recipe=<grass id>&radius=<m>&density=<x>    the field (default meadow, 60 m, 1)
//     &at=<x>,<z> &head=<deg> &pitch=<deg> &eye=<m>          where the camera stands and looks (eye height above ground)
//     &path=<m/s> &t=<s>                                     walks it forward along its heading; the frame at time t
//     &w= &h= &pr=   the canvas (default 1024 x 768 at 1.5)   &wind=<0..1> &noshadow &nofog &noground
//     &beside        flat ground, a block of the detailed plant from the same recipe standing in a gap of the field
//     &measure       the field and a block of detailed plants each alone on black, the same view: mean colour and
//                    covered share of the middle of the picture, and both heights (window.__measure)
//     &bands         cover and colour by distance from eye height (2, 3, 5, 6, 10, 12 m): the field and a broad block of
//                    the detailed plant, each alone (window.__measure)
//     &gain= &sward= &through=  the field's shading terms overridden, for fitting
//     &bench=<frames> the field alone timed with GPU timer queries after compiling (window.__bench)
//     &motion        swimming and popping: the same view with the field placed for the camera and for the camera moved
//                    0.05, 0.5, 1, 2 and 8 m on, or turned 1 and 5 degrees; the share of pixels changed by third of the picture (window.__measure)
//     &nocull        the field's view test off (every sector drawn)
//     &clear=x,z,r;x,z,r  discs cleared of grass (T-970), each with a trunk standing in it
//     &windstrip=<t0>,<dt>,<n>  the field drawn at n times from t0, dt apart: the share of pixels changed between
//                    each frame and the next, by third of the picture's height and by sixth of its width (window.__measure)
//     &fullRadius=<m>  the field's fullRadius
//     &gpu           drawn by three.js's WebGPURenderer and the field's TSL materials (T-1114) instead of WebGL; the
//                    still picture, the walk and &bench work under it; &measure, &bands, &motion and &windstrip read
//                    the picture back through a render target (T-1115). Where WebGPU is missing a message, nothing drawn.
// window.__frame(t) draws the frame at time t (the walking camera's place at t) and returns the camera's position.
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { createPlant } from '@foliage/three';
import { createGrassField, bakeHeight, fieldGroundColour, fieldLook, fieldLayers, layerTuft } from '../../../packages/three/src/grass-field';

const params = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const num = (k: string, d: number) => (params.has(k) && params.get(k) !== '' ? Number(params.get(k)) : d);
const pair = (k: string, d: [number, number]): [number, number] => (params.get(k)?.split(',').map(Number) as [number, number]) ?? d;
const files = import.meta.glob('../../../plants/grass/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

const gpuOn = params.has('gpu');
const flat = params.has('beside') || params.has('measure') || params.has('bands');
/** The land: rolling hills, a steeper knoll at (50, 40), a long bank to the south-west (y metres). */
function heightAt(x: number, z: number) {
  if (flat) return 0;
  return 4 * Math.sin(x * 0.035 + 0.6) * Math.cos(z * 0.03) + 1.8 * Math.sin((x * 0.7 + z) * 0.07) + 0.5 * Math.sin(x * 0.19 + 1.3) * Math.sin(z * 0.17)
    + 10 * Math.exp(-((x - 50) ** 2 + (z - 40) ** 2) / (2 * 18 * 18));
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Where grass grows, 0..1: none on the path (z = 25 sin(0.025 x), 1.5 m each side, a metre's soft edge) or in the
 * clearing (12 m round (-30, 30), 3 m soft); in &beside, none in the 6 x 6 m block where the detailed plants stand. */
function maskAt(x: number, z: number) {
  if (params.has('beside')) return x > -0.2 && x < 6.2 && Math.abs(z) < 3.2 ? 0 : 1;
  if (flat) return 1;
  const path = smooth(1.5, 2.5, Math.abs(z - 25 * Math.sin(x * 0.025)));
  const clearing = smooth(12, 15, Math.hypot(x + 30, z - 30));
  return path * clearing;
}
/** The tint: drier and yellower on the high ground, greener in the hollows, in broad patches. */
function tintAt(x: number, z: number): [number, number, number] {
  if (flat) return [1, 1, 1];
  const t = smooth(2, 9, heightAt(x, z)), p = 0.92 + 0.08 * Math.sin(x * 0.11) * Math.sin(z * 0.09 + 1);
  return [p * (0.95 + 0.3 * t), p * (1.04 + 0.04 * t), p * (0.95 - 0.25 * t)];
}

const SIZE = 200, MIN: [number, number] = [-100, -100];
function maps() {
  const height = bakeHeight(heightAt, MIN, [SIZE, SIZE], 512);
  const n = 512, m = new Uint8Array(n * n), tint = new Uint16Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = MIN[0] + ((i + 0.5) * SIZE) / n, z = MIN[1] + ((j + 0.5) * SIZE) / n, k = j * n + i;
    m[k] = Math.round(255 * maskAt(x, z));
    const c = tintAt(x, z);
    for (let q = 0; q < 3; q++) tint[k * 4 + q] = THREE.DataUtils.toHalfFloat(c[q]);
    tint[k * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const mask = new THREE.DataTexture(m, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  const tt = new THREE.DataTexture(tint, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  for (const t of [mask, tt]) { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
  return { height, mask: { texture: mask }, tint: { texture: tt } };
}

async function main() {
  const id = params.get('recipe') ?? 'meadow';
  const key = Object.keys(files).find((k) => k.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no grass ${id}`);
  const recipe = normalise(JSON.parse(await files[key]()) as Recipe);
  const w = num('w', 1024), h = num('h', 768), pr = num('pr', 1.5);
  // (&gpu: three.js's WebGPURenderer, loaded only then; the field's materials come from the TSL hook once registerGPU
  // has run, and the page's other classic materials (ground, posts, the detailed plants) are swapped for plain node
  // materials by adoptPlain. Where WebGPU is missing: a message and nothing drawn, never a throw.)
  let gpuMod: typeof import('@foliage/three/gpu') | null = null;
  let renderer: THREE.WebGLRenderer;
  if (gpuOn) {
    gpuMod = await import('@foliage/three/gpu');
    const { WebGPURenderer } = await import('three/webgpu');
    let r: InstanceType<typeof WebGPURenderer> | null = null;
    try {
      if (await gpuMod.webgpuAvailable()) {
        r = new WebGPURenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', trackTimestamp: params.has('bench') });
        await r.init();
        if (!(r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { r.dispose(); r = null; }
      }
    } catch { r = null; }
    if (!r) {
      document.getElementById('info')!.textContent = 'This browser cannot draw WebGPU, so the field is not shown.';
      W.__gpu = false; W.__ready = true;
      return;
    }
    gpuMod.ownOutput(r);
    gpuMod.registerGPU();
    W.__gpu = true;
    renderer = r as unknown as THREE.WebGLRenderer;
  } else renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h);
  // (under &gpu the renderer stays without tone mapping: each node material tone-maps its own output, tsl/output.ts)
  if (!gpuMod) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = !params.has('noshadow');
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const sky = new THREE.Color('#a9c3d9');
  // (under &gpu the clear colour reaches the canvas as it is, with no conversion to sRGB (the renderer's output is left
  // linear, tsl/output.ts), so it is given in sRGB numbers there; the fog keeps the linear colour, as the materials convert)
  scene.background = gpuMod ? sky.clone().convertLinearToSRGB() : sky;
  if (!params.has('nofog')) scene.fog = new THREE.Fog(sky, 40, 190);
  scene.add(new THREE.HemisphereLight('#c4d6e8', '#4a4232', 1.1));
  const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
  sun.position.set(-30, 45, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 160 });
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 400);

  const { height, mask, tint } = maps();
  const groundColour = fieldGroundColour(recipe);
  const radius = num('radius', 60), density = num('density', 1);
  const clear = (params.get('clear') ?? '').split(';').filter(Boolean).map((d) => { const [x, z, r] = d.split(',').map(Number); return { x, z, radius: r }; });
  const field = createGrassField(recipe, { radius, density, height, mask, tint, groundColour, renderer, cull: !params.has('nocull'), clear, fullRadius: params.has('fullRadius') ? num('fullRadius', 4) : undefined,
    // (T-999's seed heads afar, on here at the owner's word, 2026-11-30: "Turn the seed-head fix on for the grass field page too"; `&noheadcover` gives the old haze)
    headCover: !params.has('noheadcover') });
  if (!field) throw new Error('no grass field (needs vertex texture fetch)');
  scene.add(field.object);
  // (shading terms overridden for fitting: &gain= &sward= &through=)
  // (&noheads: the seed heads not drawn, for timing them)
  if (params.has('noheads')) field.object.traverse((o) => { if (o.name.startsWith('grass-field-heads')) ((o as THREE.Mesh).material as THREE.Material).visible = false; });
  // (&depthp= the power on the far layers' depth ratio, &fargain= the far layers' gain: for fitting, T-970)
  if (params.has('depthp') || params.has('fargain') || params.has('lift')) new Set(field.object.children.map((o) => (o as THREE.Mesh).material as THREE.Material)).forEach((m) => {
    const f = m.userData.field, k = f.uLayer.value as number;
    if (params.has('lift')) f.uLift = { value: num('lift', 0) };
    if (params.has('depthp')) f.uDepth = { value: Math.min(1, f.uDepth.value) ** num('depthp', 1) };
    if (params.has('fargain') && k >= 2) f.uGain = { value: (f.uGain.value / 1.35) * num('fargain', 1.35) };
  });
  for (const [q, u] of [['gain', 'uGain'], ['sward', 'uSward'], ['through', 'uThrough']]) if (params.has(q)) new Set(field.object.children.map((o) => (o as THREE.Mesh).material as THREE.Material)).forEach((m) => { const f = m.userData.field; if (f) f[u] = { value: q === 'gain' ? f[u].value * num(q, 1) : num(q, 1) }; });

  // The ground: the same heights, the path's dirt paler and browner.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE, 400, 400).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ vertexColors: true }));
  {
    const p = ground.geometry.attributes.position, col = new Float32Array(p.count * 3), dirt = new THREE.Color('#6a5a44'), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      p.setY(i, heightAt(x, z));
      const tn = tintAt(x, z);
      c.copy(groundColour).multiply(new THREE.Color(tn[0], tn[1], tn[2])).lerp(dirt, 1 - maskAt(x, z)).toArray(col, i * 3);
    }
    ground.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    ground.geometry.computeVertexNormals();
  }
  ground.receiveShadow = true;
  if (!params.has('noground')) scene.add(ground);
  // (a few posts near the start, so the field's received shadows show)
  for (const [x, z] of [[-2, -54], [3, -50], [-5, -46]]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 2.5, 8), new THREE.MeshLambertMaterial({ color: '#5a4a3a' }));
    post.position.set(x, heightAt(x, z) + 1.2, z);
    post.castShadow = true;
    if (!flat) scene.add(post);
  }

  // (a trunk in each cleared disc)
  for (const c of clear) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(c.radius * 0.8, c.radius, 6, 16), new THREE.MeshLambertMaterial({ color: '#4a3c30' }));
    trunk.position.set(c.x, heightAt(c.x, c.z) + 2.9, c.z);
    trunk.castShadow = true;
    scene.add(trunk);
  }

  // The detailed plant from the same recipe, in a block (&beside, &measure).
  const block = new THREE.Group();
  if (params.has('bands')) {
    // (a broad block ahead of the camera, x -4.6..4.6, z 0.2..15.5: patches on a grid of step R sqrt(pi kept), kept
    // the share of the disc the detailed patch fills, as core grass.ts works it out, so the blades a square metre
    // average the recipe's density; the blades a square metre counted in the middle of one patch)
    const geo = grow(recipe), R = (recipe.structure as unknown as { patchRadius: number }).patchRadius;
    let kept = 0;
    for (let i = 0; i < 200; i++) { const x = ((i + 0.5) / 200) * 1.1, t = Math.min(1, Math.max(0, (x - 0.4) / 0.62)); kept += 2 * x * (1 - t * t * (3 - 2 * t)) * (1.1 / 200); }
    const step = R * Math.sqrt(Math.PI * kept), pos = geo.parts.blades!.positions;
    let roots = 0;
    for (let i = 0; i < pos.length / 3; i++) if (Math.abs(pos[i * 3 + 1]) < 1e-6 && Math.hypot(pos[i * 3], pos[i * 3 + 2]) < 0.4 * R) roots++;
    W.__bladesPerM2 = Math.round(roots / 2 / (Math.PI * (0.4 * R) ** 2));
    let n = 0;
    for (let x = -4.6; x <= 4.6; x += step) for (let z = 0.2; z <= 15.5; z += step) {
      const p = createPlant(geo, recipe);
      p.position.set(x, 0, z);
      p.rotation.y = (n++ * 2.39996) % (2 * Math.PI);
      p.traverse((o) => { o.receiveShadow = true; });
      block.add(p);
    }
    scene.add(block);
  } else if (flat) {
    const geo = grow(recipe);
    const n = params.has('beside') ? 7 : 9, step = params.has('beside') ? 0.95 : 1.0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const p = createPlant(geo, recipe);
      p.position.set(params.has('beside') ? 0.3 + i * step : (i - (n - 1) / 2) * step, 0, (j - (n - 1) / 2) * step);
      p.rotation.y = (i * 7 + j * 13) * 0.7;
      p.traverse((o) => { o.receiveShadow = true; });
      block.add(p);
    }
    scene.add(block);
  }

  const bands = params.has('bands');
  const at = pair('at', bands ? [0, 0] : flat ? [0, 10] : [0, -60]), head = (num('head', flat && !bands ? 180 : 0) * Math.PI) / 180, pitch = (num('pitch', bands ? -20 : -6) * Math.PI) / 180;
  const eye = num('eye', 1.7), speed = num('path', 0), wind = num('wind', 0.35);
  const fwd = new THREE.Vector3(Math.sin(head), 0, Math.cos(head));
  function place(t: number) {
    const x = at[0] + fwd.x * speed * t, z = at[1] + fwd.z * speed * t;
    camera.position.set(x, heightAt(x, z) + eye, z);
    const look = new THREE.Vector3(x + fwd.x * 10, camera.position.y + Math.tan(pitch) * 10, z + fwd.z * 10);
    if (params.has('look')) look.fromArray(params.get('look')!.split(',').map(Number));
    camera.lookAt(look);
    camera.updateMatrixWorld();
    sun.target.position.set(x, heightAt(x, z), z);
    sun.position.set(x - 30, heightAt(x, z) + 45, z + 25);
  }
  function frame(t: number) {
    place(t);
    field!.update(camera, t, wind);
    block.children.forEach((p) => (p as unknown as { update(t: number, s: number): void }).update(t, wind));
    renderer.render(scene, camera);
    return camera.position.toArray();
  }
  W.__frame = frame;
  const info = document.getElementById('info')!;
  const s = field.stats;
  info.textContent = `${id}  radius ${radius} m  density ${density}  layers ${s.layers.map((l) => `${l.cell.toFixed(2)}m/${l.reach.toFixed(0)}m`).join(' ')}\n${s.drawCalls} draws  ${(s.triangles / 1000).toFixed(0)}k triangles  ${(s.instances / 1000).toFixed(1)}k tufts`;
  if (params.has('noinfo') || params.has('measure') || params.has('bench')) info.style.display = 'none';
  if (gpuMod) {
    gpuMod.adoptPlain(renderer as never, scene);
    await (renderer as unknown as { compileAsync(s: THREE.Scene, c: THREE.Camera): Promise<void> }).compileAsync(scene, camera);
  } else renderer.compile(scene, camera);
  // (the pixel-reading modes below read the picture just drawn: on WebGL from the canvas; under &gpu (T-1115) the same
  // view drawn again into a render target of the canvas's size, multisampled as the canvas is, its materials writing
  // their screen output (tone-mapped sRGB bytes, screenOutput left at 1), read back with readRenderTargetPixelsAsync and
  // its rows turned over to WebGL's order, bottom row first)
  const bufSize = () => { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); return [v.x, v.y] as const; };
  let grabRT: THREE.RenderTarget | null = null;
  const grabPixels = async (bw: number, bh: number): Promise<Uint8Array> => {
    const px = new Uint8Array(bw * bh * 4);
    if (!gpuMod) { const gl = renderer.getContext(); gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; }
    const r = renderer as unknown as { setRenderTarget(t: THREE.RenderTarget | null): void; render(s: THREE.Scene, c: THREE.Camera): void; readRenderTargetPixelsAsync(t: THREE.RenderTarget, x: number, y: number, w: number, h: number): Promise<Uint8Array> };
    if (!grabRT || grabRT.width !== bw || grabRT.height !== bh) { grabRT?.dispose(); grabRT = new THREE.RenderTarget(bw, bh, { samples: 4 }); }
    r.setRenderTarget(grabRT); r.render(scene, camera); r.setRenderTarget(null);
    const raw = await r.readRenderTargetPixelsAsync(grabRT, 0, 0, bw, bh);
    for (let j = 0; j < bh; j++) px.set(raw.subarray((bh - 1 - j) * bw * 4, (bh - j) * bw * 4), j * bw * 4);
    return px;
  };

  if (params.has('measure')) {
    // Each on the same flat ground in the field's ground colour (fieldGroundColour: the colour the library asks a
    // host to paint under grass), no fog, the same view and light; every pixel of the picture from 15% to 50% of its height (ground and grass, below the horizon), the middle 40% across.
    scene.fog = null;
    const [bw, bh] = bufSize();
    const read = async () => {
      const px = await grabPixels(bw, bh);
      let r = 0, g = 0, b = 0, n = 0, all = 0;
      for (let y = Math.floor(bh * 0.15); y < bh * 0.5; y++) for (let x = Math.floor(bw * 0.3); x < bw * 0.7; x++) {
        const k = (y * bw + x) * 4; all++;
        
        r += px[k]; g += px[k + 1]; b += px[k + 2]; n++;
      }
      return { rgb: [r / n, g / n, b / n].map((v) => Math.round(v * 10) / 10), cover: Math.round((n / all) * 1000) / 1000 };
    };
    const t = num('t', 0);
    block.visible = false; field.object.visible = true; frame(t);
    const f = await read();
    block.visible = true; field.object.visible = false; frame(t);
    const d = await read();
    // Heights: the 90th percentile of the blades' vertex heights (seed heads left out), detailed vs the field's near tuft.
    const geo = grow(recipe), pos = geo.parts.blades!.positions, tn = geo.parts.blades!.tint!, ys: number[] = [];
    // (a seed head's vertices carry tints 0.8 to 0.855, as the grass shader reads them: left out)
    for (let i = 0; i < pos.length / 3; i++) if (!(tn[i] >= 0.799 && tn[i] <= 0.855)) ys.push(pos[i * 3 + 1]);
    const tuft = layerTuft(fieldLook(recipe), fieldLayers(radius, density), 0), fy: number[] = [];
    for (let i = 0; i < tuft.position.length / 3; i++) if (tuft.blade[i * 3 + 2] === 0) fy.push(tuft.position[i * 3 + 1]);
    const p90 = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length * 0.9)];
    W.__measure = { recipe: id, field: f, detailed: d, height: { detailed: p90(ys), field: p90(fy) } };
    block.visible = true; field.object.visible = true;
    return;
  }

  if (params.has('bands')) {
    // Cover and colour by distance (T-965): the field alone, and a broad block of the detailed plant alone (patches
    // spaced so the blades a square metre average the recipe's), the same view from eye height. Each pixel row is
    // binned by the distance at which its ray meets the ground; the middle 40% of columns. Cover: the share of
    // pixels with grass in them, drawn on black with no ground. Colour: the mean of every pixel, grass and the ground
    // between (painted fieldGroundColour), as the eye sees it, and the mean of the grass pixels alone.
    scene.fog = null;
    const [bw, bh] = bufSize();
    const BANDS = [2, 3, 5, 6, 10, 12];
    const ray = new THREE.Vector3(), bandOf = new Int8Array(bh);
    place(0);
    for (let y = 0; y < bh; y++) {
      ray.set(0, ((y + 0.5) / bh) * 2 - 1, 0.5).unproject(camera).sub(camera.position);
      const d = ray.y < -1e-6 ? (camera.position.y / -ray.y) * Math.hypot(ray.x, ray.z) : Infinity;
      bandOf[y] = BANDS.findIndex((b) => Math.abs(d - b) <= b * 0.1);
    }
    const read = async (cover: boolean) => {
      const px = await grabPixels(bw, bh);
      const acc = BANDS.map(() => ({ n: 0, hit: 0, r: 0, g: 0, b: 0 }));
      for (let y = 0; y < bh; y++) {
        const k0 = bandOf[y];
        if (k0 < 0) continue;
        const a = acc[k0];
        for (let x = Math.floor(bw * 0.3); x < bw * 0.7; x++) {
          const k = (y * bw + x) * 4, on = px[k] + px[k + 1] + px[k + 2] > 6;
          a.n++;
          if (cover && !on) continue;
          if (on) a.hit++;
          a.r += px[k]; a.g += px[k + 1]; a.b += px[k + 2];
        }
      }
      const r1 = (v: number) => Math.round(v * 10) / 10;
      return Object.fromEntries(BANDS.map((b, i) => { const a = acc[i], m = cover ? a.hit : a.n; return [b, { cover: r1((a.hit / Math.max(1, a.n)) * 100), rgb: [a.r / m, a.g / m, a.b / m].map(r1) }]; }));
    };
    const shoot = async (fieldOn: boolean) => {
      block.visible = !fieldOn; field.object.visible = fieldOn;
      scene.background = new THREE.Color(0, 0, 0); ground.visible = false; frame(num('t', 0));
      const cover = await read(true);
      scene.background = gpuMod ? sky.clone().convertLinearToSRGB() : sky; ground.visible = true; frame(num('t', 0));
      return { cover, seen: await read(false) };
    };
    const f = await shoot(true), d = await shoot(false);
    // (the seed heads alone, on black: the field's blade meshes not drawn, and the detailed block with only the
    // triangles whose vertices carry a seed head's tint, 0.8 to 0.855)
    const bladeMats = new Set<THREE.Material>();
    field.object.children.forEach((o) => bladeMats.add((o as THREE.Mesh).material as THREE.Material));
    bladeMats.forEach((m) => (m.visible = false));
    const headsF = (await shoot(true)).cover;
    bladeMats.forEach((m) => (m.visible = true));
    const geo = grow(recipe), bl = geo.parts.blades!, tn = bl.tint!, keep: number[] = [];
    const isHead = (i: number) => tn[i] >= 0.799 && tn[i] <= 0.855;
    for (let i = 0; i < bl.indices.length; i += 3) if (isHead(bl.indices[i]) && isHead(bl.indices[i + 1]) && isHead(bl.indices[i + 2])) keep.push(bl.indices[i], bl.indices[i + 1], bl.indices[i + 2]);
    const hg = { ...geo, parts: { blades: { ...bl, indices: new Uint32Array(keep) } } };
    const old = [...block.children];
    old.forEach((p) => block.remove(p));
    old.forEach((p) => { const q = createPlant(hg as typeof geo, recipe); q.position.copy(p.position); q.rotation.copy(p.rotation); block.add(q); });
    const headsD = keep.length ? (await shoot(false)).cover : null;
    W.__measure = { recipe: id, detailedBladesPerM2: W.__bladesPerM2, field: f, detailed: d, heads: { field: headsF, detailed: headsD }, fieldLayers: s.layers.map((l) => ({ cell: l.cell, reach: l.reach, bladesPerM2: Math.round(l.blades / l.cell ** 2), widthMm: Math.round(l.bladeWidth * 10000) / 10, tris: l.trianglesPerTuft })) };
    block.visible = true; field.object.visible = true;
    // (T-1130: these measures (&bands, &motion, &windstrip) set __measure only, so a driver waiting on __ready waited forever)
    W.__ready = true;
    return;
  }

  if (params.has('motion')) {
    // Swimming and popping: the picture from one camera place, with the field placed for the camera there and then for
    // the camera moved forward by d (the view itself unmoved). Every tuft that keeps its place gives the same pixels;
    // only tufts in a fade band (shrinking a little as the camera nears their edge) may change. Counted by the band of
    // the picture: the lowest third (ground within about 5 m), the middle third, the top third (to the horizon).
    const [bw, bh] = bufSize();
    const grab = () => grabPixels(bw, bh);
    const out: Record<string, number[]> = {};
    // (and yaw: the field updated for the camera turned 1 and 5 degrees, drawn from the unturned one: only the view
    // test's choice of sectors differs, so any change is a sector that should have been drawn and was not)
    for (const dist of [0.05, 0.5, 1, 2, 8, 'yaw1', 'yaw5'] as const) {
      place(0); field.update(camera, 0, 0); renderer.render(scene, camera);
      const a0 = await grab();
      const moved = camera.clone();
      if (typeof dist === 'number') moved.position.addScaledVector(fwd, dist); else moved.rotateY((Number(dist.slice(3)) * Math.PI) / 180);
      moved.updateMatrixWorld();
      field.update(moved, 0, 0); renderer.render(scene, camera);
      const b0 = await grab(), bands = [0, 0, 0], all = [0, 0, 0];
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const k = (y * bw + x) * 4, band = Math.min(2, Math.floor((y / bh) * 3));
        all[band]++;
        if (Math.abs(a0[k] - b0[k]) + Math.abs(a0[k + 1] - b0[k + 1]) + Math.abs(a0[k + 2] - b0[k + 2]) > 12) bands[band]++;
      }
      out[String(dist)] = bands.map((n, i) => Math.round((n / all[i]) * 10000) / 100);
    }
    W.__measure = { recipe: id, changedPercentByBand_lowMidTop: out };
    W.__ready = true;
    return;
  }

  if (params.has('windstrip')) {
    // Wind (T-970): the share of pixels that change between frames dt apart, by third of the picture's height (low:
    // near the feet; top: toward the horizon) and by sixth of its width, so a gust's band can be followed across.
    const [t0, dt, n] = params.get('windstrip')!.split(',').map(Number);
    const [bw, bh] = bufSize();
    const grab = () => grabPixels(bw, bh);
    const rows: { t: number; byHeight: number[]; byWidth: number[]; meanDiff: number; lumByWidth?: number[] }[] = [];
    frame(t0);
    let prev = await grab();
    for (let i = 1; i < n; i++) {
      const t = t0 + i * dt;
      frame(t);
      const cur = await grab(), byH = [0, 0, 0], allH = [0, 0, 0], byW = [0, 0, 0, 0, 0, 0], allW = [0, 0, 0, 0, 0, 0];
      let sum = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const k = (y * bw + x) * 4, dd = Math.abs(cur[k] - prev[k]) + Math.abs(cur[k + 1] - prev[k + 1]) + Math.abs(cur[k + 2] - prev[k + 2]);
        const hb = Math.min(2, Math.floor((y / bh) * 3)), wb = Math.min(5, Math.floor((x / bw) * 6));
        allH[hb]++; allW[wb]++; sum += dd;
        if (dd > 12) { byH[hb]++; if (y < bh * 0.66) byW[wb]++; }
      }
      const pc = (a: number[], b: number[]) => a.map((v, j) => Math.round((v / b[j]) * 1000) / 10);
      // (the mean brightness of the middle third's height by sixth across: a gust's band leaning the blades shows as a
      // bright or dark stripe moving across the sixths with time)
      const lum = [0, 0, 0, 0, 0, 0], ln = [0, 0, 0, 0, 0, 0];
      for (let y = Math.floor(bh / 3); y < (2 * bh) / 3; y++) for (let x = 0; x < bw; x++) { const k = (y * bw + x) * 4, wb = Math.min(5, Math.floor((x / bw) * 6)); lum[wb] += cur[k] + cur[k + 1] + cur[k + 2]; ln[wb] += 3; }
      rows.push({ t: Math.round(t * 100) / 100, byHeight: pc(byH, allH), byWidth: pc(byW, allW.map((v) => v * 0.66)), meanDiff: Math.round((sum / (bw * bh)) * 100) / 100, lumByWidth: lum.map((v, j) => Math.round((v / ln[j]) * 10) / 10) });
      prev = cur;
    }
    W.__measure = { recipe: id, wind, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, rows };
    W.__ready = true;
    return;
  }

  if (params.has('bench') && gpuMod) {
    // The same bench under WebGPU: the field alone, each frame's GPU time from three.js's timestamp queries (resolved
    // after each frame, so frames do not overlap); the CPU time to the resolve.
    ground.visible = false;
    const frames = num('bench', 60), gr = renderer as unknown as { resolveTimestampsAsync(t?: string): Promise<number | undefined>; info: { render: { calls: number; triangles: number } }; backend: { trackTimestamp?: boolean } };
    const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);
    const runs: Record<string, unknown>[] = [];
    for (const withField of [false, true]) {
      field.object.visible = withField;
      for (let i = 0; i < 3; i++) { frame(i * 0.1); await gr.resolveTimestampsAsync('render'); }
      const g: number[] = [], c: number[] = [];
      for (let i = 0; i < frames; i++) {
        const t0 = performance.now();
        frame(1 + i / 60);
        const ms = await gr.resolveTimestampsAsync('render');
        c.push(performance.now() - t0);
        if (typeof ms === 'number' && ms > 0) g.push(ms);
      }
      runs.push({ field: withField, gpuMs: median(g), gpuMin: Math.min(...g), gpuP10: [...g].sort((x, y) => x - y)[Math.floor(g.length * 0.1)], gpuN: g.length, cpuMs: median(c), calls: gr.info.render.calls, triangles: gr.info.render.triangles, fieldDrawn: { ...field.stats.drawn } });
    }
    W.__bench = { recipe: id, gpu: true, radius, density, w, h, pr, cull: !params.has('nocull'), shadows: renderer.shadowMap.enabled, timer: !!gr.backend.trackTimestamp, stats: { drawCalls: s.drawCalls, triangles: s.triangles, instances: s.instances }, runs };
    W.__ready = true;
    return;
  }

  if (params.has('bench')) {
    // The field alone: no ground or posts; programs compiled and three frames drawn first; then each frame timed
    // with a GPU timer query and ended with a one-pixel read so frames do not overlap.
    ground.visible = false;
    const frames = num('bench', 60), gl = renderer.getContext() as WebGL2RenderingContext;
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    const px = new Uint8Array(4), gpu: number[] = [], cpu: number[] = [], qs: WebGLQuery[] = [];
    const measureOnce = (withField: boolean) => {
      field.object.visible = withField;
      for (let i = 0; i < 3; i++) frame(i * 0.1);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const g: number[] = [], c: number[] = [], q: WebGLQuery[] = [];
      for (let i = 0; i < frames; i++) {
        const query = timer ? gl.createQuery() : null;
        const t0 = performance.now();
        if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
        frame(1 + i / 60);
        if (query) { gl.endQuery(timer!.TIME_ELAPSED_EXT); q.push(query); }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        c.push(performance.now() - t0);
      }
      return { g, c, q };
    };
    const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);
    const runs: Record<string, unknown>[] = [];
    for (const withField of [false, true]) {
      const r = measureOnce(withField);
      await new Promise((res) => setTimeout(res, 300));
      const disjoint = timer ? gl.getParameter(timer.GPU_DISJOINT_EXT) : true;
      for (const q of r.q) { if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) r.g.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
      runs.push({ field: withField, gpuMs: median(r.g), gpuMin: Math.min(...r.g), gpuP10: [...r.g].sort((x, y) => x - y)[Math.floor(r.g.length * 0.1)], gpuN: r.g.length, cpuMs: median(r.c), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, fieldDrawn: { ...field.stats.drawn } });
    }
    void gpu; void cpu; void qs;
    W.__ready = true;
    W.__bench = { recipe: id, radius, density, w, h, pr, cull: !params.has('nocull'), shadows: renderer.shadowMap.enabled, timer: !!timer, stats: { drawCalls: s.drawCalls, triangles: s.triangles, instances: s.instances }, runs, renderer: (() => { const dbg = gl.getExtension('WEBGL_debug_renderer_info'); return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ''; })() };
    return;
  }

  if (params.has('still') || params.has('t')) { frame(num('t', 0)); W.__ready = true; return; }
  const t0 = performance.now();
  const loop = () => { frame((performance.now() - t0) / 1000); requestAnimationFrame(loop); };
  W.__ready = true;
  loop();
}

// (an error still settles the page, so a script waiting on __ready shoots the message instead of waiting out its time)
main().catch((e) => { W.__error = String(e?.stack ?? e); document.getElementById('info')!.textContent = String(e); W.__ready = true; });
