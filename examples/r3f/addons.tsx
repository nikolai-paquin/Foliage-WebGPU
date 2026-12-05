// The add-on chunk, loaded on demand: a tree (a base kind) and, when the page is asked for it with `?addon`, a toadstool
// (an add-on kind) in a <Canvas> with a Suspense fallback. The gate loads the page both ways and watches the network:
// without `?addon` the add-on chunk must never be requested, with it exactly once. `window.__chunks` says what happened.
import { Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { Plant } from '@foliage/r3f';

const tree = { kind: 'tree', name: 'Oak', seed: 3, structure: { height: 4, trunkRadius: 0.16, branches: 14 } };
const fungus = { kind: 'fungus', name: 'Toadstool', seed: 3 };
const addon = new URLSearchParams(location.search).has('addon');

const state = ((window as unknown as { __chunks: Record<string, unknown> }).__chunks = { fallback: 0, ready: false });

// (shown while a plant is waiting for its chunk; counts how often it was on screen)
function Waiting() {
  useEffect(() => { (state.fallback as number)++; }, []);
  return null;
}
// (mounted only once everything above it in the boundary has resolved)
function Done() {
  useEffect(() => { state.ready = true; }, []);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <Canvas dpr={1} camera={{ position: [0, 1.5, 7], fov: 32 }} onCreated={(s) => { s.camera.lookAt(0, 1, 0); (window as unknown as { __r3f: unknown }).__r3f = s; }}>
    <color attach="background" args={['#0b0c0d']} />
    <hemisphereLight args={[0xdfe8ff, 0x2a2622, 1.2]} />
    <Suspense fallback={<Waiting />}>
      <Plant name="plant-tree" recipe={tree} wind={0} position={[-1.2, 0, 0]} />
      {addon && <Plant name="plant-fungus" recipe={fungus} wind={0} position={[1.2, 0, 0]} />}
      <Done />
    </Suspense>
  </Canvas>,
);
