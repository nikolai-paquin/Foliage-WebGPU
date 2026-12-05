import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeElements } from '@react-three/fiber';
import type * as THREE from 'three';
import { createScene, motionOff, onMotionChange, type Scene, type SceneRecipe } from '@foliage/three';
import { suspendForExtras } from './extras';
import { scatterRecipe, type RecipeInput } from './recipe';

type GroupProps = Omit<ThreeElements['group'], 'ref' | 'children'>;

export interface ScatterProps extends GroupProps {
  /** The plants to scatter; `count` is shared out over them evenly. */
  recipes: RecipeInput[];
  /** How many plants in all (default 12). */
  count?: number;
  /** Radius of the disc they stand on, metres (default 4). */
  radius?: number;
  seed?: number;
  /** Wind strength 0..1 (default 0.35). */
  wind?: number;
  /** A lawn of grass tufts under them (default false). */
  ground?: boolean;
  /** A ready scene recipe (a `fillBiome` result) shown in place of `recipes`; plants it names by id go through `resolve`. */
  scene?: SceneRecipe;
  resolve?: (id: string) => unknown;
}

/** Several plants placed together by the three.js adapter's scene builder (each distinct plant grown once and
 * instanced). A thin wrapper: layout, wind and disposal are the builder's own. */
export const Scatter = forwardRef<THREE.Group, ScatterProps>(function Scatter({ recipes, count = 12, radius = 4, seed = 1, wind = 0.35, ground = false, scene: given, resolve = () => undefined, ...group }, ref) {
  const key = JSON.stringify([given ?? [recipes, count, radius, seed, ground]]);
  const scene = useMemo(() => given ?? scatterRecipe(recipes, count, radius, seed, ground), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // (an add-on kind among the recipes: suspend until its chunk is in, see extras.ts)
  suspendForExtras(scene, resolve);
  const outer = useRef<THREE.Group>(null);
  useImperativeHandle(ref, () => outer.current as THREE.Group);
  const [built, setBuilt] = useState<Scene | null>(null);
  const clock = useRef(0), calm = useRef(motionOff());
  useEffect(() => onMotionChange((off) => { calm.current = off; }), []);
  useEffect(() => {
    const s = createScene(scene, { resolve });
    setBuilt(s);
    return () => { s.dispose(); setBuilt(null); };
  }, [scene]);
  useFrame((_, delta) => {
    if (!built) return;
    if (!calm.current) clock.current += Math.min(0.05, delta);
    built.update(clock.current, calm.current ? 0 : wind);
  });
  return <group {...(group as object)} ref={outer}>{built && <primitive object={built} />}</group>;
});
