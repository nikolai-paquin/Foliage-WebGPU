// A scene's water: a pond lying a little below the ground in an irregular, seeded outline (shore.ts), its bank of wet
// mud fading out over the soil, shaded by glsl/water.ts on a MeshStandardMaterial (so the stage's lights glint on
// it), with a planar reflection of the scene's plants and rings the pointer drops on it.
//
// The reflection: before each main pass the stage calls Scene.prerender, which renders the plants alone (soil,
// lawn, water and the stage's own floor hidden; no shadow pass) from the camera mirrored in the water's plane into
// a half-resolution target (a quarter, every third frame, on the phone tier). The mirror camera's near plane is
// the water's plane, by oblique frustum clipping (Lengyel, "Oblique View Frustum Depth Projection and Clipping",
// Journal of Game Development 1(2), 2005), so nothing under the surface is reflected; the surface reads the picture
// back through the mirror camera's projection (a projective texture lookup), bent a little by the ripples.
import * as THREE from 'three';
import type { Shore, SceneWater } from './shore';
import { WATER_CONTACTS, WATER_RINGS, waterColour, waterFragmentPars, waterNormal, waterReflection, waterRoughness, waterVertex, waterVertexPars } from './glsl/water';
import { gpuHooks } from './gpu-hooks';

const after = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `#include <${include}>\n${text}`);
const before = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `${text}\n#include <${include}>`);

/** The pond's mesh: rings of shares `S` of the shore's distance, then the bank and the mud (metres past the shore). */
function pondGeometry(shore: Shore, segments: number) {
  const S = [0, 0.2, 0.4, 0.55, 0.7, 0.8, 0.88, 0.94, 0.98, 1], OUT = [0.12, 0.3, 0.6];
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const rows = S.length + OUT.length, lift = -shore.level + 0.007;
  for (let j = 0; j <= segments; j++) {
    const a = (j / segments) * Math.PI * 2, e = shore.edge(a), c = Math.cos(a), s = Math.sin(a);
    for (const k of S) { pos.push(shore.cx + c * e * k, 0, shore.cz + s * e * k); uv.push(k, (k - 1) * e); }
    // (the bank rises from the water to the ground over its first stretch)
    for (const m of OUT) { pos.push(shore.cx + c * (e + m), m === OUT[0] ? lift * 0.85 : lift, shore.cz + s * (e + m)); uv.push(1 + m / e, m); }
  }
  for (let j = 0; j < segments; j++) for (let i = 0; i < rows - 1; i++) {
    const a = j * rows + i, b = a + rows;
    idx.push(a, b + 1, a + 1, a, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const _v = new THREE.Vector3(), _t = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Vector4(), _plane = new THREE.Plane(), _size = new THREE.Vector2(), _m = new THREE.Matrix4();

export class Water extends THREE.Mesh {
  readonly shore: Shore;
  /** The last reflection pass: its draw calls and triangles, and its target's size in pixels. */
  readonly reflection = { calls: 0, triangles: 0, width: 0, height: 0 };
  // (WebGPU: a RenderTarget of three/webgpu's kind, gpu-hooks.ts)
  private readonly target = (gpuHooks.waterTarget?.() as THREE.WebGLRenderTarget | undefined) ?? new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  private readonly mirror = new THREE.PerspectiveCamera();
  private readonly u: Record<string, { value: any }>;
  private readonly phone: boolean;
  private frame = 0;
  private ring = 0;
  private clock = 0;
  private lastHit = new THREE.Vector3(1e9, 0, 0);
  private lastHitAt = -1e9;
  private wall = 0;

  constructor(shore: Shore, w: SceneWater, tier: 'desktop' | 'phone', contacts: { x: number; z: number; r: number; k: number }[]) {
    super(pondGeometry(shore, tier === 'phone' ? 40 : 72));
    this.shore = shore;
    this.phone = tier === 'phone';
    this.name = 'water';
    this.position.y = shore.level;
    this.renderOrder = 5;
    this.receiveShadow = true;
    this.frustumCulled = false;
    const lin = (c: string) => new THREE.Color(c);
    const deep = lin(w.colour ?? '#1c2414');
    this.u = {
      uTime: { value: 0 }, uWind: { value: 0.35 }, uRipple: { value: w.ripple ?? 0.5 }, uMurk: { value: w.murk ?? 0.6 },
      uReflOn: { value: 0 }, uRingNow: { value: 0 }, uLevelM: { value: shore.level },
      uDeep: { value: deep }, uShallow: { value: lin('#3a3021').lerp(deep, 0.25) }, uMud: { value: lin('#241a10') }, uSky: { value: lin(w.sky ?? '#0d0f12') },
      uRefl: { value: this.target.texture }, uRot: { value: new THREE.Matrix3() }, uTexMatrix: { value: new THREE.Matrix4() },
      uRings: { value: Array.from({ length: WATER_RINGS }, () => new THREE.Vector4(0, 0, 0, 0)) },
      uContacts: { value: Array.from({ length: WATER_CONTACTS }, (_, i) => { const c = contacts[i]; return new THREE.Vector4(c?.x ?? 0, c?.z ?? 0, c?.r ?? 0, c?.k ?? 0); }) },
    };
    if (gpuHooks.water) { this.material = gpuHooks.water(this.u) as never; return; } // (WebGPU: the TSL material, gpu-hooks.ts)
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, envMapIntensity: 0.06 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = after(after(sh.vertexShader, 'common', waterVertexPars), 'project_vertex', waterVertex);
      let f = after(sh.fragmentShader, 'common', waterFragmentPars);
      f = after(f, 'color_fragment', waterColour);
      f = after(f, 'roughnessmap_fragment', waterRoughness);
      f = after(f, 'normal_fragment_maps', waterNormal);
      f = before(f, 'opaque_fragment', waterReflection);
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => 'foliage-water-m1';
    this.material = m;
  }

  /** A clear pool's bed (`murk` under 0.45; null otherwise, or if the pool is not inside the disc): the scene's soil
   * disc of `radius` about the scene's centre, laid in rays from the pool's centre (the pond's rings inside the shore,
   * three more out to the rim), its ground dipping from the shore to 12 cm under the water from three quarters of the
   * way in, where the pool's plants stand (scene.ts); glsl/water.ts reads the same depth for its clarity. The uv is
   * the circle's, so the soil's alpha map and ground pack lie on it as on the flat disc. */
  static bed(shore: Shore, radius: number, w: SceneWater) {
    if ((w.murk ?? 0.6) >= 0.45) return null;
    const S = [0, 0.2, 0.4, 0.55, 0.7, 0.8, 0.88, 0.94, 0.98, 1, 1.4, 1.75, 2], n = 72, rows = S.length;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [], { cx, cz } = shore;
    for (let j = 0; j <= n; j++) {
      const a = (j / n) * Math.PI * 2, e = shore.edge(a), c = Math.cos(a), s = Math.sin(a), b = cx * c + cz * s;
      // (how far the ray from the pool's centre runs to the disc's rim)
      const rim = -b + Math.sqrt(b * b - cx * cx - cz * cz + radius * radius);
      if (!(rim > e * 1.05)) return null;
      for (const k of S) {
        const d = k <= 1 ? e * k : e + (rim - e) * (k - 1), x = cx + c * d, z = cz + s * d, f = Math.min(1, Math.max(0, (1 - k) / 0.25));
        pos.push(x, (shore.level - 0.124) * f * f * (3 - 2 * f), z);
        uv.push(0.5 + x / radius / 2, 0.5 - z / radius / 2);
      }
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < rows - 1; i++) {
      const a = j * rows + i, b = a + rows;
      idx.push(a, b + 1, a + 1, a, b, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /** Whether (x, z), in the scene's frame, is on the water (or its bank, `margin` past the shore as a share). */
  covers(x: number, z: number, margin = 0) {
    return this.shore.at(x, z) < 1 + margin;
  }

  /** The wind clock (seconds) and strength; the rings keep their own clock (they run in still air too). */
  update(time: number, strength: number) {
    this.u.uTime.value = time;
    this.u.uWind.value = strength;
    const now = performance.now() / 1000, dt = this.wall ? Math.min(0.1, now - this.wall) : 0;
    this.wall = now;
    this.clock += dt;
    this.u.uRingNow.value = this.clock;
  }

  /** The pointer over the water at (x, z) in the scene's frame: a ring is dropped each time it has moved on a
   * little, the stronger the faster it moved. */
  touch(x: number, z: number) {
    if (this.shore.at(x, z) > 1) return;
    const moved = Math.hypot(x - this.lastHit.x, z - this.lastHit.z), dt = this.clock - this.lastHitAt;
    if (moved < 0.22 && dt < 1.5) return;
    const speed = dt > 0 ? moved / dt : 0;
    this.drop(x, z, Math.min(1, 0.35 + speed * 0.12));
    this.lastHit.set(x, 0, z);
    this.lastHitAt = this.clock;
  }

  /** Drops a ring at (x, z), strength 0..1. */
  drop(x: number, z: number, strength: number) {
    this.u.uRings.value[this.ring].set(x, z, this.clock, strength);
    this.ring = (this.ring + 1) % WATER_RINGS;
  }

  /** Renders the reflection of `plants` (a test on each visible object) for the coming main pass. */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera, plant: (o: THREE.Object3D) => boolean) {
    this.u.uReflOn.value = 0;
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    // (the plane, in the world: the water's own up and height)
    const e = this.matrixWorld.elements;
    _u.set(e[4], e[5], e[6]).normalize();
    _plane.setFromNormalAndCoplanarPoint(_u, _v.setFromMatrixPosition(this.matrixWorld));
    this.u.uRot.value.setFromMatrix4(_m.extractRotation(this.matrixWorld));
    const eye = _t.setFromMatrixPosition(camera.matrixWorld);
    if (_plane.distanceToPoint(eye) <= 0) return;
    this.u.uReflOn.value = 1;
    if (this.phone && this.frame++ % 3) return;
    // (the mirror camera: the eye, its target and its up reflected in the plane, looking as the eye does)
    const cam = camera as THREE.PerspectiveCamera, mirror = this.mirror;
    // (WebGPU: its clip depth runs 0..1, not -1..1; the mirror is given that system so the renderer leaves its projection
    // as made here, and the eye's projection is brought to it first, as the renderer itself would at its next draw)
    const gpu = (renderer as unknown as { isWebGPURenderer?: boolean }).isWebGPURenderer === true;
    if (gpu) {
      const cs = (renderer as unknown as { coordinateSystem: THREE.CoordinateSystem }).coordinateSystem;
      if (cam.coordinateSystem !== cs) { cam.coordinateSystem = cs; cam.updateProjectionMatrix(); }
      mirror.coordinateSystem = cs;
    }
    const reflectPoint = (p: THREE.Vector3) => p.sub(_u.clone().multiplyScalar(2 * _plane.distanceToPoint(p)));
    mirror.position.copy(reflectPoint(eye.clone()));
    const look = reflectPoint(eye.clone().add(cam.getWorldDirection(new THREE.Vector3())));
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    mirror.up.copy(up.sub(_u.clone().multiplyScalar(2 * up.dot(_u))));
    mirror.lookAt(look);
    mirror.near = cam.near; mirror.far = cam.far; mirror.fov = cam.fov; mirror.aspect = cam.aspect;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(cam.projectionMatrix);
    // (the texture matrix: world to the mirror's picture, 0..1)
    this.u.uTexMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    // (Lengyel's oblique near plane: the clip plane in the mirror's view space replaces the projection's third row;
    // raised a hair so lily pads lying on the surface are not mirrored in it)
    const lift = 0.008 * this.getWorldScale(_v).y;
    const clip = _plane.clone().translate(_u.clone().multiplyScalar(lift)).applyMatrix4(mirror.matrixWorldInverse);
    const c = new THREE.Vector4(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant), p = mirror.projectionMatrix.elements;
    if (gpu) {
      // (WebGPU: Lengyel's form for a 0..1 depth range, the plane scaled by 1 / (C . Q) as the third row, Q the far
      // corner M^-1 (sgn Cx, sgn Cy, 1, 1))
      _q.set(Math.sign(c.x), Math.sign(c.y), 1, 1).applyMatrix4(_m.copy(mirror.projectionMatrix).invert());
      c.multiplyScalar(1 / c.dot(_q));
      p[2] = c.x; p[6] = c.y; p[10] = c.z; p[14] = c.w;
    } else {
      _q.set((Math.sign(c.x) + p[8]) / p[0], (Math.sign(c.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
      c.multiplyScalar(2 / c.dot(_q));
      p[2] = c.x; p[6] = c.y; p[10] = c.z + 1; p[14] = c.w;
    }
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    // (the target: half the drawing buffer, a quarter on a phone)
    renderer.getDrawingBufferSize(_size);
    const k = this.phone ? 0.25 : 0.5, w = Math.max(1, Math.round(_size.x * k)), h = Math.max(1, Math.round(_size.y * k));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    // (everything but the plants hidden, no shadow pass, cleared to clear black)
    const hidden: THREE.Object3D[] = [];
    scene.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh && !plant(o)) hidden.push(o); });
    for (const o of hidden) o.visible = false;
    const shadows = renderer.shadowMap.autoUpdate, rt = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
    const clear = renderer.getClearColor(new THREE.Color());
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    // (WebGPU: drawn with the materials' output kept linear, as WebGL keeps a target; its info counts draws as drawCalls)
    if (gpu && gpuHooks.waterDraw) gpuHooks.waterDraw(renderer, scene, mirror);
    else renderer.render(scene, mirror);
    this.reflection.calls = gpu ? (renderer.info.render as unknown as { drawCalls: number }).drawCalls : renderer.info.render.calls;
    this.reflection.triangles = renderer.info.render.triangles;
    this.reflection.width = w; this.reflection.height = h;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(clear, alpha);
    renderer.shadowMap.autoUpdate = shadows;
    for (const o of hidden) o.visible = true;
  }

  dispose() {
    this.target.dispose();
    this.geometry.dispose();
    (this.material as THREE.Material).dispose();
  }
}
