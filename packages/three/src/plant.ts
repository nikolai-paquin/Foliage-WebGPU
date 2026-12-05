// A grown plant as three.js objects: one mesh per part (bark, leaves, blades), so a tree is at most three draw calls
// in the main pass. Leaves wear the painted atlas with translucency, bark the painted tile; both bend in the layered
// wind and in the pointer's push, and cast and receive shadows (their shadow-pass materials bend the same way).
import * as THREE from 'three';
import { PART_NAMES, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { addWind, createWindUniforms, updateWind, type WindSettings, type WindUniforms } from './wind';
import { barkAttributes, type BarkTextures } from './bark';
import { barkTextures, createBarkMaterial, createDepthMaterial, createGrassMaterial, createLeafMaterial, createPetalMaterial, type BarkQuality, type BarkRelief, type LeafPack } from './materials';
import { BRUSH_POINTS } from './brush';
import { addOns, need } from './addons';
import { disposeObject } from './dispose';
import type { PartName } from '@foliage/core';

/** Plain arrays as a three.js geometry: the wind data as a vec4 attribute named `wind`, the occlusion estimate as a
 * float attribute `occlusion` and, on leaves, the per-leaf random as a float attribute `tint`. For the `bark` part,
 * the bark shader's per-vertex figures as vec4 attributes `bark` and `barkJoint` (see barkAttributes in bark.ts). */
export function toBufferGeometry(mesh: MeshData, part?: PartName): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
  g.setAttribute('wind', new THREE.BufferAttribute(mesh.wind, 4));
  if (mesh.occlusion) g.setAttribute('occlusion', new THREE.BufferAttribute(mesh.occlusion, 1));
  if (mesh.tint) g.setAttribute('tint', new THREE.BufferAttribute(mesh.tint, 1));
  if (part === 'bark') {
    // (and `barkJoint`, the parent's bark coordinates over each limb's collar, for the shader's cross-fade)
    const a = barkAttributes(mesh.positions, mesh.uvs, mesh.joint);
    g.setAttribute('bark', new THREE.BufferAttribute(a.bark, 4));
    g.setAttribute('barkJoint', new THREE.BufferAttribute(a.joint, 4));
  }
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface PlantOptions {
  /** Paint and use the leaf atlas and bark textures (default true; false gives plain coloured cards). */
  textures?: boolean;
  /** A scanned bark pack (three.js textures or image sources; see loadBarkPack) for the bark in place of the
   * procedural one. Without it the procedural bark is drawn and nothing is downloaded. */
  bark?: BarkTextures | null;
  /** A scanned leaf pack (see loadLeafPack) worn in place of the painted leaf atlas; without it the atlas is painted
   * and nothing is downloaded. */
  leaf?: LeafPack | null;
  /** A loaded mesh pack (loadMeshPack in @foliage/three/extras): drawn in place of the grown geometry if the recipe's
   * `structure.mesh` names it. */
  mesh?: unknown;
  /** How much of the bark's relief march to run (T-943): absent or 'full' as always; 'none' never; `{ near, far }`
   * (metres, default 3 and 8) full to `near` from the eye, fading to none at `far` (see BarkRelief). */
  barkRelief?: BarkRelief;
  /** 'baked' (T-962, for games): the bark's surface baked once per bark recipe into a tiling picture and read by a cheap shader
   * (needs the game entry, @foliage/three's game module), and the bark drawn after the leaves; absent or 'detailed' as always (BarkQuality). */
  barkQuality?: BarkQuality;
}

/** Anything the stage can push with the pointer: it hands on a bend (world x, z, in heights of the object). */
export interface Pushable {
  setPush(x: number, z: number): void;
  /** recipe motion.stiffness, for the spring. */
  readonly stiffness: number;
  /** The pointer's brushing trail in world space: `points` 4 a point (x, y, z, strength; see brush.ts), the eye
   * they were seen from, the brush's radius, and a clock in seconds. Optional. */
  setBrush?(points: Float32Array, eye: THREE.Vector3, radius: number, time: number): void;
}

const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

// How each kind answers the pointer's brush: how far it leans away, how much its leaves shiver. No kind leans any
// more (owner, 2026-11-27: the blades splaying out round the pointer read as a magnifying glass passing over the
// plant); the lean stays in the wind shader for a caller that sets `brushLean` itself.
const BRUSH_KIND: Record<string, [number, number]> = { grass: [0, 0], fern: [0, 0.6], flower: [0, 0.5], bush: [0, 1], tree: [0, 1], litter: [0, 0], palm: [0, 1], bamboo: [0, 1], succulent: [0, 0], rock: [0, 0], log: [0, 0], fungus: [0, 0], aquatic: [0, 0.2], vine: [0, 1] };

/** A plant's wind settings: its height (from its geometry), its recipe's motion and how it answers the brush. */
export function windSettingsOf(geometry: PlantGeometry, recipe: Recipe): WindSettings {
  const height = Math.max(0.01, geometry.bounds.max[1] - geometry.bounds.min[1]);
  const [brushLean, brushFlutter] = BRUSH_KIND[recipe.kind] ?? [0, 1];
  return { height, ...recipe.motion, brushLean, brushFlutter };
}

/** One part's material and its shadow-pass material, bending in `wind`. Shared by Plant and the scene's instances.
 * `relief`: the bark's relief march (BarkRelief); the bark material it makes serves any number of instances. */
export function partMaterials(part: PartName, data: MeshData, recipe: Recipe, wind: WindUniforms, settings: WindSettings, textures = true, bark?: BarkTextures | null, leaf?: LeafPack | null, relief?: BarkRelief, quality?: BarkQuality) {
  // (petals and blades need their tint and occlusion; without them they take the plain wind material)
  // (a shipped mesh's level brings its own material: mesh.ts)
  if ((data as { m?: { material: THREE.Material; depth?: THREE.Material } }).m) return (data as unknown as { m: { material: THREE.Material; depth?: THREE.Material } }).m;
  const thin = !!(data.tint && data.occlusion);
  const material = part === 'bark'
    // (cacti and bamboo culms: a waxy skin, its ribs and nodes all in the geometry and its occlusion, the finer grain in
    // the skin shader, skin.ts)
    ? recipe.kind === 'succulent' || recipe.kind === 'bamboo' || recipe.kind === 'aquatic' ? textures ? need('skin', `kind "${recipe.kind}"`)(recipe, wind, settings) : Object.assign(createBarkMaterial(recipe, wind, settings, false), { roughness: 0.55 })
    : createBarkMaterial(recipe, wind, settings, textures, bark ? barkTextures(bark) : null, relief, quality)
    : part === 'petals'
      // (a log's bare wood and moss, a mushroom, a fallen tree's root plate and pit, T-933: the solid material)
      ? recipe.kind === 'log' || recipe.kind === 'fungus' || +(recipe.structure as { fallen?: number }).fallen! > 0 ? need('solid', `kind "${recipe.kind}"`)(recipe) : thin ? createPetalMaterial(recipe, wind, settings) : addWind(new THREE.MeshStandardMaterial({ color: recipe.surface.petal ?? '#f4f1ea', roughness: 0.6, side: THREE.DoubleSide }), wind, settings)
      : part === 'blades' && thin
        ? createGrassMaterial(recipe, wind, settings)
        : createLeafMaterial(recipe, wind, settings, textures, leaf);
  const out = { material, depth: createDepthMaterial(wind, settings, part === 'blades' && thin) };
  // (kelp and seaweed: the to-and-fro surge in place of the wind, underwater.ts in the add-on; stony coral stays still)
  if (recipe.kind === 'aquatic' && recipe.motion.sway > 0) addOns.surge?.(out);
  return out;
}

/** Sets a plant's (or a scene's) brush uniforms from the stage's trail, brought into `frame`'s own space. */
export function brushInto(u: WindUniforms, frame: THREE.Object3D, points: Float32Array, eye: THREE.Vector3, radius: number, time: number) {
  _m.copy(frame.matrixWorld).invert();
  let on = 0;
  for (let k = 0; k < BRUSH_POINTS; k++) {
    const s = points[k * 4 + 3] ?? 0, b = u.uBrush.value[k];
    _v.set(points[k * 4], points[k * 4 + 1], points[k * 4 + 2]).applyMatrix4(_m);
    b.set(_v.x, _v.y, _v.z, s);
    if (s !== 0) on = 1;
  }
  u.uBrushEye.value.copy(eye).applyMatrix4(_m);
  u.uBrushRadius.value = radius / Math.max(1e-6, frame.getWorldScale(_s).x);
  u.uBrushOn.value = on;
  u.uBrushTime.value = time;
}

/** A push in world space (x, z) as one in `frame`'s own space. */
export function pushInto(u: WindUniforms, frame: THREE.Object3D, x: number, z: number) {
  frame.getWorldQuaternion(_q).invert();
  _v.set(x, 0, z).applyQuaternion(_q);
  u.uPush.value.set(_v.x, _v.z);
}

/** A plant on a three.js scene: a group of its parts, with its wind clock and strength. */
export class Plant extends THREE.Group implements Pushable {
  /** Shared by every part's material, shadow pass included: set through update() and setPush(). */
  readonly wind: WindUniforms;
  readonly parts: Partial<Record<PartName, THREE.Mesh>> = {};
  readonly stiffness: number;
  private readonly motion: { sway: number; stiffness: number };
  private readonly recipe: Recipe;
  private readonly settings: WindSettings;
  private readonly textures: boolean;
  private readonly relief?: BarkRelief;
  private readonly quality?: BarkQuality;

  constructor(geometry: PlantGeometry, recipe: Recipe, options: PlantOptions = {}) {
    super();
    // (a shipped mesh the recipe names and the page has loaded, in place of the grown geometry)
    geometry = addOns.mesh?.(recipe, options.mesh) ?? geometry;
    this.name = recipe.name;
    this.wind = createWindUniforms();
    this.motion = recipe.motion;
    this.stiffness = recipe.motion.stiffness;
    const settings = this.settings = windSettingsOf(geometry, recipe);
    const textures = this.textures = options.textures ?? true;
    this.recipe = recipe;
    this.relief = options.barkRelief;
    this.quality = options.barkQuality;
    for (const part of PART_NAMES) {
      const data = geometry.parts[part];
      if (!data) continue;
      const { material, depth } = partMaterials(part, data, recipe, this.wind, settings, textures, options.bark, options.leaf, options.barkRelief, options.barkQuality);
      const mesh = new THREE.Mesh(toBufferGeometry(data, part), material);
      mesh.name = part;
      // (game bark: drawn after the leaves, so the leaves in front hide it before its shader runs, T-962)
      if (part === 'bark' && options.barkQuality === 'baked') mesh.renderOrder = 1;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      // (the wind moves vertices a little beyond the still bounds; never cull a plant that is on screen)
      mesh.frustumCulled = false;
      this.parts[part] = mesh;
      this.add(mesh);
    }
  }

  /** Puts on a scanned bark pack (see loadBarkPack) once it has loaded, or takes it off (null): the procedural bark
   * is drawn until then, so a page can show the plant at once and load the pack after. */
  setBark(bark: BarkTextures | null) {
    const mesh = this.parts.bark;
    if (!mesh) return;
    (mesh.material as THREE.Material).dispose();
    mesh.material = createBarkMaterial(this.recipe, this.wind, this.settings, this.textures, bark ? barkTextures(bark) : null, this.relief, this.quality);
  }

  /** Puts on a scanned leaf pack (see loadLeafPack) once it has loaded, or takes it off (null): the painted atlas is
   * drawn until then. */
  setLeaf(leaf: LeafPack | null) {
    for (const mesh of Object.values(this.parts)) {
      if (!mesh || !(mesh.material as THREE.Material).userData.leafCard) continue;
      (mesh.material as THREE.Material).dispose();
      mesh.material = createLeafMaterial(this.recipe, this.wind, this.settings, this.textures, leaf);
    }
  }

  /** Sets the wind clock (seconds) and strength (0..1). */
  update(time: number, strength: number) {
    updateWind(this.wind, time, strength, this.motion);
  }

  /** The pointer's push as a bend in world space (x, z, in plant heights at the top); 0, 0 lets it stand. */
  setPush(x: number, z: number) {
    // (into the plant's own frame: the stage turns it)
    pushInto(this.wind, this, x, z);
  }

  /** The pointer's brushing trail (see Pushable.setBrush), brought into the plant's own frame. */
  setBrush(points: Float32Array, eye: THREE.Vector3, radius: number, time: number) {
    brushInto(this.wind, this, points, eye, radius, time);
  }

  /** Frees the plant's geometries and materials. */
  dispose() {
    for (const m of Object.values(this.parts)) m?.customDepthMaterial?.dispose();
    disposeObject(this);
  }
}

/** Builds a plant's meshes from grown geometry and its recipe (for the colours and the motion settings). */
export function createPlant(geometry: PlantGeometry, recipe: Recipe, options?: PlantOptions): Plant {
  return new Plant(geometry, recipe, options);
}
