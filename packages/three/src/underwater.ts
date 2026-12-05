// Under water (T-937), in @foliage/three/extras: the surge that moves kelp and seaweed in place of the air's wind, and the
// look a scene with `medium` takes on the stage (a blue-green depth tint, cooler light, light patches on the floor).
// Written for this project; no code copied.
//
// The surge. Under a passing swell the water near the bed does not blow one way as wind does: it runs to and fro along
// the wave's heading, once each wave period (linear wave theory: Airy, "Tides and Waves", 1845; Dean and Dalrymple,
// "Water Wave Mechanics for Engineers and Scientists", 1991, ch. 4), and a flexible kelp goes with it, its top furthest,
// a little behind the water, the lag growing up the stipe (Koehl, "How do benthic organisms withstand moving water?",
// American Zoologist 24, 1984; Denny, "Biology and the Mechanics of the Wave-Swept Environment", 1988). So, per vertex:
// a lean along one level axis, a 10 s period plus a little of its second harmonic (a real swell's forward rush is
// shorter and stronger than its return), times height share squared; its phase falls with height (a wave seems to run
// up the stem) and with the plant's place along the axis (the swell reaches the far side of the stand a little later).
// No gusts and no flutter. Each point's height is lowered as it leans (as the grass wind does) so a stem bends rather
// than stretches. It replaces the wind's body in the program text (a compile-time choice, as glsl/log-bark.ts does for
// a log's bark), so every other plant's program is unchanged. The stage's wind clock drives it: it stops under reduced
// motion as the wind does, and its strength scales it (half at a calm, one and a half at a gale).
// (no comments inside the GLSL: they would ship in the bundle)
import * as THREE from 'three';
import { gpuHooks } from './gpu-hooks';

const SURGE = /* glsl */ `{
  float fwH = max(uHeight, 0.001);
  vec2 fwAx = fwLocal(vec2(0.94, 0.34));
  float fwP = uTime * 0.6283 + 0.4 * fwPhase() - 0.2 * dot(fwScenePos(vec3(0.0)).xz, vec2(0.94, 0.34)) - 1.2 * wind.x;
  float fwA = uSway * 0.08 / (0.35 + uStiffness) * (0.5 + uWind) * (0.85 + 0.15 * sin(uTime * 0.23));
  vec2 fwO = (fwAx * fwA * ((sin(fwP) + 0.2 * sin(2.0 * fwP + 0.6)) * wind.x * wind.x + 0.25 * sin(fwP - 1.0) * wind.y) + fwLocal(uPush) * wind.x * wind.x) * fwH;
  float fwY = max(transformed.y, 0.0), fwM = length(fwO);
  if (fwM > 0.9 * fwY) fwO *= 0.9 * fwY / max(fwM, 1e-6);
  transformed.xz += fwO;
  transformed.y += sqrt(max(fwY * fwY - dot(fwO, fwO), 0.0)) - fwY;
}
`;

/** Swaps the wind for the surge in a plant part's material and its shadow-pass material (once; a key of their own).
 * test/t937-underwater.test.ts checks the wind's body is still found in glsl/wind.ts and glsl/grass.ts. */
export function surge(p: { material: THREE.Material; depth?: THREE.Material }) {
  if (gpuHooks.surge) return gpuHooks.surge(p) as never; // (WebGPU: the surge as TSL, gpu-hooks.ts)
  for (const m of [p.material, p.depth]) {
    if (!m || m.userData.surge) continue;
    m.userData.surge = 1;
    const before = m.onBeforeCompile, key = m.customProgramCacheKey;
    m.onBeforeCompile = (s, r) => {
      before.call(m, s, r);
      const v = s.vertexShader, a = v.search(/\{\n {2}float (fwH = max|gwLoose)/), b = v.indexOf('\n}\n', a);
      // (a material with no wind, as stone's, is left as it is: it stands still under water too)
      if (a >= 0 && b > a) s.vertexShader = v.slice(0, a) + SURGE + v.slice(b + 3);
    };
    m.customProgramCacheKey = () => key.call(m) + '-surge';
  }
}

// The look of a scene under water. Light in sea water fades exponentially with the path it travels and what is left
// turns blue-green, red going first (Jerlov, "Marine Optics", 1976; Mobley, "Light and Water", 1994): the same as
// three.js's fog in the water's colour, which three's materials (ours too: no shader of ours touches the fog chunks)
// already know, so a program changes only in a scene that asks for it. The fog is measured from the diorama's near
// edge, not the eye: the museum's camera stands well back from a scene (twenty metres and more), and water that thick
// would hide it all. So each frame its clear distance is set to the camera's distance from the scene's middle less the
// scene's fitted radius (1), and it grows linearly to the full tint `reach` × 2 metres beyond: half hidden `reach`
// metres into the scene (default 10). The light from above comes down cooler and greener, the ambient from below a
// dark blue, and the background is the water itself.
type Medium = { tint?: string; reach?: number };
const SEEN = Symbol();
/** Puts a scene's medium (its `medium`, kept on the Scene's userData) on the stage's scene and lights, or takes it off
 * (null, or a specimen without one). Called by the stage after each lighting is set. `lights`: sky, key, fill, rim,
 * spot; the specimen's fitted scale turns the reach into stage units. */
export function medium(scene: THREE.Scene & { [SEEN]?: boolean }, lights: THREE.Light[], specimen: THREE.Object3D | null) {
  const md = specimen?.userData.medium as Medium | undefined;
  if (!md) {
    // (the rim's colour is the one the stage does not set again with each lighting)
    if (scene[SEEN]) { scene.fog = null; scene.background = null; scene[SEEN] = false; lights[3].color.set(0xffffff); scene.onBeforeRender = () => {}; }
    gpuHooks.medium?.(scene); // (WebGPU: the fog and backdrop in its form, gpu-hooks.ts)
    return;
  }
  const tint = new THREE.Color(md.tint ?? '#0f4a5a'), k = specimen!.scale.x || 1;
  const fog = scene.fog = new THREE.Fog(tint.getHex()), deep = 2 * (md.reach ?? 10) * k;
  scene.onBeforeRender = (_r, _s, cam) => { fog.near = Math.max(0, cam.position.length() - 1); fog.far = fog.near + deep; };
  scene.background = tint.clone().multiplyScalar(0.8);
  scene[SEEN] = true;
  const [hemi, key, fill, rim, spot] = lights as [THREE.HemisphereLight, ...THREE.Light[]];
  // (the sky's light comes through the water: its colour pulled to the tint; the bounce from below a dark blue)
  hemi.color.lerp(tint, 0.6).multiplyScalar(1.3); hemi.groundColor.set(0x0a1626); hemi.intensity *= 0.8;
  key.color.multiply(new THREE.Color(0.62, 0.92, 0.88)); key.intensity *= 0.85;
  fill.color.lerp(tint, 0.5);
  rim.color.setRGB(0.55, 0.9, 1);
  spot.color.multiply(new THREE.Color(0.6, 0.9, 1));
  scene.environmentIntensity *= 0.5;
  gpuHooks.medium?.(scene); // (WebGPU: the fog and backdrop in its form, gpu-hooks.ts)
}

// Light patches on the floor (caustics): the wavy surface focuses the sunlight into a moving net of bright lines on
// the bed below (Stam, "Random Caustics: Natural Textures and Wave Theory Revisited", SIGGRAPH 1996 sketch). Here a
// cheap stand-in: two octaves of warped sine waves scrolling at different speeds and headings, each bright where it
// crosses zero (curving lines), multiplied, so the net shifts and breaks as it moves; it brightens the floor's colour.
const CAUSTIC = /* glsl */ `
float caO(vec2 p) { return 1.0 - 0.5 * abs(sin(p.x + 1.3 * sin(p.y * 0.9)) + sin(p.y * 1.1 + 1.2 * sin(p.x * 0.8))); }
`;
/** Lays the moving light patches on a floor material (once), clocked by `time` (the wind clock's uniform). */
export function caustics(m: THREE.Material, time: { value: number }) {
  if (gpuHooks.caustics) return gpuHooks.caustics(m, time) as never; // (WebGPU: the light patches as TSL, gpu-hooks.ts)
  if (m.userData.caustic) return;
  m.userData.caustic = 1;
  const before = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    s.uniforms.uCaT = time;
    s.vertexShader = 'varying vec2 vCa;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCa = position.xz * 9.0;');
    s.fragmentShader = `varying vec2 vCa;\nuniform float uCaT;\n${CAUSTIC}` + s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 + 1.6 * pow(caO(vCa + uCaT * vec2(0.31, 0.2)) * caO(vCa * 1.7 - uCaT * vec2(0.23, 0.37) + 3.0), 6.0);');
  };
  m.customProgramCacheKey = () => key.call(m) + '-caustic';
}
