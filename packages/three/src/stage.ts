// The museum stage: one plant on a dark floor, in a pool of soft light with a shadow where it stands, lit by a
// studio rig (key, a cool fill opposite, sky and floor bounce, a rim from behind so dark leaves keep their edges, and a
// soft room to reflect; RIGS below) plus a
// spotlight that follows the pointer. The key light (or, backlit, the rim) casts a soft shadow map, fitted to the
// specimen, so the crown shades itself and the plant throws a shadow on the floor.
// The plant turns slowly on its own; dragged sideways on empty stage it turns with a little give when let go,
// dragged up and down the camera looks from higher or lower; the wheel or a pinch zooms. Pressed on the plant
// itself, the drag pushes the plant instead, through a damped spring (spring.ts), and it springs back when let go;
// a quick sweep of the cursor across the crown gives it a small gust. Hovering (no press) brushes the plant: grass
// parts round the pointer and closes behind it, ferns and flowers lean gently away, tree leaves shiver (brush.ts,
// evaluated in the vertex shader from a few recent pointer points).
// Low, wide plants (a lawn, a fern) are seen from a little higher and closer, in a three-quarter view; tall ones
// (trees) from about eye level. Either way the specimen is fitted by its height and by its widest reach about its
// own axis, so it fits whichever way it turns.
// Nothing is drawn while the stage is off screen or the tab is hidden. With reduced motion nothing moves by itself
// (no turning, the wind holds still, no push). Adapted from Texture.io's stage (same author, MIT).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { damp, clamp } from './ease';
import { motionOff, onMotionChange } from './prefs';
import { createSpring, kick, resetSpring, setStiffness, setTarget, springAtRest, stepSpring } from './spring';
import type { Pushable } from './plant';
import { addOns } from './addons';
import { BRUSH_POINTS, clearTrail, createTrail, leaveTrail, packTrail, stepTrail, touchTrail } from './brush';

export const LIGHTINGS = ['studio', 'raking', 'backlit', 'daylight'] as const;
export type Lighting = (typeof LIGHTINGS)[number];

export interface StageOptions {
  lighting?: Lighting;
  /** Hold everything still (no turning, a fixed spotlight, the wind clock stopped at stillTime): for screenshots. */
  still?: boolean;
  /** The wind clock's time in a still stage, seconds (default 2). */
  stillTime?: number;
  /** Brings the camera closer by this factor (1, the default, frames the whole plant). */
  zoom?: number;
  /** How the plant is framed. Unset: the default view (the whole plant seen from a little above). 'fill': the plant
   * fills about 85% of the picture, seen from a third of its height, looking slightly up. 'eye': from a person's eye
   * (1.6 m for anything over 3 m, lower and in proportion for small plants), fitted the same way. 'close': as 'fill'
   * but nearer and from the side: the sides of a wide crown and, over 25 m, the top may crop (the foot is always in frame). The pointer,
   * turning and zoom all work from each. */
  framing?: 'fill' | 'eye' | 'close';
  /** Wind strength 0..1 to start with (default 0.35). */
  wind?: number;
  /** Shadow map quality: 'high' 2048, 'low' 1024, 'off' only the soft contact shadow. Default: 'low' on phones and
   * touch tablets, 'high' elsewhere. */
  shadows?: 'high' | 'low' | 'off';
  /** Whether pressing on the plant pushes it (default true). */
  push?: boolean;
  /** Whether hovering brushes the plant (default true; never in a still stage or under reduced motion). */
  brush?: boolean;
  /** Whether the stage answers the pointer at all (default true). false: the spotlight stays at `light`, and
   * there is no pushing, brushing, turning or zooming by pointer (the code methods still work). */
  pointer?: boolean;
  /** Where the spotlight is held while the pointer does not move it, -1..1 across the stage (default [0.35, 0.45]). */
  light?: [number, number];
}

export interface StageStats {
  /** Everything drawn in the last frame, floor and shadow pass included. */
  triangles: number;
  calls: number;
  /** The specimen alone, main pass only (one draw call a part). */
  specimen: { triangles: number; calls: number };
}

export interface Stage {
  /** Puts an object on the stage (or clears it with null), scaled and centred to fit, standing on the floor. The stage does not dispose it. */
  setSpecimen(object: THREE.Object3D | null): void;
  setLighting(lighting: Lighting): void;
  /** Wind strength 0..1. The stage only keeps the number and keeps drawing while it is above 0; onFrame hands it on. */
  setWind(strength: number): void;
  readonly wind: number;
  /** Calls fn before every frame with the seconds since the last one and the wind clock (seconds; it stops under
   * reduced motion and is fixed in a still stage). Returns a function that stops it. */
  onFrame(fn: (dt: number, t: number) => void): () => void;
  /** Where the light is held, -1..1 across the stage (x right, y up). */
  readonly pointer: THREE.Vector2;
  /** Whether the specimen turns by itself when left alone (default true). */
  setIdleTurn(on: boolean): void;
  /** Pushes the specimen (if it can be pushed, as a Plant can) by a bend in world space (x, z, in heights at its top),
   * as if held there; release() lets it spring back. The pointer does this by itself; these are for code. */
  push(x: number, z: number): void;
  release(): void;
  /** Turns pointer pushing on or off (default on). */
  setPushEnabled(on: boolean): void;
  /** Brushes the specimen as if the pointer hovered at (x, y), -1..1 across the stage (x right, y up); call again to
   * move, brushAway() to leave. The pointer does this by itself; these are for code (demos, tests). */
  brushAt(x: number, y: number): void;
  brushAway(): void;
  /** Turns hover brushing on or off (default on). */
  setBrushEnabled(on: boolean): void;
  /** Turns all pointer answers on or off (see StageOptions.pointer); off puts the light back at its resting place. */
  setPointerEnabled(on: boolean): void;
  /** Draws one frame now. */
  render(): void;
  /** How many frames have been drawn so far. */
  readonly drawn: number;
  /** Counts from the last frame drawn. */
  stats(): StageStats;
  dispose(): void;
  readonly renderer: THREE.WebGLRenderer;
  /** true when the stage draws through WebGPU (made by createStageGPU). */
  readonly gpu: boolean;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
}

// Each rig, lit like a product shot on black: a warm key (the one shadow caster) high at the front right; a cool, soft
// fill from the low front left, about a fifth of the key, so shaded sides and undersides keep their colour; a sky
// light cool above and warm below (the floor's bounce, lighting leaf undersides, caps and branches from beneath);
// a rim from high behind on the far side, which edges the outline against the black and shines through thin leaves;
// a soft room to reflect. Three-point lighting as in Millerson, "The Technique of Lighting for Television and
// Film" (1972); the ratios read off the screenshots (loop/shots/review-r3-light-*.png).
// (hemisphere [strength, sky, ground], key / fill [strength, colour, position], rim [strength, position], room
// reflection, spotlight [strength, colour], pool of light, exposure)
type Light3 = [number, number, [number, number, number]];
type Rig = { hemi: [number, number, number]; key: Light3; fill: Light3; rim: [number, [number, number, number]]; env: number; spot: [number, number]; pool: number; exp: number };
const RIGS: Record<Lighting, Rig> = {
  studio: { hemi: [1.25, 0xc4d4ff, 0x8a6a46], key: [1.3, 0xffeedb, [1.4, 2.2, 1.6]], fill: [1.2, 0xc8d8ff, [-2, 0.5, 1.2]], rim: [2.2, [-1, 1.8, -2]], env: 0.5, spot: [8, 0xfff4e6], pool: 0.2, exp: 1 },
  raking: { hemi: [0.15, 0xc4d4ff, 0x4a3a2a], key: [2.6, 0xfff2e0, [3, 0.4, 0.8]], fill: [0.15, 0xc8d8ff, [-2, 0.6, 1]], rim: [0.5, [-1.5, 1.6, -2]], env: 0.12, spot: [3, 0xfff4e6], pool: 0.08, exp: 1 },
  backlit: { hemi: [0.25, 0xdfe8ff, 0x4a3a2a], key: [0.35, 0xffffff, [1, 1.5, 2]], fill: [0.25, 0xc8d8ff, [-1.5, 0.5, 2]], rim: [4.2, [0.4, 1.8, -2.5]], env: 0.2, spot: [3, 0xffe6c4], pool: 0.12, exp: 1 },
  daylight: { hemi: [0.9, 0xcfe2ff, 0x5a4a38], key: [1.9, 0xfff1d6, [-1.5, 3, 1.5]], fill: [0.2, 0xdde8ff, [2, 0.8, 1]], rim: [0.6, [-1.5, 1.6, -2]], env: 0.8, spot: [3, 0xffffff], pool: 0.28, exp: 1 },
};

const FOV = 26;
const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);
const IDLE = 1.8; // seconds after letting go before it turns on by itself
const TURN = 0.18; // radians a second, turning on its own
const FILL = 0.78; // the plant stands about this share of the stage's height
const ZOOM_MIN = 0.8; // the wheel and pinch stay within these times the fitted view (the most: zoomMax, by kind)
const TILT_MIN = -0.05; // how far (radians) the camera may look up to the plant (down: tiltMax, by kind)

/** What the stage needs from the renderer that draws it. createStage below makes the WebGL one; the WebGPU one comes
 * from `@foliage/three/gpu` (stage-gpu.ts), so a page that does not ask for WebGPU never loads `three/webgpu`.
 * (`renderer` is typed as the WebGL renderer for the callers that still take one; the WebGPU renderer has the same
 * methods the stage itself calls.) */
export interface StageBackend {
  renderer: THREE.WebGLRenderer;
  /** Whether the canvas is multisampled (then cut-out leaves use alpha to coverage). */
  msaa: boolean;
  /** The soft room the plant reflects, made by this renderer. */
  environment(): THREE.Texture;
  /** true when the renderer is three.js's WebGPURenderer. */
  gpu: boolean;
  /** The floor's materials, where the renderer wants its own kind (WebGPU: node materials that write their own
   * output, tsl/output.ts). Unset: three.js's classic ones. */
  basic?(p: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial;
  shadow?(p: THREE.ShadowMaterialParameters): THREE.ShadowMaterial;
  /** Called with each specimen before it goes on the stage (WebGPU: parts not ported yet get plain node materials). */
  adopt?(object: THREE.Object3D): void;
}

/** Builds a stage inside `container` (which sets its size). Returns null where WebGL is not available. */
export function createStage(container: HTMLElement, options: StageOptions = {}): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  // (multisampled? Then leaves use alpha to coverage for smooth cut-out edges; otherwise a plain alpha test)
  const gl = renderer.getContext();
  return buildStage(container, options, {
    renderer, gpu: false, msaa: (gl.getParameter(gl.SAMPLES) as number) > 0,
    environment() {
      const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
      const tex = pmrem.fromScene(room, 0.04, 0.1, 100, { size: 128 }).texture;
      room.dispose();
      pmrem.dispose();
      return tex;
    },
  });
}

/** The stage itself, on a renderer already made (see StageBackend). */
export function buildStage(container: HTMLElement, options: StageOptions, backend: StageBackend): Stage {
  const { renderer, msaa } = backend;
  const still = !!options.still;
  const phone = typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600);
  const shadowTier = options.shadows ?? (phone ? 'low' : 'high');
  const stillTime = options.stillTime ?? 2;
  const baseZoom = Math.max(1, options.zoom ?? 1);
  // (under WebGPU the materials tone-map themselves: tsl/output.ts)
  if (!backend.gpu) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  if (shadowTier !== 'off') {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // (soft: three's PCF takes a rotated disc of samples, radius below)
  }
  renderer.setPixelRatio(still ? 1 : Math.min(2, devicePixelRatio));
  const canvas = renderer.domElement;
  // (laid over its container, never sizing it: a canvas in the flow would grow the container that sizes it)
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab';
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 80);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x3a3530, 1);
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  const rim = new THREE.DirectionalLight(0xffffff, 2.2);
  const fill = new THREE.DirectionalLight(0xffffff, 0.3);
  const spot = new THREE.SpotLight(0xffffff, 20, 0, 0.5, 0.85, 2);
  scene.add(hemi, key, key.target, rim, rim.target, fill, fill.target, spot, spot.target);
  // The shadow: one map, from whichever of key and rim is stronger in the lighting, its camera fitted to the specimen.
  for (const light of [key, rim]) {
    light.shadow.mapSize.setScalar(shadowTier === 'high' ? 2048 : 1024);
    light.shadow.radius = shadowTier === 'high' ? 4 : 2.5;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.012;
  }
  // (the room reflection. A graphics context lost and won back has lost it too, so it can be made again)
  const makeEnvironment = () => {
    scene.environment?.dispose();
    scene.environment = backend.environment();
  };
  makeEnvironment();

  // On the floor: a pool of soft warm light, and in it a shadow where the plant stands (a shadow alone would be
  // lost on a near-black page). Both lie flat, a round fade drawn once.
  const fade = (stops: [number, number][]) => {
    const n = 128, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const g = cv.getContext('2d')!, grad = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    for (const [at, a] of stops) grad.addColorStop(at, `rgba(255,255,255,${a})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, n, n);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const flat = (tex: THREE.Texture, color: number, opacity: number, order: number, size: number) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
      (backend.basic ?? ((q) => new THREE.MeshBasicMaterial(q)))({ map: tex, color, transparent: true, opacity, depthWrite: false, toneMapped: false }),
    );
    mesh.renderOrder = order;
    scene.add(mesh);
    return mesh;
  };
  const poolTex = fade([[0, 1], [0.35, 0.55], [0.7, 0.14], [1, 0]]), shadowTex = fade([[0, 1], [0.5, 0.7], [1, 0]]);
  const pool = flat(poolTex, 0xfff1dc, 0.2, 1, 5.2);
  const shadow = flat(shadowTex, 0x000000, 0.6, 2, 2.6);
  const shadowShade = shadow.material as THREE.MeshBasicMaterial;
  // (the floor's layers lie a hair above the ground, stacked in their render order: they write no depth, so they need no
  // gap between them, only none under the plant. Any height they have is drawn over the lowest bark, which the roots
  // meet the ground in, as a dark hem round the foot: at 0.001 to 0.003 of the fitted size that was 2-3 cm on a big tree)
  pool.position.y = 0.0001;
  shadow.position.y = 0.0002;
  // (the shadow map's shadow on the floor: an invisible floor that only darkens where it is in shadow)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), (backend.shadow ?? ((q) => new THREE.ShadowMaterial(q)))({ opacity: 0.55, color: 0x000000, depthWrite: false }));
  floor.receiveShadow = true;
  floor.renderOrder = 3;
  floor.position.y = 0.0003;
  scene.add(floor);

  // The specimen hangs in a pivot on the floor at its own middle, so it turns about its own trunk line.
  const pivot = new THREE.Group();
  scene.add(pivot);

  // The plant's own contact shadow (T-866): where it meets the floor the floor is darkened toward a soil brown, in the
  // shape of what touches the ground (a trunk's foot and its roots, a tuft's base, a rock's rim), so the bark does not
  // stand on a floor clean right up to it. Every vertex of the plant near or below the ground is splatted into a small
  // grid, heavier the lower it is; the grid is blurred by three box passes each way (near a Gaussian: Wells, "Efficient
  // synthesis of Gaussian filters by cascaded uniform filters", IEEE PAMI, 1986) over about half the footprint's mean
  // radius, so a trunk's dark reaches 2-3 of its radii and a flower's only round its base, then broken by a few crossed
  // sine waves so its edge is irregular. Made once per specimen, flat on the floor in the pivot, turning with the plant:
  // one more floor layer (no pass of its own, nothing animated), between the round shadow and the shadow map's floor.
  // (128 cells: at 64 a wide root foot's patch showed its cells as stair-steps at foot-view distance)
  const CN = 128, contactPx = new Uint8Array(CN * CN * 4).fill(255), contactTex = new THREE.DataTexture(contactPx, CN, CN);
  contactTex.magFilter = contactTex.minFilter = THREE.LinearFilter;
  const contact = flat(contactTex, 0x0d0906, 1, 2.5, 1);
  contact.position.y = 0.00025;
  contact.visible = false;
  pivot.add(contact);
  const placeContact = (object: THREE.Object3D, tall: number) => {
    contact.visible = false;
    // (a scene brings its own ground)
    if (object.getObjectByName('soil')) return;
    const band = 0.03 * tall, pts: number[] = [];
    let far = 0, mean = 0;
    object.updateMatrixWorld(true);
    object.traverse((o) => {
      const mesh = o as THREE.Mesh, p = mesh.isMesh && !(mesh as THREE.InstancedMesh).isInstancedMesh ? mesh.geometry.getAttribute('position') : null;
      const e = o.matrixWorld.elements;
      for (let i = 0; p && i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), wy = e[1] * x + e[5] * y + e[9] * z + e[13];
        if (wy > band || wy < -0.25 * tall) continue;
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wz = e[2] * x + e[6] * y + e[10] * z + e[14], r = Math.hypot(wx, wz);
        pts.push(wx, wz, 1 - Math.max(0, wy) / band);
        far = Math.max(far, r); mean += r;
      }
    });
    if (pts.length < 9) return;
    const sigma = Math.max(1.8 * mean / pts.length, 0.002), half = far + 3 * sigma, cell = (2 * half) / CN, b = Math.max(1, Math.round(sigma / cell));
    let g = new Float32Array(CN * CN), t = new Float32Array(CN * CN), top = 0;
    // (rows from the far side, as the texture's first row lies at +z once the plane is laid flat)
    for (let i = 0; i < pts.length; i += 3) {
      const k = Math.floor((half - pts[i + 1]) / cell) * CN + Math.floor((pts[i] + half) / cell);
      g[k] = Math.max(g[k], pts[i + 2]);
    }
    for (let pass = 0; pass < 6; pass++, [g, t] = [t, g]) for (let r = 0; r < CN; r++) for (let s = 0; s < CN; s++) {
      let sum = 0;
      for (let j = Math.max(0, s - b); j <= Math.min(CN - 1, s + b); j++) sum += g[pass & 1 ? j * CN + r : r * CN + j];
      t[pass & 1 ? s * CN + r : r * CN + s] = sum / (2 * b + 1);
    }
    // (and a tight halo hugging the foot's own outline: only what lies at the floor, blurred over a cell or two, so it
    // is darkest where bark meets floor and fullest in the crotches between roots, where the outline folds in)
    let h = new Float32Array(CN * CN), u = new Float32Array(CN * CN), hTop = 0;
    for (let i = 0; i < pts.length; i += 3) if (pts[i + 2] > 0.9) h[Math.floor((half - pts[i + 1]) / cell) * CN + Math.floor((pts[i] + half) / cell)] = 1;
    for (let pass = 0; pass < 4; pass++, [h, u] = [u, h]) for (let r = 0; r < CN; r++) for (let s = 0; s < CN; s++) {
      let sum = 0;
      for (let j = Math.max(0, s - 2); j <= Math.min(CN - 1, s + 2); j++) sum += h[pass & 1 ? j * CN + r : r * CN + j];
      u[pass & 1 ? s * CN + r : r * CN + s] = sum / 5;
    }
    for (const v of g) top = Math.max(top, v);
    for (const v of h) hTop = Math.max(hTop, v);
    for (let i = 0; i < CN * CN; i++) {
      const x = (i % CN) / 2, z = i / CN / 2, v = Math.max(Math.min(1, (g[i] / top) * 2.4 * (0.6 + 0.2 * (Math.sin(x * 0.7 + 2 * Math.sin(z * 0.45)) + Math.sin(z * 0.8 + 1.7 * Math.sin(x * 0.5))))), 0.8 * Math.min(1, (2.2 * h[i]) / (hTop || 1)));
      contactPx[i * 4 + 3] = 255 * v * v * (3 - 2 * v);
    }
    contactTex.needsUpdate = true;
    contact.scale.set(2 * half, 1, 2 * half);
    contact.visible = true;
  };
  let specimen: THREE.Object3D | null = null;
  let middle = 1; // half the specimen's fitted height
  let tall = 2; // the specimen's height, fitted
  let reach = 1; // the radius it sweeps about its upright axis as it turns, fitted
  let low = 0; // 0 a tall plant (a tree) .. 1 a low, wide one (a lawn): how much it is framed as a low plant
  const target = new THREE.Vector3(0, 1, 0); // where the camera looks

  // Scales an object to a ball of radius 1 and stands it on the floor, centred over the pivot.
  const fitObject = (object: THREE.Object3D) => {
    object.position.set(0, 0, 0);
    object.scale.setScalar(1);
    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object), ball = box.getBoundingSphere(new THREE.Sphere());
    const k = 1 / (ball.radius || 1), c = box.getCenter(new THREE.Vector3());
    object.scale.setScalar(k);
    // (a tree's roots run a little below its origin, into the ground: the origin, not the root tips, stands on the floor)
    const base = box.min.y < 0 && box.min.y > -0.25 * (box.max.y - box.min.y) ? 0 : box.min.y;
    object.position.set(-c.x * k, -base * k, -c.z * k);
    // (its reach about its own upright axis: the radius it sweeps as it turns)
    object.updateMatrixWorld(true);
    let reach = 0;
    object.traverse((o) => {
      const p = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry.getAttribute('position') : null;
      if (!p) return;
      // (instanced, as in a scene: each instance's box corners, which is enough for many plants)
      const inst = o as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        if (!inst.geometry.boundingBox) inst.geometry.computeBoundingBox();
        const gb = inst.geometry.boundingBox!;
        for (let i = 0; i < inst.count; i++) {
          inst.getMatrixAt(i, instM);
          instM.premultiply(o.matrixWorld);
          for (let c = 0; c < 8; c++) {
            corner.set(c & 1 ? gb.max.x : gb.min.x, c & 2 ? gb.max.y : gb.min.y, c & 4 ? gb.max.z : gb.min.z).applyMatrix4(instM);
            reach = Math.max(reach, corner.x * corner.x + corner.z * corner.z);
          }
        }
        return;
      }
      const e = o.matrixWorld.elements;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        reach = Math.max(reach, wx * wx + wz * wz);
      }
    });
    return { tall: (box.max.y - box.min.y) * k, foot: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * k, reach: Math.sqrt(reach) };
  };

  let zoom = 1, tilt = 0.08, specimen0 = false;
  const zoomMax = () => 4 + 3 * low; // (a lawn's blades are small: it may be looked at closer)
  const tiltMax = () => 0.75 + 0.35 * low;
  // The view: the specimen as a cylinder (its reach round, its height up), seen from this tilt. The camera backs off
  // until every point of the cylinder is within FILL of the height and a little inside the sides, then looks a
  // little up or down the view so the cylinder sits in the middle (a low patch's depth shows when looked down on).
  const ring: [number, number, number][] = [];
  for (let i = 0; i < 16; i++) for (const y of [0, 1]) ring.push([Math.cos(i * Math.PI / 8), y, Math.sin(i * Math.PI / 8)]);
  // (a 'fill', 'eye' or 'close' framing: its own pitch, fit and, for 'close', a turn of the camera about the plant)
  const framing = options.framing;
  const FRAMED_FILL = 0.85, CLOSE_TURN = 0.45;
  let foot = 2; // the specimen's widest extent along an axis, fitted
  const frame = () => {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2)), tanH = tanV * camera.aspect;
    if (framing === 'eye') { frameEye(tanV, tanH); camera.updateProjectionMatrix(); dirty = true; return; }
    const fillH = framing ? FRAMED_FILL : 0.9 + 0.08 * low; // (a little over the reach for a tree's corners; a low one, its reach exactly)
    const fy = -Math.sin(tilt), fz = -Math.cos(tilt), uy = Math.cos(tilt), uz = -Math.sin(tilt); // (forward, up)
    // (framed: the plant's own box, not the sweep of its turning, bar a margin; 'close' keeps only its lower part)
    // ('close': over 3 m a fifth of a wide crown may run off the sides, and over 25 m only the lowest 60% is kept)
    const metres = tall / (specimen?.scale.x || 1), close = framing === 'close';
    const r = framing ? Math.max(foot / 2, 0.85 * reach) * (close && metres > 3 ? 0.8 : 1) : reach * (1.08 - 0.06 * low);
    const topY = close && metres > 25 ? 0.6 * tall : tall, mid = framing ? topY / 2 : middle;
    const fillV = framing ? FRAMED_FILL : FILL;
    let shift = 0, d = 1;
    for (let pass = 0; pass < 3; pass++) {
      const ty = mid + uy * shift, tz = uz * shift;
      d = 0;
      for (const [cx, cy, cz] of ring) {
        const qx = cx * r, qy = cy * topY - ty, qz = cz * r - tz;
        const along = qy * fy + qz * fz, up = qy * uy + qz * uz;
        d = Math.max(d, Math.abs(up) / (tanV * fillV) - along, Math.abs(qx) / (tanH * fillH) - along);
      }
      let lo = Infinity, hi = -Infinity;
      for (const [, cy, cz] of ring) {
        const qy = cy * topY - ty, qz = cz * r - tz, y = (qy * uy + qz * uz) / (qy * fy + qz * fz + d);
        lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
      shift += ((lo + hi) / 2) * d;
    }
    target.set(0, mid + uy * shift, uz * shift);
    const dz = d / (baseZoom * zoom);
    camera.position.set(0, target.y - fy * dz, target.z - fz * dz);
    if (framing === 'close') camera.position.applyAxisAngle(Y_AXIS, CLOSE_TURN);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    dirty = true;
  };

  // The 'eye' framing: the camera stands at eye height and is aimed, and backed off, until the plant (the same
  // cylinder) is centred and fills FRAMED_FILL of the picture's height or width. The distance is found by halving
  // (it is enough to fit that far or not); the aim for each distance by moving it to the middle of what is seen.
  const frameEye = (tanV: number, tanH: number) => {
    // (the cylinder is the whole turning reach, so a plant that turns stays inside the sides; a plant under 1.5 m stands
    // the camera higher the farther back it is, by a rise of up to 0.55 rad (31 degrees) under 0.5 m or when it is more than
    // three times as wide as tall, so a low or flat one shows its top and not a strip)
    const k = specimen?.scale.x || 1, eye0 = Math.min(1.6 * k, 0.53 * tall), r = Math.max(foot / 2, reach);
    const rise = Math.tan(0.55 * Math.max(clamp(1.5 - tall / k), clamp((r * 2 / tall - 1) / 2)));
    let ty = tall / 2;
    const seen = (d: number) => {
      let lo = Infinity, hi = -Infinity, wide = 0;
      const eye = eye0 + rise * d, sp = Math.sin(Math.atan2(ty - eye, d)), cp = Math.cos(Math.atan2(ty - eye, d));
      for (const [cx, cy, cz] of ring) {
        const qy = cy * tall - eye, qz = cz * r - d, along = qy * sp - qz * cp, up = qy * cp + qz * sp;
        if (along < 0.02) return null;
        const y = up / (along * tanV);
        lo = Math.min(lo, y); hi = Math.max(hi, y); wide = Math.max(wide, Math.abs(cx * r) / (along * tanH));
      }
      return { lo, hi, wide };
    };
    const fits = (d: number) => {
      for (let i = 0; i < 12; i++) { const s = seen(d); if (!s) return false; ty += ((s.lo + s.hi) / 2) * d * tanV; }
      const s = seen(d);
      return !!s && (s.hi - s.lo) / 2 <= FRAMED_FILL && s.wide <= FRAMED_FILL;
    };
    let near = r * 1.02, far = 80 * (tall + r);
    for (let i = 0; i < 36; i++) { const m = (near + far) / 2; if (fits(m)) far = m; else near = m; }
    fits(far);
    target.set(0, ty, 0);
    // (the pointer's drag raises or lowers the camera about the aim; the wheel brings it nearer)
    camera.position.set(0, eye0 + rise * far - ty, far).applyAxisAngle(X_AXIS, -tilt).multiplyScalar(1 / (baseZoom * zoom)).add(target);
    camera.lookAt(target);
  };

  const setSpecimen = (object: THREE.Object3D | null) => {
    if (specimen) pivot.remove(specimen);
    specimen = object;
    if (!object) contact.visible = false;
    if (object) {
      const fitted = fitObject(object);
      tall = fitted.tall;
      foot = fitted.foot;
      middle = Math.max(0.2, tall / 2);
      // (low: 0 when it stands taller than about its span, 1 when it is under half as tall as wide)
      const wasLow = low;
      low = clamp((1.05 - tall / Math.max(0.01, 2 * fitted.reach)) / 0.6);
      reach = Math.max(0.15, fitted.reach);
      // (a new kind of framing: the camera goes back to that kind's own height)
      if (framing) tilt = framing === 'eye' ? 0 : -0.06; // (framed: always back to that framing's own pitch)
      else if (Math.abs(low - wasLow) > 0.15 || !specimen0) tilt = 0.08 + 0.4 * low;
      specimen0 = true;
      shadow.scale.setScalar(THREE.MathUtils.clamp(fitted.foot / 2.2, 0.3, 1.1));
      shadowShade.opacity = 0.6 - 0.2 * low;
      pool.scale.setScalar(THREE.MathUtils.clamp(reach / 1.2, 0.9, 1.4));
      placeContact(object, tall);
      (contact.material as THREE.MeshBasicMaterial).opacity = 0.7 - 0.3 * low;
      brushRadius = 0.2 + 0.05 * (1 - low);
      backend.adopt?.(object);
      pivot.add(object);
      // (smooth leaf edges where the canvas is multisampled)
      object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (const m of [mesh.material].flat()) if (m.alphaTest > 0) { m.alphaToCoverage = msaa; m.needsUpdate = true; }
        // (grass blades are many and thin: on the low tier they take shadow but cast none, the contact shadow does)
        if (mesh.name === 'blades' && shadowTier !== 'high') mesh.castShadow = false;
      });
    }
    pushable = object && typeof (object as unknown as Pushable).setPush === 'function' ? object as unknown as Pushable : null;
    resetSpring(spring);
    if (pushable) setStiffness(spring, pushable.stiffness);
    pushing = false;
    spot.target.position.set(0, middle * (1 - 0.6 * low), 0);
    frame();
    // (the lighting again, then a frame: a scene under water brings its own look, and one without takes it off)
    setLighting(lit);
  };

  // The shadow camera: an orthographic box round the specimen's bounding ball (radius 1 after fitting), looking
  // from the casting light. The floor needs no room of its own: a receiver is only shadowed by what is in the box.
  const fitShadow = () => {
    const caster = rig.rim[0] > 2 * rig.key[0] ? rim : key;
    // (no shadow pass at all when nothing on the stage casts, as in a scene on the phone tier)
    let casts = false;
    specimen?.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.castShadow) casts = true; });
    for (const light of [key, rim]) {
      light.castShadow = shadowTier !== 'off' && light === caster && casts;
      light.target.position.set(0, middle, 0);
      const at = light === key ? rig.key[2] : rig.rim[1];
      light.position.set(...at).normalize().multiplyScalar(6).add(light.target.position);
      const cam = light.shadow.camera, r = 1.08;
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
      cam.near = 6 - r - 0.5; cam.far = 6 + r + 4;
      cam.updateProjectionMatrix();
      light.shadow.needsUpdate = true;
    }
    fill.target.position.set(0, middle, 0);
    fill.position.set(...rig.fill[2]).add(fill.target.position);
  };

  let rig = RIGS.studio, lit: Lighting = 'studio';
  const setLighting = (name: Lighting) => {
    rig = RIGS[lit = name] ?? RIGS.studio;
    hemi.intensity = rig.hemi[0]; hemi.color.set(rig.hemi[1]); hemi.groundColor.set(rig.hemi[2]);
    key.intensity = rig.key[0]; key.color.set(rig.key[1]);
    fill.intensity = rig.fill[0]; fill.color.set(rig.fill[1]);
    renderer.toneMappingExposure = rig.exp;
    rim.intensity = rig.rim[0];
    fitShadow();
    scene.environmentIntensity = rig.env;
    spot.intensity = rig.spot[0]; spot.color.set(rig.spot[1]);
    (pool.material as THREE.MeshBasicMaterial).opacity = rig.pool;
    // (a scene under water: its fog, backdrop and cooler light, in the add-on)
    addOns.medium?.(scene, [hemi, key, fill, rim, spot], specimen);
    dirty = true;
    wake();
  };

  // The pointer: where the spotlight is held (-1..1 across the stage), the drag that turns, the wheel and pinch that zoom.
  const rest = new THREE.Vector2(...(options.light ?? [0.35, 0.45]));
  const aim = rest.clone(), held = rest.clone();
  let pointerOn = options.pointer ?? true;
  let spin = 0; // radians a second about the vertical
  let idleTurn = true, dragging = false, lastX = 0, lastY = 0, lastMove = 0, idle = IDLE;
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0; // the distance between two fingers when the pinch began, over the zoom then
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  const setZoom = (z: number) => { zoom = clamp(z, ZOOM_MIN, zoomMax()); frame(); wake(); };

  // Pushing: a damped spring holds the bend; the pointer sets where it is pulled to, and sweeps across the crown kick it.
  const spring = createSpring();
  let pushable: Pushable | null = null, pushing = false, pushOn = options.push ?? true;
  let pushX = 0, pushY = 0; // where the press began (client pixels)
  const pressAway = new THREE.Vector2(); // the nudge of the press itself: away from the viewer, across the ground
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), box = new THREE.Box3(), corner = new THREE.Vector3(), instM = new THREE.Matrix4();
  const toNdc = (ev: PointerEvent, r: DOMRect) => ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2);
  // (the camera's right and its forward, flat on the ground)
  const ground = () => {
    const e = camera.matrixWorld.elements;
    const right = new THREE.Vector2(e[0], e[2]).normalize(), fwd = new THREE.Vector2(-e[8], -e[10]).normalize();
    return { right, fwd };
  };
  const hitsPlant = (ev: PointerEvent, r: DOMRect) => {
    if (!specimen || !pushable) return false;
    ray.setFromCamera(toNdc(ev, r), camera);
    return ray.intersectObject(specimen, true).length > 0;
  };
  // (whether the pointer is over the specimen's box on screen: cheap enough for every move)
  const overPlant = (ev: PointerEvent, r: DOMRect) => {
    if (!specimen) return false;
    box.setFromObject(specimen);
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
      x0 = Math.min(x0, corner.x); x1 = Math.max(x1, corner.x); y0 = Math.min(y0, corner.y); y1 = Math.max(y1, corner.y);
    }
    toNdc(ev, r);
    // (the crown: the upper two thirds of the box, a little inside its sides)
    const w = (x1 - x0) * 0.1;
    return ndc.x > x0 + w && ndc.x < x1 - w && ndc.y > y0 + (y1 - y0) * 0.33 && ndc.y < y1;
  };
  let sweepX = 0, sweepY = 0, sweepT = 0;

  // Brushing: where the pointer's ray crosses a plane through the specimen's middle, square to the view, kept as a
  // short trail (brush.ts); each frame the trail goes to the plant, which bends away from it in its vertex shader.
  const trail = createTrail(), packed = new Float32Array(BRUSH_POINTS * 4);
  let brushOn = options.brush ?? true, brushRadius = 0.22, brushClock = 0, brushing = false;
  const plane = new THREE.Plane(), hit = new THREE.Vector3();
  const brushAt = (x: number, y: number) => {
    if (still || calm || !brushOn || !specimen) return;
    ray.setFromCamera(ndc.set(x, y), camera);
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(hit), target);
    if (!ray.ray.intersectPlane(plane, hit)) return;
    touchTrail(trail, hit.x, hit.y, hit.z, brushRadius * 0.45);
    brushing = true;
    wake();
  };

  const onMove = (ev: PointerEvent) => {
    if (!pointerOn) return;
    const r = container.getBoundingClientRect();
    if (!still) aim.set(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2);
    if (touches.has(ev.pointerId)) touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // (hovering a mouse or pen over the stage brushes the plant; touches and drags do not)
    const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    if (inside && !dragging && !pushing && ev.pointerType !== 'touch') brushAt(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2);
    else leaveTrail(trail);
    if (touches.size === 2 && pinch) { setZoom(spread() / pinch); return; }
    if (pushing) {
      // (dragged across: pushed that way; dragged up: pushed away from the viewer. Half a bend per stage height)
      const { right, fwd } = ground(), dx = (ev.clientX - pushX) / r.height, dy = (pushY - ev.clientY) / r.height;
      setTarget(spring, pressAway.x + (right.x * dx + fwd.x * dy) * 0.55, pressAway.y + (right.y * dx + fwd.y * dy) * 0.55);
      wake();
      return;
    }
    // A quick sweep of a mouse across the crown: a small gust that way.
    if (!dragging && pushOn && pushable && !calm && !still && ev.pointerType !== 'touch') {
      const now = performance.now(), dt = (now - sweepT) / 1000;
      if (dt > 0 && dt < 0.1 && overPlant(ev, r)) {
        const dx = (ev.clientX - sweepX) / r.height, dy = (sweepY - ev.clientY) / r.height;
        const speed = Math.hypot(dx, dy) / dt; // (stage heights a second)
        const gain = 0.9 * clamp((speed - 0.6) / 2.5);
        if (gain > 0) {
          const { right, fwd } = ground();
          // (an impulse by the distance moved, so a whole sweep adds up to about the same whatever the event rate)
          kick(spring, (right.x * dx + fwd.x * dy * 0.4) * gain, (right.y * dx + fwd.y * dy * 0.4) * gain);
        }
      }
      sweepX = ev.clientX; sweepY = ev.clientY; sweepT = now;
    }
    if (dragging) {
      const now = performance.now(), dt = Math.max(0.001, (now - lastMove) / 1000);
      const ax = ((ev.clientX - lastX) / r.height) * 4, ay = ((ev.clientY - lastY) / r.height) * 2;
      pivot.rotation.y += ax;
      tilt = clamp(tilt + ay, TILT_MIN, tiltMax());
      if (ay) frame();
      spin = clamp(ax / dt, -12, 12);
      lastX = ev.clientX; lastY = ev.clientY; lastMove = now;
    }
    wake();
  };
  const onDown = (ev: PointerEvent) => {
    if (still || !pointerOn) return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    canvas.setPointerCapture(ev.pointerId);
    // (a touch brushes where it lands, once, as a hover would: a ring on water, a stir of grass)
    if (ev.pointerType === 'touch') { const r = container.getBoundingClientRect(); brushAt(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2); }
    if (touches.size === 2) { dragging = false; pushing = false; setTarget(spring, 0, 0); pinch = spread() / zoom; return; }
    idle = 0;
    // Pressed on the plant itself: push it (away from the viewer a little at once), instead of turning the stage.
    if (pushOn && !calm && hitsPlant(ev, container.getBoundingClientRect())) {
      pushing = true; pushX = ev.clientX; pushY = ev.clientY;
      pressAway.copy(ground().fwd).multiplyScalar(0.04);
      setTarget(spring, pressAway.x, pressAway.y);
      canvas.style.cursor = 'grabbing';
      wake();
      return;
    }
    dragging = true; spin = 0;
    lastX = ev.clientX; lastY = ev.clientY; lastMove = performance.now();
    canvas.style.cursor = 'grabbing';
  };
  const onUp = (ev: PointerEvent) => {
    touches.delete(ev.pointerId);
    if (touches.size < 2) pinch = 0;
    if (pushing && !touches.size) { pushing = false; setTarget(spring, 0, 0); canvas.style.cursor = 'grab'; idle = 0; wake(); return; }
    if (!dragging) return;
    dragging = false; idle = 0;
    // (held still before letting go: no throw)
    if (performance.now() - lastMove > 80) spin = 0;
    canvas.style.cursor = 'grab';
    wake();
  };
  const onWheel = (ev: WheelEvent) => {
    if (still || !pointerOn) return;
    ev.preventDefault();
    setZoom(zoom * Math.exp(-ev.deltaY * 0.0015));
  };
  window.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const onLeave = () => leaveTrail(trail);
  canvas.addEventListener('pointerleave', onLeave);

  const frames = new Set<(dt: number, t: number) => void>();
  let dirty = true, drawn = 0, raf = 0, last = 0, visible = true, calm = motionOff();
  let wind = clamp(options.wind ?? 0.35), clock = still ? stillTime : 0;
  const stopMotion = onMotionChange((off) => { calm = off; wake(); });
  const lastStats: StageStats = { triangles: 0, calls: 0, specimen: { triangles: 0, calls: 0 } };

  const draw = () => {
    // (the spotlight, held where the pointer is; for a low plant lower and wider, so it rakes across the blades)
    spot.position.set(held.x * (2.6 + 1.2 * low), (middle + 0.9 + held.y * 1.5) * (1 - low) + (0.45 + 0.35 * (held.y + 1)) * low, 2.6 - 0.4 * low);
    spot.intensity = rig.spot[0] * (1 - 0.3 * low);
    // (a specimen's own pass before the main one, as a scene's water reflection; renderer.info below counts only the main pass)
    (specimen as { prerender?: (r: THREE.WebGLRenderer, s: THREE.Scene, c: THREE.Camera) => void } | null)?.prerender?.(renderer, scene, camera);
    renderer.render(scene, camera);
    lastStats.triangles = renderer.info.render.triangles;
    lastStats.calls = renderer.info.render.calls;
    let tris = 0, calls = 0;
    specimen?.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      calls++;
      const g = m.geometry, n = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      tris += ((g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3) * n;
    });
    lastStats.specimen.triangles = tris;
    lastStats.specimen.calls = calls;
    dirty = false;
    drawn++;
  };
  const render = () => {
    for (const fn of frames) fn(0, clock);
    draw();
  };

  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const blowing = wind > 0 && !calm && frames.size > 0;
    // (the brush: the trail aged and handed to the plant while any of it pushes, once more when it has gone)
    if (brushing) {
      if (calm || !brushOn) clearTrail(trail);
      stepTrail(trail, dt);
      brushClock += dt;
      brushing = packTrail(trail, packed);
      pushable?.setBrush?.(packed, camera.position, brushRadius, brushClock);
      dirty = true;
    }
    if (blowing) clock += dt;
    for (const fn of frames) fn(dt, clock);
    let moving = blowing;
    // (the push: the spring stepped at its fixed rate, handed to the plant; off under reduced motion)
    if (pushable) {
      if (calm) resetSpring(spring);
      if (!springAtRest(spring)) { stepSpring(spring, dt); moving = true; }
      pushable.setPush(spring.x, spring.z);
    }
    // (the spotlight follows the pointer with a little lag)
    if (held.distanceToSquared(aim) > 1e-6) { held.lerp(aim, damp(7, dt)); moving = true; }
    if (!dragging && !pushing) {
      if (Math.abs(spin) > 1e-2) {
        // (thrown: it carries on, losing nearly all its speed each second)
        pivot.rotation.y += spin * dt;
        spin *= Math.pow(0.03, dt);
        moving = true;
      } else if (!calm && idleTurn) {
        idle += dt;
        if (idle > IDLE) pivot.rotation.y += TURN * dt;
        moving = true;
      }
    }
    if (moving || dirty) draw();
    if (moving || brushing) wake();
  };
  function wake() {
    if (still) { render(); return; }
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(tick);
  }

  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) { last = performance.now(); wake(); } });
  seen.observe(container);
  const sized = new ResizeObserver(() => { frame(); wake(); });
  sized.observe(container);
  const onShow = () => { last = performance.now(); wake(); };
  document.addEventListener('visibilitychange', onShow);
  // (the graphics card may take the context away, as when the laptop sleeps; when it comes back, draw again)
  const onLost = (ev: Event) => ev.preventDefault();
  const onRestored = () => { makeEnvironment(); frame(); dirty = true; if (still) render(); else wake(); };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  setLighting(options.lighting ?? 'studio');
  setSpecimen(null);
  if (!pointerOn) canvas.style.cursor = '';

  return {
    renderer, gpu: backend.gpu, scene, camera, pointer: held,
    get drawn() { return drawn; },
    get wind() { return wind; },
    setSpecimen, setLighting, render,
    setWind(s) { wind = clamp(s); dirty = true; wake(); },
    setIdleTurn(on) { idleTurn = on; },
    push(x, z) { if (still || calm) return; pushing = false; setTarget(spring, x, z); wake(); },
    release() { setTarget(spring, 0, 0); wake(); },
    setPushEnabled(on) { pushOn = on; if (!on) { pushing = false; setTarget(spring, 0, 0); wake(); } },
    brushAt,
    brushAway() { leaveTrail(trail); wake(); },
    setBrushEnabled(on) { brushOn = on; if (!on) { clearTrail(trail); wake(); } },
    setPointerEnabled(on) {
      pointerOn = on;
      canvas.style.cursor = on ? 'grab' : '';
      if (on) return;
      // (everything the pointer started lets go: the light goes back to rest, the brush and push are dropped)
      aim.copy(rest); dragging = false; pushing = false; touches.clear(); pinch = 0;
      setTarget(spring, 0, 0); clearTrail(trail);
      wake();
    },
    stats: () => ({ ...lastStats, specimen: { ...lastStats.specimen } }),
    onFrame(fn) { frames.add(fn); wake(); return () => frames.delete(fn); },
    dispose() {
      cancelAnimationFrame(raf);
      stopMotion();
      seen.disconnect(); sized.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onShow);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      scene.environment?.dispose();
      for (const m of [pool, shadow, floor, contact]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      poolTex.dispose(); shadowTex.dispose(); contactTex.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
