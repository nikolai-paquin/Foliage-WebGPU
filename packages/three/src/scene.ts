// A scene: several plants together on a soft disc of lawn, from a small JSON (scenes/<id>/scene.json; the format is
// SceneRecipe in layout.ts). Each distinct plant (recipe, level of detail, seed variant) is grown once and drawn as
// one InstancedMesh a part, so a meadow of a hundred plants costs a few dozen draw calls. The wind shader reads the
// instance matrix (glsl/wind.ts): every instance bends in its own frame on a phase of its own, and the pointer's brush
// is measured in the scene's frame. The scene answers the stage as a plant does (Pushable, update, dispose).
import * as THREE from 'three';
import { createRandom, grow, normalise, validate, PART_NAMES, type Recipe } from '@foliage/core';
import { createWindUniforms, updateWind, type WindUniforms } from './wind';
import { barkTextures, createBarkMaterial, createLeafMaterial, type BarkQuality, type BarkRelief, type LeafPack } from './materials';
import type { BarkTextures } from './bark';
import { brushInto, partMaterials, pushInto, toBufferGeometry, windSettingsOf, type Pushable } from './plant';
import { detailFor, groundTufts, layoutScene, type Footprint, type SceneRecipe, type Tier } from './layout';
import { disposeObject } from './dispose';
import { addOns, need } from './addons';
import { gpuHooks } from './gpu-hooks';
import type { Water } from './water';

export interface SceneOptions {
  /** A plant recipe by id (the scene names plants by id). */
  resolve(id: string): unknown;
  /** 'phone': fewer ferns, grass and flowers, lower detail, a sparser lawn, and no shadows cast. Default 'desktop'. */
  tier?: Tier;
  /** Times the count of ferns, grass and flowers (default 1). */
  density?: number;
  /** Paint the leaf and bark pictures (default true). */
  textures?: boolean;
  /** Loaded scanned bark packs by name (see loadBarkPack), each worn by the plants whose recipe says
   * `surface.barkPack` that name; the others, and every plant until a pack is given, keep the procedural bark.
   * More can arrive later through Scene.setBark. One set of textures serves every instance of a pack. */
  bark?: Record<string, BarkTextures | null | undefined>;
  /** Loaded scanned leaf packs by name (see loadLeafPack), each worn by the plants whose recipe says
   * `foliage.leafPack` that name; more through Scene.setLeaf. */
  leaf?: Record<string, LeafPack | null | undefined>;
  /** The loaded ground pack the scene's `ground.pack` names (see loadGroundPack); or later through setGround. */
  ground?: BarkTextures<THREE.Texture> | null;
  /** The time of year (0..1) for every plant the scene names, as a recipe's `season`; default the scene's own. */
  season?: number;
  /** Snow (0..1) on every plant the scene names, as a recipe's `snow`; default the scene's own. */
  snow?: number;
  /** Loaded mesh packs by name (loadMeshPack in @foliage/three/extras), each drawn in place of the grown geometry of
   * the plants whose recipe's `structure.mesh` names it. */
  mesh?: Record<string, unknown>;
  /** How much of the bark's relief march to run (T-943, as createPlant's `barkRelief`): one bark material a species
   * fades its relief by each pixel's distance from the eye, whichever instance it is. */
  barkRelief?: BarkRelief;
  /** 'baked' (T-962, as createPlant's `barkQuality`): one cheap bark material a species, its tile baked once. */
  barkQuality?: BarkQuality;
}

export interface SceneStats {
  /** Triangles drawn in the main pass (every instance counted), draw calls (one an instanced part), instances. */
  triangles: number;
  calls: number;
  instances: number;
  /** Distinct plants grown (recipe, detail and seed variant). */
  grown: number;
  /** Plants drawn as impostors (set by addImpostors in @foliage/three/impostor). */
  impostors?: number;
  /** The water's reflection pass (not in the counts above), as last drawn: draw calls, triangles, target size. */
  reflection?: { calls: number; triangles: number; width: number; height: number };
}

/** A plant entry in a scene made whole: an id, or an inline recipe that may start `from` an id. */
export function resolvePlant(entry: string | Record<string, unknown>, resolve: (id: string) => unknown): Recipe {
  let raw: Record<string, unknown>;
  if (typeof entry === 'string') {
    const found = resolve(entry);
    if (!found) throw new Error(`The scene names a plant that is not there: ${entry}`);
    raw = found as Record<string, unknown>;
  } else {
    const { from, ...rest } = entry as Record<string, unknown> & { from?: string };
    const base = from ? (resolve(from) as Record<string, unknown> | undefined) : undefined;
    if (from && !base) throw new Error(`The scene names a plant that is not there: ${from}`);
    raw = { version: 1, id: from ?? 'inline', name: from ?? 'Inline', seed: 1, ...(base ?? {}) };
    for (const [k, v] of Object.entries(rest)) {
      // (a layer given inline changes only the fields it names)
      raw[k] = v && typeof v === 'object' && !Array.isArray(v) && raw[k] && typeof raw[k] === 'object' ? { ...(raw[k] as object), ...v } : v;
    }
  }
  const problems = validate(raw);
  if (problems.length) throw new Error(`A plant in the scene is not a valid recipe: ${problems[0]}`);
  return normalise(raw);
}

// One grown plant (a recipe at a detail), with its wind and its seed variants.
interface Species { recipe: Recipe; detail: number; wind: WindUniforms; variants: Map<number, ReturnType<typeof grow>> }

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _q2 = new THREE.Quaternion(), _ax = new THREE.Vector3();
/** A turn about the vertical by `yaw`, then tipped by `tilt` ([axis angle, tilt], radians) about a level axis. */
const tipped = (yaw: number, tilt?: [number, number]) => { _q.setFromAxisAngle(_up, yaw); return tilt ? _q.multiply(_q2.setFromAxisAngle(_ax.set(Math.cos(tilt[0]), 0, Math.sin(tilt[0])), tilt[1])) : _q; };

export class Scene extends THREE.Group implements Pushable {
  readonly recipe: SceneRecipe;
  readonly stiffness: number;
  readonly stats: SceneStats = { triangles: 0, calls: 0, instances: 0, grown: 0 };
  private readonly species: Species[] = [];
  private readonly extras: THREE.Texture[] = [];
  private readonly barks: { mesh: THREE.InstancedMesh; s: Species; settings: ReturnType<typeof windSettingsOf> }[] = [];
  private readonly packs: Record<string, BarkTextures | null | undefined> = {};
  private readonly leafy: { mesh: THREE.InstancedMesh; s: Species; settings: ReturnType<typeof windSettingsOf> }[] = [];
  private readonly leaves: Record<string, LeafPack | null | undefined> = {};
  private soil: THREE.Mesh | null = null;
  private dressed?: { update(t: number, k: number): void };
  private readonly textures: boolean;
  private readonly relief?: BarkRelief;
  private readonly quality?: BarkQuality;
  /** The scene's pond (scene.json `water`), or null. */
  readonly water: Water | null = null;

  constructor(recipe: SceneRecipe, options: SceneOptions) {
    super();
    this.recipe = recipe;
    this.name = recipe.name;
    // (read by the stage, which puts the water's look on its scene and lights: medium in underwater.ts)
    if (recipe.medium) this.userData.medium = recipe.medium;
    const tier = options.tier ?? 'desktop', textures = this.textures = options.textures ?? true;
    this.relief = options.barkRelief;
    this.quality = options.barkQuality;
    Object.assign(this.packs, options.bark);
    Object.assign(this.leaves, options.leaf);
    const bySpecies = new Map<string, Species>();
    const speciesOf = (r: Recipe, detail: number) => {
      const key = `${JSON.stringify(r)}@${detail.toFixed(3)}`;
      let s = bySpecies.get(key);
      if (!s) { s = { recipe: r, detail, wind: createWindUniforms(), variants: new Map() }; bySpecies.set(key, s); this.species.push(s); }
      return s;
    };
    // (variant v of a species: its recipe grown with another seed, once)
    const variant = (s: Species, v: number) => {
      let g = s.variants.get(v);
      if (!g) { g = grow({ ...s.recipe, seed: (s.recipe.seed + v * 1013) >>> 0, detail: s.detail }); s.variants.set(v, g); }
      return g;
    };

    // The items: each plant resolved and its first variant grown, for its footprint; then the layout.
    // (the season, the option's or the scene's, put on every plant it names)
    const season = options.season ?? recipe.season;
    // (snow the same way: the option's or the scene's, on every plant; materials only, so no plant's geometry changes)
    const snow = options.snow ?? recipe.snow;
    const resolve = season === undefined && snow === undefined ? options.resolve : (id: string) => { const r = options.resolve(id); return r && { ...(r as object), ...(season === undefined ? {} : { season }), ...(snow === undefined ? {} : { snow }) }; };
    const items = recipe.items.map((item) => speciesOf(resolvePlant(item.plant, resolve), detailFor(item, tier)));
    const feet: Footprint[] = items.map((s) => {
      const b = variant(s, 0).bounds;
      return { kind: s.recipe.kind, reach: Math.max(0.02, Math.abs(b.min[0]), Math.abs(b.max[0]), Math.abs(b.min[2]), Math.abs(b.max[2])) };
    });
    const places = layoutScene(recipe, feet, tier, options.density ?? 1);
    // (a pond: what stands in it sinks its base under the surface, what floats lies on it)
    const shore = recipe.water ? need('shoreOf', 'a scene with water')(recipe.seed, recipe.radius, recipe.water) : null;
    const yOf = (i: number) => (!shore || !recipe.items[i].inWater ? 0 : recipe.items[i].inWater === 'float' ? shore.level + 0.004 : shore.level - 0.12);
    // (gathered by species and variant: items naming the same plant at the same detail share their draw calls)
    const groups = new Map<string, { s: Species; v: number; ground: boolean; at: { x: number; z: number; yaw: number; scale: number; y?: number; tilt?: [number, number] }[] }>();
    const add = (s: Species, v: number, ground: boolean, at: { x: number; z: number; yaw: number; scale: number; y?: number; tilt?: [number, number] }) => {
      const key = `${this.species.indexOf(s)}:${v}:${ground}`;
      let g = groups.get(key);
      if (!g) { g = { s, v, ground, at: [] }; groups.set(key, g); }
      g.at.push(at);
    };
    // (an item's `tilt` tips each instance about a random level axis, its `sink` sets it into the ground)
    const tip = createRandom(recipe.seed).fork('tilt');
    for (const p of places) {
      const it = recipe.items[p.item], tilt: [number, number] | undefined = it.tilt ? [tip.float() * 6.283, tip.range(0.2, 1) * it.tilt * Math.PI / 180] : undefined;
      add(items[p.item], p.variant, false, { ...p, y: yOf(p.item) - (it.sink ?? 0) * p.scale, tilt });
    }
    if (recipe.ground !== false && recipe.ground?.plant !== false) {
      const gr = recipe.ground ?? {};
      const s = speciesOf(resolvePlant((gr.plant as string) ?? 'lawn', resolve), (gr.detail ?? 0.1) * (tier === 'phone' ? 0.7 : 1));
      for (const t of groundTufts(recipe.seed, recipe.radius, gr.spacing ?? 0.9, tier)) if (!shore || shore.at(t.x, t.z) > 1.15) add(s, 0, true, t);
    }

    // The meshes: one InstancedMesh a part for each species variant.
    for (const { s, v, ground, at } of groups.values()) {
      const geometry = addOns.mesh?.(s.recipe, options.mesh, s.detail) ?? variant(s, v);
      const settings = windSettingsOf(geometry, s.recipe);
      for (const part of PART_NAMES) {
        const data = geometry.parts[part];
        if (!data) continue;
        const { material, depth } = partMaterials(part, data, s.recipe, s.wind, settings, textures, this.barkOf(s.recipe), this.leaves[s.recipe.foliage?.leafPack], options.barkRelief, options.barkQuality);
        // (under water every plant moves in the surge, underwater.ts in the add-on)
        if (recipe.medium) addOns.surge?.({ material, depth });
        const mesh = new THREE.InstancedMesh(toBufferGeometry(data, part), material, at.length);
        at.forEach((t, i) => mesh.setMatrixAt(i, _m.compose(_p.set(t.x, t.y ?? 0, t.z), tipped(t.yaw, t.tilt), _s.setScalar(t.scale))));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        // (the stage gives 'blades' shadows only on its high tier; the lawn takes shadow and casts none)
        mesh.name = ground ? 'ground' : part;
        mesh.castShadow = !ground && tier !== 'phone';
        mesh.receiveShadow = true;
        mesh.customDepthMaterial = depth;
        mesh.frustumCulled = false;
        if (part === 'bark' && options.barkQuality === 'baked') mesh.renderOrder = 1;
        // (what it was grown from: @foliage/three/impostor reads it to bake far plants)
        mesh.userData.grown = [s.recipe, geometry, s.wind];
        if (part === 'bark') this.barks.push({ mesh, s, settings });
        if (material.userData.leafCard) this.leafy.push({ mesh, s, settings });
        this.add(mesh);
        this.stats.calls++;
        this.stats.triangles += (data.indices.length / 3) * at.length;
      }
      this.stats.instances += at.length;
    }
    // (an item's `dress`: its rocks dressed with sea life by their tide bands, dress.ts in the add-on)
    if (recipe.items.some((i) => i.dress)) this.dressed = need('dress', 'a dressed rock')(this, recipe, items, [...groups.values()], variant as never, resolve, tier === 'phone', recipe.seed);
    this.stats.grown = this.species.reduce((n, s) => n + s.variants.size, 0);
    this.stiffness = this.species.reduce((a, s) => a + s.recipe.motion.stiffness, 0) / Math.max(1, this.species.length);
    if (recipe.ground !== false) this.addSoil(recipe, shore);
    if (shore && recipe.water) {
      // (a dark contact where each stem in the water meets it)
      const contacts = places.filter((p) => recipe.items[p.item].inWater).map((p) => ({ x: p.x, z: p.z, r: Math.max(0.08, feet[p.item].reach * p.scale * (recipe.items[p.item].inWater === 'float' ? 0.9 : 0.3)), k: 0.55 }));
      const water = this.water = new (need('Water', 'a scene with water'))(shore, recipe.water, tier, contacts);
      this.add(water);
      this.stats.calls++;
      this.stats.triangles += (water.geometry.index?.count ?? 0) / 3;
      this.stats.reflection = water.reflection;
    }
    if (options.ground) this.setGround(options.ground);
  }

  /** The leaf packs the scene's plants name, each once. */
  get leafPacks(): string[] {
    return [...new Set(this.leafy.map((b) => b.s.recipe.foliage?.leafPack).filter((n): n is Exclude<typeof n, 'none'> => !!n && n !== 'none'))];
  }

  /** Puts on leaf packs that have arrived (by name), changing only the leaf materials of the plants that name them. */
  setLeaf(packs: Record<string, LeafPack | null | undefined>) {
    Object.assign(this.leaves, packs);
    for (const { mesh, s, settings } of this.leafy) {
      const name = s.recipe.foliage?.leafPack;
      if (!name || !(name in packs)) continue;
      (mesh.material as THREE.Material).dispose();
      mesh.material = createLeafMaterial(s.recipe, s.wind, settings, this.textures, this.leaves[name]);
    }
  }

  /** The ground pack the scene names (null: none). */
  get groundPack(): string | null {
    return (this.recipe.ground && this.recipe.ground.pack) || null;
  }

  /** Lays a loaded ground pack (loadGroundPack) on the soil disc, or takes it off (null: plain dark earth): hex-tiled
   * so its repeat does not show, its edge fading into the floor as the soil's does, shadowed. */
  setGround(t: BarkTextures<THREE.Texture> | null) {
    const soil = this.soil;
    if (!soil) return;
    const old = soil.material as THREE.MeshStandardMaterial, alpha = old.alphaMap;
    // (on a WebGPU page the hook `ground` answers, tsl/scene-ground.ts)
    soil.material = t ? (gpuHooks.ground ?? groundMaterial)(t, alpha, (this.recipe.ground && this.recipe.ground.scale) || 2) : soilMaterial(alpha);
    old.dispose();
    this.caustics();
  }

  /** The bark packs the scene's plants name (those worth loading), each once. */
  get barkPacks(): string[] {
    return [...new Set(this.barks.map((b) => b.s.recipe.surface.barkPack).filter((n): n is Exclude<typeof n, 'none'> => !!n && n !== 'none'))];
  }

  /** The loaded bark pack a plant of the scene wears now (null: the procedural bark). */
  barkOf(r: Recipe) {
    const name = r.surface.barkPack;
    return name ? this.packs[name] ?? null : null;
  }

  /** Puts on bark packs that have arrived (by name, as in the `bark` option), without rebuilding the scene: only the
   * bark materials of the plants that name them change. Null takes a pack off. */
  setBark(packs: Record<string, BarkTextures | null | undefined>) {
    Object.assign(this.packs, packs);
    for (const { mesh, s, settings } of this.barks) {
      const name = s.recipe.surface.barkPack;
      if (!name || !(name in packs)) continue;
      const pack = this.barkOf(s.recipe);
      (mesh.material as THREE.Material).dispose();
      mesh.material = createBarkMaterial(s.recipe, s.wind, settings, this.textures, pack ? barkTextures(pack) : null, this.relief, this.quality);
    }
    // (heard by @foliage/three/impostor, which rebakes far trees in their new bark)
    this.dispatchEvent({ type: 'bark', packs } as never);
  }

  // (under water: the moving light patches on the floor, clocked by the wind's clock; underwater.ts in the add-on)
  private caustics() {
    if (this.recipe.medium && this.soil) addOns.caustics?.(this.soil.material as THREE.Material, this.species[0]?.wind.uTime ?? { value: 0 });
  }

  // Under the lawn, a dark soil with a soft, uneven edge, so the gaps between tufts are earth, not the black floor.
  private addSoil(recipe: SceneRecipe, shore: Parameters<typeof Water.bed>[0] | null) {
    if (typeof document === 'undefined') return;
    const n = 256, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const g = cv.getContext('2d');
    if (!g) return;
    // (a soft core, then seeded soft blobs round the rim, so the edge of the earth wanders like the lawn's)
    const rng = createRandom(recipe.seed).fork('soil');
    const blob = (x: number, y: number, r: number, a: number) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(255,255,255,${a})`); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    };
    blob(n / 2, n / 2, n * 0.47, 1);
    blob(n / 2, n / 2, n * 0.4, 1);
    for (let i = 0; i < 40; i++) {
      const a = rng.float() * Math.PI * 2, d = n * rng.range(0.26, 0.38);
      blob(n / 2 + Math.cos(a) * d, n / 2 + Math.sin(a) * d, n * rng.range(0.06, 0.13), rng.range(0.35, 0.7));
    }
    // (T-994: under a clear pool the soil opaque out past the shore, so the bed shows no stage through it)
    if (shore && (recipe.water!.murk ?? 0.6) < 0.45) {
      g.fillStyle = '#fff'; g.beginPath();
      for (let a = 0; a < 6.3; a += 0.1) { const R = shore.edge(a) * 1.1; g.lineTo(n / 2 + ((shore.cx + Math.cos(a) * R) / ((recipe.ground && recipe.ground.radius) || recipe.radius * 1.05)) * (n / 2), n / 2 + ((shore.cz + Math.sin(a) * R) / ((recipe.ground && recipe.ground.radius) || recipe.radius * 1.05)) * (n / 2)); }
      g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.extras.push(tex);
    const soil = new THREE.Mesh(
      // (a clear pool's soil dips to its bed, water.ts)
      (shore && addOns.Water?.bed(shore, (recipe.ground && recipe.ground.radius) || recipe.radius * 1.05, recipe.water!)) || new THREE.CircleGeometry((recipe.ground && recipe.ground.radius) || recipe.radius * 1.05, 48).rotateX(-Math.PI / 2),
      soilMaterial(tex),
    );
    this.soil = soil;
    this.caustics();
    soil.name = 'soil';
    soil.position.y = 0.004;
    soil.receiveShadow = true;
    soil.renderOrder = 4;
    this.add(soil);
    this.stats.calls++;
    this.stats.triangles += soil.geometry.index!.count / 3;
  }

  /** Sets the wind clock (seconds) and strength (0..1) for every plant (each by its own motion settings). */
  update(time: number, strength: number) {
    for (const s of this.species) updateWind(s.wind, time, strength, s.recipe.motion);
    this.water?.update(time, strength);
    this.dressed?.update(time, strength);
  }

  /** Called by the stage before each main pass: the water's reflection of the plants (soil, lawn and water left out). */
  prerender(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera) {
    if (!this.water) return;
    this.water.reflect(renderer, scene, camera, (o) => {
      if (o.name === 'soil' || o.name === 'ground' || o.name === 'water') return false;
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === this) return true;
      return false;
    });
  }

  /** The pointer's push (world x, z): every plant leans, as in a gust. */
  setPush(x: number, z: number) {
    for (const s of this.species) pushInto(s.wind, this, x, z);
  }

  /** The pointer's brushing trail, in the scene's frame (the shader measures each instance there). */
  setBrush(points: Float32Array, eye: THREE.Vector3, radius: number, time: number) {
    for (const s of this.species) brushInto(s.wind, this, points, eye, radius, time);
    // (the point the pointer holds, along its ray down to the water: a ring there)
    const w = this.water;
    if (!w) return;
    let best = -1;
    for (let k = 0; k * 4 < points.length; k++) if (points[k * 4 + 3] >= 0.999) best = k;
    if (best < 0) return;
    _m.copy(this.matrixWorld).invert();
    const a = _p.set(points[best * 4], points[best * 4 + 1], points[best * 4 + 2]).applyMatrix4(_m), o = _s.copy(eye).applyMatrix4(_m);
    const t = (w.shore.level - o.y) / (a.y - o.y || 1e-9);
    if (t > 0) w.touch(o.x + (a.x - o.x) * t, o.z + (a.z - o.z) * t);
  }

  dispose() {
    this.water?.dispose();
    this.traverse((o) => (o as THREE.Mesh).customDepthMaterial?.dispose());
    for (const t of this.extras) t.dispose();
    disposeObject(this);
    for (const o of this.children) (o as THREE.InstancedMesh).dispose?.();
  }
}

const soilMaterial = (alphaMap: THREE.Texture | null) => new THREE.MeshStandardMaterial({ color: 0x110e09, roughness: 1, metalness: 0, alphaMap, transparent: true, depthWrite: false });

/** The ground's hex-tiling: the plane cut into a triangle grid, two vertices a tile; each vertex reads the tile at a
 * random offset, and a pixel blends its triangle's three readings by sharpened barycentric weight and then by
 * height, so the higher stone or leaf wins (Heitz and Neyret, "High-Performance By-Example Noise using a
 * Histogram-Preserving Blending Operator", HPG 2018; Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(3),
 * 2022), as the scanned bark is read. */
const GROUND_HEX = /* glsl */ `
varying vec2 vGp;
uniform sampler2D uGData;
uniform float uGScale;
vec3 gW; vec2 gO0, gO1, gO2, gP, gDx, gDy;
vec2 gHash(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
vec4 gRead(sampler2D t) { return gW.x * textureGrad(t, gP + gO0, gDx, gDy) + gW.y * textureGrad(t, gP + gO1, gDx, gDy) + gW.z * textureGrad(t, gP + gO2, gDx, gDy); }
void gTiles() {
  gP = vGp * uGScale; gDx = dFdx(gP); gDy = dFdy(gP);
  vec2 s = vec2(gP.x - 0.57735027 * gP.y, 1.15470054 * gP.y) * 2.0, b = floor(s), f = s - b, v1, v2, v3;
  float z = 1.0 - f.x - f.y;
  if (z > 0.0) { gW = vec3(z, f.y, f.x); v1 = b; v2 = b + vec2(0.0, 1.0); v3 = b + vec2(1.0, 0.0); }
  else { gW = vec3(-z, 1.0 - f.y, 1.0 - f.x); v1 = b + 1.0; v2 = b + vec2(1.0, 0.0); v3 = b + vec2(0.0, 1.0); }
  gO0 = gHash(v1); gO1 = gHash(v2); gO2 = gHash(v3);
  vec3 h = vec3(textureGrad(uGData, gP + gO0, gDx, gDy).r, textureGrad(uGData, gP + gO1, gDx, gDy).r, textureGrad(uGData, gP + gO2, gDx, gDy).r);
  gW = gW * gW * gW * exp2(12.0 * (h - max(max(h.x, h.y), h.z)));
  gW /= gW.x + gW.y + gW.z;
}
`;

/** The soil disc wearing a ground pack: colour, normal, roughness and occlusion read by GROUND_HEX in the disc's own
 * metres (one tile `scale` metres across), its soft edge from the same alpha map as the plain soil's. */
function groundMaterial(t: BarkTextures<THREE.Texture>, alphaMap: THREE.Texture | null, scale: number) {
  const m = new THREE.MeshStandardMaterial({ map: t.color, normalMap: t.normal, roughness: 1, metalness: 0, alphaMap, transparent: true, depthWrite: false, envMapIntensity: 0.5 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGData = { value: t.data };
    sh.uniforms.uGScale = { value: 1 / scale };
    sh.vertexShader = 'varying vec2 vGp;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = position.xz;');
    sh.fragmentShader = GROUND_HEX + sh.fragmentShader
      // (the scan a little darker and greyer than shot: under the stage's lights a bare scan reads as a pale rug)
      .replace('#include <map_fragment>', 'gTiles();\nvec4 gD = gRead(uGData);\nvec3 gC = gRead(map).rgb * mix(1.0, gD.b, 0.8);\ndiffuseColor.rgb *= mix(vec3(dot(gC, vec3(0.3, 0.6, 0.1))), gC, 0.8) * 0.55;')
      // (the edge broken by the ground's own height: leaves and stones reach out past it, hollows fall back)
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a = smoothstep(0.15, 0.85, diffuseColor.a * 1.4 - 0.2 + 0.9 * (gD.r - 0.5));')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.75, 1.0, gD.g);')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace(/vNormalMapUv/g, 'gP'))
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'gRead(normalMap)'));
  };
  m.customProgramCacheKey = () => 'foliage-ground-m1';
  return m;
}

/** Builds a scene from its recipe. Throws with a plain message when a plant it names is missing or invalid. */
export function createScene(recipe: SceneRecipe, options: SceneOptions): Scene {
  return new Scene(recipe, options);
}

export type { SceneRecipe, SceneItem, Tier } from './layout';
