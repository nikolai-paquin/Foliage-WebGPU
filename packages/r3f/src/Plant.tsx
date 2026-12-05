import { forwardRef, useEffect, useImperativeHandle, useRef, type ComponentProps } from 'react';
import { useFrame, useThree, type ThreeEvent, type ThreeElements } from '@react-three/fiber';
import * as THREE from 'three';
import { type BarkTextures, createSpring, createTrail, leaveTrail, motionOff, onMotionChange, packTrail, resetSpring, setStiffness, setTarget, springAtRest, stepSpring, stepTrail, touchTrail, clearTrail, BRUSH_POINTS, type Pushable } from '@foliage/three';
import { pushFor, type RecipeInput } from './recipe';
import { usePlant } from './usePlant';

type GroupProps = Omit<ThreeElements['group'], 'ref' | 'children'>;

export interface PlantProps extends GroupProps {
  recipe: RecipeInput;
  /** Overrides the recipe's seed. */
  seed?: number;
  /** Overrides the recipe's level of detail, 0..1. */
  detail?: number;
  /** Wind strength 0..1 (default 0.35). Reduced motion holds the plant still whatever this says. */
  wind?: number;
  /** Pointer brushing and pushing: hover brushes the plant, pressing and dragging bends it (default false). */
  interactive?: boolean;
  /** Where your page serves the scanned bark packs (the assets/bark folder, e.g. "/assets/bark"). The recipe's pack is
   * fetched from there; the procedural bark shows until it arrives. The library fetches nothing without this. */
  barkSrc?: string;
  /** Or a bark pack you loaded yourself (see loadBarkPack), which wins over barkSrc. */
  bark?: BarkTextures | null;
  /** Where your page serves the shipped meshes (the assets/mesh folder, e.g. "/mesh"). A recipe that names one (driftwood)
   * draws it once fetched; the grown fallback shows until then. The library fetches nothing without this. */
  meshSrc?: string;
}

/** A hook for the device's reduced-motion setting, kept in a ref so frames can read it without re-rendering. */
function useCalm() {
  const calm = useRef(motionOff());
  useEffect(() => onMotionChange((off) => { calm.current = off; }), []);
  return calm;
}

const _p = new THREE.Vector3(), _o = new THREE.Vector3(), _s = new THREE.Vector3();

/** One plant: grown from `recipe`, blowing in the wind, optionally answering the pointer. The ref is the outer group. */
export const Plant = forwardRef<THREE.Group, PlantProps>(function Plant({ recipe, seed, detail, wind = 0.35, interactive = false, barkSrc, bark, meshSrc, ...group }, ref) {
  const { object, geometry } = usePlant(recipe, seed, detail, bark, barkSrc, meshSrc);
  const outer = useRef<THREE.Group>(null);
  useImperativeHandle(ref, () => outer.current as THREE.Group);
  const calm = useCalm();
  const camera = useThree((s) => s.camera);
  const clock = useRef(0), brushClock = useRef(0);
  const spring = useRef(createSpring()), trail = useRef(createTrail()), packed = useRef(new Float32Array(BRUSH_POINTS * 4));
  const pressed = useRef(false), brushing = useRef(false);
  const height = Math.max(0.01, geometry.bounds.max[1] - geometry.bounds.min[1]);

  useEffect(() => { if (object) setStiffness(spring.current, (object as Pushable).stiffness); }, [object]);

  useFrame((_, delta) => {
    if (!object) return;
    const dt = Math.min(0.05, delta), off = calm.current;
    // (reduced motion: no clock, no wind, no spring; the plant stands as grown)
    if (!off) clock.current += dt;
    object.update(clock.current, off ? 0 : wind);
    if (off) { resetSpring(spring.current); clearTrail(trail.current); brushing.current = false; }
    if (!interactive && !brushing.current && springAtRest(spring.current)) return;
    if (!springAtRest(spring.current)) stepSpring(spring.current, dt);
    object.setPush(spring.current.x, spring.current.z);
    if (brushing.current) {
      stepTrail(trail.current, dt);
      brushClock.current += dt;
      brushing.current = packTrail(trail.current, packed.current);
      const w = outer.current?.getWorldScale(_s).x ?? 1;
      object.setBrush(packed.current, camera.position, 0.22 * height * w, brushClock.current);
    }
  });

  // The world position of the plant's root, and the push the pointer's hit asks of it.
  const aim = (e: ThreeEvent<PointerEvent>) => {
    if (!outer.current) return;
    outer.current.getWorldPosition(_o);
    const w = outer.current.getWorldScale(_s).x;
    const [x, z] = pushFor(e.point.x - _o.x, e.point.z - _o.z, height * w);
    setTarget(spring.current, x, z);
  };
  const user = group as Record<'onPointerMove' | 'onPointerOut' | 'onPointerDown' | 'onPointerUp', ((e: ThreeEvent<PointerEvent>) => void) | undefined>;
  const handlers = interactive ? {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      user.onPointerMove?.(e);
      if (calm.current) return;
      if (pressed.current) aim(e);
      else if (e.pointerType !== 'touch') {
        const w = outer.current?.getWorldScale(_s).x ?? 1;
        _p.copy(e.point);
        touchTrail(trail.current, _p.x, _p.y, _p.z, 0.22 * height * w * 0.45);
        brushing.current = true;
      }
    },
    onPointerOut: (e: ThreeEvent<PointerEvent>) => { user.onPointerOut?.(e); leaveTrail(trail.current); },
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      user.onPointerDown?.(e);
      if (calm.current) return;
      pressed.current = true;
      leaveTrail(trail.current);
      (e.target as Element | null)?.setPointerCapture?.(e.pointerId);
      aim(e);
    },
    onPointerUp: (e: ThreeEvent<PointerEvent>) => {
      user.onPointerUp?.(e);
      pressed.current = false;
      setTarget(spring.current, 0, 0);
    },
  } : {};

  return (
    <group {...(group as ComponentProps<'group'>)} {...handlers} ref={outer}>
      {object && <primitive object={object} />}
    </group>
  );
});
