// Three plants and a small meadow in a React Three Fiber canvas: lights, a ground disc and a camera, nothing else.
// The oak names its bark pack and where the page serves the packs from (barkSrc="/bark"). `?wind=0` holds everything
// still (the gate uses it to tell the pointer's effect from the wind's).
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { Plant, Scatter } from '@foliage/r3f';

const tree = { kind: 'tree', name: 'Oak', seed: 3, structure: { height: 4, trunkRadius: 0.16, branches: 14 }, surface: { bark: '#5b4636', leaf: '#5f8f35', barkPack: 'furrowed' } };
const bush = { kind: 'bush', name: 'Bush', seed: 5 };
const fern = { kind: 'fern', name: 'Fern', seed: 2 };
const meadow = [{ kind: 'grass', name: 'Meadow', seed: 4 }, { kind: 'flower', name: 'Daisies', seed: 6 }];

const given = new URLSearchParams(location.search).get('wind');
const wind = (w: number) => (given === null ? w : Number(given));

// (the gate reaches the scene and camera through this, to find where each plant stands on the screen)
const expose = (s: unknown) => { (window as unknown as { __r3f: unknown }).__r3f = s; };

createRoot(document.getElementById('root')!).render(
  <Canvas shadows dpr={[1, 2]} camera={{ position: [0, 3, 12], fov: 32 }} onCreated={(s) => { s.camera.lookAt(0, 1.8, 0); expose(s); }}>
    <color attach="background" args={['#0b0c0d']} />
    <hemisphereLight args={[0xdfe8ff, 0x2a2622, 1.2]} />
    <directionalLight position={[3, 6, 4]} intensity={2.4} color={0xfff1d6} castShadow />
    <mesh rotation-x={-Math.PI / 2} receiveShadow>
      <circleGeometry args={[9, 64]} />
      <meshStandardMaterial color="#26301f" />
    </mesh>
    <Plant name="plant-oak" recipe={tree} position={[0, 0, 0]} wind={wind(0.4)} interactive barkSrc="/bark" />
    <Plant name="plant-bush" recipe={bush} position={[-3.2, 0, 1]} wind={wind(0.35)} interactive />
    <Plant name="plant-fern" recipe={fern} position={[3, 0, 1.2]} wind={wind(0.35)} detail={0.8} interactive />
    <Scatter name="scatter" recipes={meadow} count={10} radius={1.6} position={[0, 0, -3]} wind={wind(0.35)} />
  </Canvas>,
);
