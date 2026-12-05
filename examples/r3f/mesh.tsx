// A shipped mesh: the same driftwood twice. Left: `meshSrc="/mesh"` loads assets/mesh/driftwood/driftwood-root.glb
// (the examples serve ../assets as their public folder). Right: no meshSrc, so nothing is fetched and the grown
// driftwood stands in. Not run by the gate.
import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { Plant } from '@foliage/r3f';

const log = { kind: 'log', name: 'Driftwood root', seed: 18, structure: { form: 'driftwood', length: 0.55, radius: 0.06, taper: 0.35, endA: 'broken', endB: 'broken', stubs: 6, forks: 1, flare: 0.9, crook: 1, sink: 0.1, flutes: 0.8, twist: 0.3, knots: 4, checks: 0, mesh: 'driftwood/driftwood-root' } };

createRoot(document.getElementById('root')!).render(
  <Canvas dpr={1} camera={{ position: [0, 0.5, 1.6], fov: 32 }} onCreated={(s) => { s.camera.lookAt(0, 0.1, 0); (window as unknown as { __r3f: unknown }).__r3f = s; }}>
    <color attach="background" args={['#0b0c0d']} />
    <hemisphereLight args={[0xdfe8ff, 0x2a2622, 1.2]} />
    <directionalLight position={[2, 3, 2]} intensity={2} />
    <Suspense fallback={null}>
      <Plant name="with-mesh" recipe={log} wind={0} meshSrc="/mesh" position={[-0.4, 0, 0]} />
      <Plant name="fallback" recipe={log} wind={0} position={[0.4, 0, 0]} />
    </Suspense>
  </Canvas>,
);
