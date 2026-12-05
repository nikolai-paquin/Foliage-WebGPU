// Bamboo: a clump of tall jointed canes (culms), arching at their tops, with sprays of narrow leaves on thin side
// branches from the upper nodes.
//
// Method: each culm is a tube through its nodes, the internodes lengthening up the cane from short ones at its foot
// (as measured along culms of Phyllostachys and Bambusa: Liese and Köhl, "Bamboo: The Plant and its Uses", 2015,
// ch. 2), a slight swelling and a darker sheath scar at every node, tapering, its top bowed over under the weight of
// its leaves. Culms stand in a sunflower spiral (Vogel 1979) across the clump, the outer ones shorter and leaning
// out. From each node in the upper share a pair of branches turns out alternately to either side, each bearing a
// fan of lanceolate leaves on the leaf atlas, hanging from the branch. New shoots (sheathed cones) may stand at the
// clump's foot.
// `grove` makes a dense clump of mixed ages, as a mature stand of Phyllostachys or Fargesia is (Liese and Köhl 2015,
// ch. 2: culms of a clump differ in height and girth by their year): each culm a random age, the younger shorter and
// thinner, and every culm built leaner (five sides, node collars only on the older canes, two-triangle leaves and
// single-segment branches) so three to five times the culms fit the same triangles.
// Wind: x is height over the plant (the whole clump bends); y rises up each culm (squared) so the tops sway most,
// z is the culm's phase, w the leaves' flutter.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { BambooStructure, Foliage } from './recipe';
import { march } from './succulent';
import { leafTrianglesAt } from './tree';
import { add, atlasCell, atlasLeaf, cardHalfWidth, clamp, cross, GOLDEN, lerp, norm, perpendicular, RAD, rotate, scale, smooth, sub, tube, UP, type V, type Wind } from './kit';

/** Grows a bamboo clump (see the method at the top of this file). */
export function growBamboo(st: BambooStructure, fo: Foliage, detail: number, rng: Random): PlantGeometry {
  const d = clamp(detail, 0, 1), H = st.height, C = st.culms, top = H * 1.05;
  const bark = new MeshBuilder(8192, 8192), leaves = new MeshBuilder(8192, 8192, { tint: true });
  const G = st.grove, half = cardHalfWidth(fo.leafShape, fo.leafAspect), sides = d >= 0.75 ? (G ? 5 : 6) : d >= 0.15 ? 4 : 3, rows = d >= 0.75 && !G ? 3 : 2;
  // (lower detail: every second or third node, and fewer, larger leaves, the clump's leaf area kept)
  const step = d >= 0.15 ? 1 : 2;
  // (fewer, larger leaves at lower detail, the spray's area kept)
  const nLeaf = Math.max(1, Math.round(fo.leavesPerBranch * leafTrianglesAt(d) * step)), size = fo.leafSize * Math.min(1.6, Math.sqrt(fo.leavesPerBranch * step / nLeaf));
  const clump = 0.1 + st.spread * (0.15 + 0.06 * Math.sqrt(C)) * Math.sqrt(H / 6);
  const X = (p: V) => clamp(p[1] / top, 0, 1);
  for (let k = 0; k < C; k++) {
    const cr = rng.fork(`c${k}`), r = clump * Math.sqrt((k + 0.5) / C), a = k * GOLDEN + cr.range(-0.3, 0.3);
    const h: V = [Math.cos(a), 0, Math.sin(a)], base: V = [r * h[0], -0.03, r * h[2]], phase = cr.float();
    const age = G ? lerp(1, cr.fork('g').range(0.35, 1), G) : 1;
    // (below full detail a grove loses its youngest, smallest culms first, hidden inside the clump)
    if (G && age < Math.min(0.72, 0.35 + 0.75 * (1 - d) ** 2)) continue;
    const Hk = H * lerp(1, 0.6, (k / C) ** 1.5) * cr.range(0.85, 1.05) * age, Rk = st.radius * Math.sqrt(Hk / H);
    const lean = (2 + 16 * st.spread * (r / clump) + cr.range(-2, 2)) * RAD, bow = st.arch * cr.range(25, 50) * RAD;
    // ---- the nodes: internodes lengthening up the cane, a little shorter again near the top ----
    const N = Math.max(4, Math.round(st.nodes * (0.6 + 0.4 * Hk / H))), w = Array.from({ length: N }, (_, i) => lerp(0.3, 1, smooth(0, 0.5, i / N)) * (1 - 0.35 * smooth(0.75, 1, i / N)));
    const sum = w.reduce((x, y) => x + y, 0), node = [0];
    for (const x of w) node.push(node[node.length - 1] + (x / sum) * Hk);
    const e = Rk * 0.6, s: number[] = [], swell: number[] = [], collar = d >= (G ? 1 : 0.45) && age > 0.75;
    for (let i = 0; i <= N; i += step) {
      if (collar && i) { s.push(node[i] - e); swell.push(0); }
      s.push(node[i]); swell.push(i ? 1 : 0);
      if (collar && i && i < N) { s.push(node[i] + e); swell.push(0); }
    }
    if (s[s.length - 1] < Hk) { s.push(Hk); swell.push(0); }
    const alpha = (x: number) => lean + bow * smooth(0.45, 1, x / Hk) ** 1.6;
    const pts = march(base, h, alpha, s), taper = (x: number) => Rk * (1 - 0.7 * (x / Hk) ** 1.3) + 0.0015;
    const cw = (x: number, p: V): Wind => [X(p), 0.7 * (x / Hk) ** 2, phase, 0];
    tube(bark, pts, s.map((x, i) => taper(x) * (1 + 0.07 * swell[i])), age < 0.75 ? Math.min(sides, 4) : sides, (i) => cw(s[i], pts[i]), (i) => (0.5 + 0.5 * smooth(0, 1, s[i])) * (1 - (d >= 0.45 ? 0.35 : 0.15) * swell[i]));
    // ---- branches from the upper nodes, a pair at each, alternately to either side ----
    const lp = (x: number) => { const t = x / Hk, j = Math.min(s.length - 1, s.findIndex((y) => y >= x)), j0 = Math.max(0, j - 1), f = (x - s[j0]) / Math.max(1e-6, s[j] - s[j0]); return { p: add(scale(pts[j0], 1 - f), pts[j], f), t, tan: norm(sub(pts[j], pts[j0]), UP) }; };
    // (a grove's culms branch at every other node, their leaves the clump's shared canopy)
    for (let i = 1; i < N; i += G ? 2 * step : step) {
      const at = lp(node[i]);
      if (at.t < 1 - st.branches) continue;
      for (const sg of [0, 1]) {
        const br = cr.fork(`b${i}.${sg}`), radial = rotate(perpendicular(at.tan), at.tan, i * 2.4 + sg * Math.PI + br.range(-0.4, 0.4));
        const Lb = H * st.branchLength * br.range(0.7, 1.1) * lerp(1, 0.45, smooth(0.8, 1, at.t));
        const bd = norm(add(scale(at.tan, Math.cos(55 * RAD)), radial, Math.sin(55 * RAD)));
        const tip = add(add(at.p, bd, Lb), UP, -Lb * 0.15), mid = add(add(at.p, bd, Lb * 0.5), UP, -Lb * 0.03);
        const by = 0.7 * at.t ** 2, bw = (p: V, f: number): Wind => [X(p), Math.min(1, by + 0.3 * f), phase, 0];
        if (d >= 0.3) tube(bark, G ? [at.p, tip] : [at.p, mid, tip], [Rk * 0.12 + 0.002, Rk * 0.08 + 0.0015, 0.0012], 3, (j) => G ? bw(tip, j) : bw([at.p, mid, tip][j], j / 2), () => 0.7);
        // (the leaves: a spray along the branch's outer half, fanned either side and hanging)
        const ld = norm(sub(tip, at.p)), face = norm(cross(cross(ld, UP), ld), UP);
        for (let q = 0; q < nLeaf; q++) {
          const f = nLeaf > 1 ? lerp(0.35, 1, q / (nLeaf - 1)) : 0.9, S = add(at.p, sub(tip, at.p), f), L = size * br.range(0.8, 1.15);
          const dir = norm(add(rotate(ld, face, (q % 2 ? 1 : -1) * br.range(25, 70) * RAD), UP, -0.6 * fo.leafDroop - 0.1));
          const lf = norm(cross(cross(dir, UP), dir), UP), side = norm(cross(dir, lf));
          atlasLeaf(leaves, rows, L, half, fo.fold * 0.3, (v) => add(add(S, dir, L * v), UP, -L * 0.25 * fo.leafDroop * v * v), () => lf, () => side, {
            ...atlasCell(br.float(), br.float()), tint: br.float(), occ: (v) => lerp(0.45, 1, at.t) * (0.85 + 0.15 * v),
            wind: (v) => [X(S), Math.min(1, by + 0.3 * f + 0.1 * v), phase, v],
          });
        }
      }
    }
  }
  // ---- new shoots at the foot: pointed sheathed cones ----
  const sr = rng.fork('shoots');
  for (let k = 0; k < st.shoots; k++) {
    const a = sr.range(0, 2 * Math.PI), r = clump * sr.range(0.6, 1.3), ht = sr.range(0.1, 0.4) * Math.sqrt(H / 6), b: V = [r * Math.cos(a), -0.02, r * Math.sin(a)];
    tube(bark, [b, add(b, UP, ht * 0.5), add(b, UP, ht)], [st.radius * 1.4, st.radius * 0.9, st.radius * 0.15], Math.max(4, sides), () => [0, 0, 0, 0], () => 0.6);
  }
  const parts = { bark: bark.build(), leaves: leaves.build() };
  return assemble(parts.leaves.indices.length ? parts : { bark: parts.bark });
}
