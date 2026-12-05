// A discreet scale cue drawn over the stage (the studio's default view, ?frame=b): beside a plant taller than 3 m a 1.8 m figure, beside
// a smaller one a rule of a round length. It is an SVG laid over the picture and moved each frame by projecting two
// points on the floor beside the plant through the stage's camera; the plant is scaled to a ball of radius 1 by the
// stage, so its scale (world units a metre) gives the metres. No drawing in the WebGL scene, nothing for the library.
import { Box3, Matrix4, Vector3, type Camera, type Mesh, type Object3D } from 'three';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, string>) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
};
// (round rule lengths, metres, longest first)
const RULES: [number, string][] = [[1, '1 m'], [0.5, '50 cm'], [0.2, '20 cm'], [0.1, '10 cm'], [0.05, '5 cm'], [0.02, '2 cm']];

export interface ScaleCue { update(): void }

/** Lays the cue over `host`. `plantOf` says what is on the stage now (or null); `camera` is the stage's. */
export function createScaleCue(host: HTMLElement, camera: Camera, plantOf: () => Object3D | null): ScaleCue {
  const svg = svgEl('svg', { class: 'scale-cue', 'aria-hidden': 'true' }) as SVGSVGElement;
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;overflow:visible';
  const ink = 'rgba(235,238,245,0.62)';
  const person = svgEl('g', { fill: ink });
  // (a plain standing figure in a box 1 tall and 0.28 wide: a head, a body with arms, two legs)
  person.append(svgEl('circle', { cx: '0.14', cy: '0.065', r: '0.05' }),
    svgEl('path', { d: 'M0.05 0.14 Q0.14 0.115 0.23 0.14 L0.25 0.5 L0.21 0.5 L0.2 0.3 L0.19 0.5 L0.14 0.5 L0.09 0.5 L0.08 0.3 L0.07 0.5 L0.03 0.5 Z' }),
    svgEl('path', { d: 'M0.08 0.5 L0.14 0.5 L0.14 1 L0.095 1 Z M0.14 0.5 L0.2 0.5 L0.185 1 L0.14 1 Z' }));
  const rule = svgEl('g', { stroke: ink, 'stroke-width': '1.5', fill: 'none' });
  const bar = svgEl('line', {}), tickA = svgEl('line', {}), tickB = svgEl('line', {});
  rule.append(bar, tickA, tickB);
  const label = svgEl('text', { fill: ink, 'font-size': '14', 'font-family': 'ui-monospace, monospace', 'text-anchor': 'middle', stroke: 'rgba(8,9,10,0.7)', 'stroke-width': '3', 'paint-order': 'stroke' });
  // (a disc on the floor under the cue's foot, drawn as the camera sees it: seen from above it opens into an ellipse
  // and shows the cue standing on the ground, where a bare rule over the dark floor read as hanging in the air; at
  // eye height it closes to a line)
  const ground = svgEl('ellipse', { fill: 'rgba(235,238,245,0.09)', stroke: 'rgba(235,238,245,0.34)', 'stroke-width': '1' });
  svg.append(ground, person, rule, label);
  host.append(svg);

  // The plant is measured once, when it or its geometry changes, and in the frame of the turntable it stands on: its
  // height, its floor, and how far it reaches from the turning axis. The stage turns the plant, not the camera, so a
  // box measured in world space each frame grew and shrank with the turn and threw the cue about; measured this way
  // the cue stands still while the plant turns and moves only when the camera does (zoom, tilt, a resize).
  const box = new Box3(), part = new Box3(), p = new Vector3(), inv = new Matrix4(), m4 = new Matrix4();
  let last = '', measured = '', heightM = 0, y0 = 0, reach = 0, side = 1;
  const line = (n: Element, a: number[]) => { n.setAttribute('x1', String(a[0])); n.setAttribute('y1', String(a[1])); n.setAttribute('x2', String(a[2])); n.setAttribute('y2', String(a[3])); };
  type Drawn = Mesh & { boundingBox?: Box3 | null; computeBoundingBox?: () => void };
  return {
    update() {
      const obj = plantOf(), w = host.clientWidth, h = host.clientHeight;
      if (!obj || !w || !h) { svg.style.display = 'none'; return; }
      const k = obj.scale.x || 1, turn = obj.parent ?? obj;
      // (what would make the measure stale: another plant, another fit, new or regrown geometry, another stage size)
      let key = `${obj.id}:${k}:${w}:${h}`;
      obj.traverse((o) => { const g = (o as Mesh).geometry; if (g) key += `:${g.id}.${(g.attributes.position as { version?: number } | undefined)?.version ?? 0}`; });
      if (key !== measured) {
        measured = key;
        turn.updateWorldMatrix(true, true);
        inv.copy(turn.matrixWorld).invert();
        box.makeEmpty();
        obj.traverse((o) => {
          const d = o as Drawn;
          if (!d.isMesh || !d.visible) return;
          // (an instanced mesh keeps a box of all its copies; a plain one, its geometry's)
          let b = d.computeBoundingBox ? (d.boundingBox ?? (d.computeBoundingBox(), d.boundingBox)) : null;
          if (!b) { if (!d.geometry.boundingBox) d.geometry.computeBoundingBox(); b = d.geometry.boundingBox; }
          if (b && !b.isEmpty()) box.union(part.copy(b).applyMatrix4(m4.multiplyMatrices(inv, d.matrixWorld)));
        });
        if (box.isEmpty()) { svg.style.display = 'none'; measured = ''; return; }
        heightM = (box.max.y - box.min.y) / k; y0 = box.min.y;
        reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) * 1.16;
        // (the side with more room: the one the turning axis is further from)
        side = p.setFromMatrixPosition(turn.matrixWorld).project(camera).x > 0 ? -1 : 1;
      }
      // (a spot on the floor beside the plant: out from the turning axis along the camera's right, so it keeps its
      // place on the screen whichever way the plant faces)
      // (the camera's matrices brought up to date here: the stage moves it before it draws, and a frame-old one lags)
      camera.updateMatrixWorld();
      const e = camera.matrixWorld.elements, t = turn.matrixWorld.elements;
      const rl2 = Math.hypot(e[0], e[2]) || 1, rx = e[0] / rl2 * side * reach, rz = e[2] / rl2 * side * reach;
      const at = (m: number): [number, number] => {
        p.set(t[12] + rx, t[13] + y0 + m * k, t[14] + rz).project(camera);
        return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h];
      };
      const [fx, fy] = at(0);
      const tall = heightM > 3;
      const rl = RULES.find(([r]) => r <= 0.35 * heightM) ?? RULES[RULES.length - 1];
      const m = tall ? 1.8 : rl[0];
      const [, ty] = at(m);
      // (the floor disc: 0.3 of the cue's length in radius, measured across the view and toward the camera)
      const gr = 0.3 * m * k, bl = Math.hypot(e[8], e[10]) || 1;
      p.set(t[12] + rx + e[0] / rl2 * gr, t[13] + y0, t[14] + rz + e[2] / rl2 * gr).project(camera);
      const gx = Math.abs((p.x + 1) / 2 * w - fx);
      p.set(t[12] + rx + e[8] / bl * gr, t[13] + y0, t[14] + rz + e[10] / bl * gr).project(camera);
      const gy = Math.abs((1 - p.y) / 2 * h - fy);
      // (kept inside the picture: pushed in from the sides, and high enough that its label is not cut off)
      const px = Math.min(w * 0.95, Math.max(w * 0.05, fx)), dy = Math.min(0, h - 22 - fy);
      const len = fy - ty, base = fy + dy;
      // (a cue under 14 px long, as beside a whole scene of trees, would be a speck: left out)
      const sig = [px.toFixed(1), base.toFixed(1), len.toFixed(1), gy.toFixed(1), tall].join();
      svg.style.display = len < 14 ? 'none' : '';
      if (sig === last) return;
      last = sig;
      person.setAttribute('display', tall ? '' : 'none');
      rule.setAttribute('display', tall ? 'none' : '');
      label.setAttribute('x', String(px)); label.setAttribute('y', String(base + gy + 16));
      for (const [a, v] of [['cx', px], ['cy', base], ['rx', gx], ['ry', gy]] as [string, number][]) ground.setAttribute(a, String(v));
      if (tall) {
        person.setAttribute('transform', `translate(${px - 0.14 * len} ${base - len}) scale(${len})`);
        label.textContent = '1.8 m';
      } else {
        const top = base - len;
        line(bar, [px, base, px, top]); line(tickA, [px, base, px, base]); line(tickB, [px - 4, top, px + 4, top]);
        label.textContent = rl[1];
      }
    },
  };
}
