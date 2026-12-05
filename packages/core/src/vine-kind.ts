// The vine kind: climbers that stand on their own, on a support that is a simple invisible shape made here in code
// rather than a grown host plant, so a game can hang a curtain in a cave mouth, cover a wall it already has, sling a
// liana between two of its own trees, or lay a pumpkin patch. The climber is named by the recipe's `epiphytes`
// entries (type, amount, leaf, colour, mass, seed), exactly as on a host plant, and is drawn with vine.ts's own parts:
// its stems (tubes in the bark part), its leaf and blossom cards and hanging-moss strands on the atlas's right-hand
// column (so the atlas painter and the exporter need nothing new), its surface walk and its catenaries.
//
// Forms (structure.form):
//   curtain  strands hanging from a level ledge `height` m up and `width` m wide, of varied length (a log-normal
//            spread round `length` × height; those longer than the drop trail on along the ground), forking now and
//            then, leaves along them turned to the light. Hanging moss hangs strand cards from each strand instead.
//   patch    a climber walked over an invisible wall (a vertical plane `width` × `height` m at z = 0, facing +z) by
//            vine.ts's climb: shoots from the ground line, each to its own length, so the top is ragged; optional
//            bare woody main stems at the foot (`woody`); nothing behind z = 0, so it sits flat on any wall.
//   drape    one to five lianas slung between two anchors (`width` m apart at heights `height` and `heightB`) as
//            catenaries of slack `sag`, with a lower loop and a few dangling ends.
//   runner   stems running over the ground from a root point (`strands` runners, `spread` m long), branching and
//            rooting at nodes, leaves standing on stalks (`stalk` leaf lengths), big solid fruit lying beside them.
//   trellis  a row of posts and wires (`posts`, `wires`; 0 posts: an invisible support) with a gnarled woody trunk
//            and cordon per plant and canes trained up through the wires, fruit bunches hanging under the cordon;
//            with wires 0 the posts are poles and the climber twines up each (runner beans), pods hanging.
//            With `strings` (a hop garden) strings hang from a top wire, two bines twine up each (`twine` sets the
//            hand), hop cones hang in the upper half; `tendrils` adds coiled tendrils to canes and bines.
//
// Methods: the climbing walk is vine.ts's (after Luft, "An Ivy Generator", 2007, and Hädrich, Benes, Deussen and
// Pirk, "Interactive Modeling and Authoring of Climbing Plants", 2017); hanging and slung stems are catenaries and
// gravity-led random walks (a plumb line with seeded wander, as a hanging stem's own weight pulls it); the fruit
// are star-section surfaces of revolution (a pumpkin's ribs as a periodic radius, after the lofted solids of
// Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants", 1990, ch. 4); a grape bunch's berries are set
// on a tapering cone by Vogel's golden angle ("A better way to construct the sunflower head", 1979); a twining
// stem is a helix round its pole (twiners climb by circumnutation, Darwin, "The Movements and Habits of Climbing
// Plants", 1875). Every random choice comes from the recipe's seed through its own forks.
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import { createRandom, type Random } from './random';
import type { Epiphyte, Recipe, VineStructure } from './recipe';
import { add, clamp, cross, dot, lerp, norm, perpendicular, rotate, scale, smooth, sub, tube, UP, LEAF_ATLAS_GRID, type V, type Wind } from './kit';
import { card, catenary, climb, clothe, hostSurface, leafMaker, stem, type Hit, type Shoot } from './vine';
import { EPI_CELL, VINE } from './epicells';
import { leafSeason } from './tree';

const DOWN: V = [0, -1, 0], O3: V = [0, 0, 0];
/** The triangles a vine stops adding at (the gate's hard limit for the kind is 20,000). */
const CAP = 18000;
/** A vine without an `epiphytes` entry: bare woody stems along its form. */
const BARE: Epiphyte = { type: 'liana', amount: 0.5, height: 4, seed: 1 };

/** Grows a vine (see the top of the file). `young` (0.25..1) scales its size with the recipe's age. */
export function growVine(s: VineStructure, r: Recipe, detail: number, rng: Random, season: number, young: number): PlantGeometry {
  const st = new MeshBuilder(2048, 4096, { tint: true }), lb = new MeshBuilder(2048, 2048, { tint: true }), pb = new MeshBuilder(512, 1024, { tint: true });
  const keep = detail >= 1 ? 1 : clamp(detail, 0.16, 1), sides = detail >= 0.45 ? 4 : 3, lean = detail < 0.5, skip = Math.max(1, Math.round(0.75 / Math.max(0.05, detail)));
  const used = () => st.triangleCount + lb.triangleCount + pb.triangleCount;
  const H = s.height * young, W = s.width * lerp(0.6, 1, young), bare = !r.epiphytes?.length, list = bare ? [BARE] : r.epiphytes!;
  const flowering = list.some((e) => e.type === 'flowering');
  const sr = rng.fork('support'), tq = rng.fork('tendrils');
  /** A tendril (structure.tendrils a metre of stem, so one in `step` m by chance): a thin stem reaching 5 to 12 cm from
   * `p` toward `aim`, its outer part coiled in a helix of three to five turns narrowing to the tip, as a tendril coils
   * once it has touched a support (Darwin, "The Movements and Habits of Climbing Plants", 1875, ch. 4). */
  const tendril = (p: V, aim: V, w: Wind, step: number) => {
    // (none at all when tendrils is 0: chance(0) is false and the stream is the tendrils' own)
    if (!tq.chance(s.tendrils * step * keep)) return;
    const L = tq.range(0.05, 0.12), d = norm(sub(aim, p), UP), u = perpendicular(d), v = cross(d, u), k = tq.range(3, 5), pts: Hit[] = [{ p, n: O3, w, o: 0.85 }];
    for (let t = 0; t <= 1; t += 0.2 / k) pts.push({ p: add(add(add(p, d, L * (0.4 + 0.6 * t)), u, 0.007 * (1 - 0.6 * t) * Math.cos(6.2832 * k * t)), v, 0.007 * (1 - 0.6 * t) * Math.sin(6.2832 * k * t)), n: O3, w, o: 0.85 });
    stem(st, pts, 0.0013, 0.0008, 3, 0.5);
  };

  // The support's training lines (trellis): wire heights, and posts drawn when asked for.
  const nPost = s.posts, wires = s.wires, postX = (j: number) => (nPost > 1 ? (-0.5 + j / (nPost - 1)) * W : 0);
  // (with hop `strings`, one wire along the poles' tops, the strings tied to it)
  const wireY = (k: number) => (wires > 1 ? H * (0.42 + 0.58 * k / (wires - 1)) : s.strings ? H : H * 0.55);
  if (s.form === 'trellis' && nPost > 0) {
    const pole = wires === 0, pr = pole ? 0.016 : 0.035;
    for (let j = 0; j < nPost; j++) {
      const top: V = [postX(j) + (pole ? sr.range(-0.06, 0.06) : 0), H * (pole ? 1.04 : 1) + 0.06, pole ? sr.range(-0.05, 0.05) : 0];
      tube(st, [[postX(j), -0.05, 0], top], [pr, pr * 0.92], pole ? 5 : 4, () => [0, 0, 0, 0], () => 0.85);
    }
    if (!pole && nPost > 1) for (let k = 0; k < wires; k++) for (let j = 0; j + 1 < nPost; j++) {
      const pts = catenary([postX(j), wireY(k), 0], [postX(j + 1), wireY(k), 0], 1.0008, detail >= 0.5 ? 8 : 3);
      tube(st, pts, pts.map(() => 0.0025), 3, () => [0, 0, 0, 0], () => 0.9);
    }
  }

  list.forEach((e, k) => {
    if (e.type === 'moss') return;
    const er = createRandom((Math.imul(r.seed, 2654435761) + Math.imul(e.seed, 40503) + k) >>> 0, 'vine').fork(e.type), a = e.amount;
    const liana = e.type === 'liana', moss = e.type === 'hanging-moss', mass = e.mass ?? 0, wide = 1 + mass, look = VINE[e.type] ?? VINE.ivy;
    const Lb = s.leafSize || (liana ? 0.15 : e.type === 'creeper' ? 0.1 : 0.09) * (e.leaf === 'round' ? 0.75 : 1);
    const lr = er.fork('leaves'), placeLeaf = leafMaker(lb, e, lr, keep, season, lean);
    const leafAt: typeof placeLeaf = (...args) => { if (!bare && !moss) placeLeaf(...args); };
    // (stem radii at the foot and the tip: a liana's woody rope, wisteria's twining wood, ivy's thin shoots)
    const r0 = (liana ? 0.022 : moss ? 0.0016 : e.type === 'flowering' ? 0.007 : 0.0042) * (1 + 1.5 * s.woody), r1 = liana ? 0.008 : moss ? 0.001 : 0.002;

    /** A stem hanging from `top`, `L` m long, led down by its weight with a seeded wander; past the ground it
     * trails along it. Its leaves turn to the light; hanging moss hangs strands from it; wisteria hangs racemes. */
    const hang = (hr: Random, top: V, L: number, depth: number, ph: number, rad0: number, w0 = 0.05) => {
      const step = 0.08, nodes: Hit[] = [], yaw = hr.range(-0.7, 0.7) + (hr.chance(0.5) ? 0 : Math.PI), face: V = [Math.sin(yaw), 0, Math.cos(yaw)];
      let p = top, d = DOWN, arc = 0, ground = false;
      const kids: [V, number][] = [];
      while (arc <= L) {
        const t = arc / Math.max(L, 0.01);
        nodes.push({ p, n: face, w: [0, ground ? 0.02 : lerp(w0, 1, smooth(0, 1, t)), ph, 0], o: 0.9 });
        if (depth < 1 && nodes.length % 7 === 0 && hr.chance(0.35)) kids.push([p, (L - arc) * hr.range(0.3, 0.7)]);
        d = ground ? norm(add(d, [hr.gaussian(), 0, hr.gaussian()], 0.15)) : norm(lerp3(norm(add(d, [hr.gaussian(), 0, hr.gaussian()], 0.1)), DOWN, 0.25));
        p = add(p, d, step); arc += step;
        if (!ground && p[1] < rad0 + 0.01) { ground = true; p = [p[0], rad0 + 0.004, p[2]]; d = norm([d[0] + hr.range(-0.5, 0.5), 0, d[2] + hr.range(-0.5, 0.5)], [1, 0, 0]); }
      }
      if (nodes.length < 2) return;
      const thin = nodes.filter((_, i) => i % (moss ? 2 * skip : skip) === 0 || i === nodes.length - 1);
      if (detail >= 0.3 || depth === 0) stem(st, thin.map((h) => ({ ...h, n: [0, 0, 0] as V })), rad0, Math.min(rad0, r1), liana ? sides + 1 : 3, 0.5);
      for (let i = 1; i < nodes.length; i++) {
        if (used() > CAP) break;
        const h = nodes[i], t = norm(sub(nodes[Math.min(nodes.length - 1, i + 1)].p, nodes[i - 1].p), DOWN);
        if (moss) {
          // (Spanish moss's festoons: strands hanging from every other node, longer toward the strand's end)
          // (tresses: thickest near the support, a few long ones from the strand's top, shorter and sparser below)
          const top = i <= 2, Lt = Math.min(h.p[1] - 0.02, hr.range(0.08, 0.35) * (top ? 2.2 : 1) * (0.6 + 0.6 * a));
          if ((top || i % 3 === 1) && h.p[1] > 0.12 && (top || hr.chance(keep * 0.6))) tress(lb, h.p, Lt, Lt * hr.range(0.12, 0.45) * (top ? 1.3 : 1 / Math.sqrt(keep)), hr.float() * 3.1416, hr.float(), hr.range(-0.2, 0.2), h, lean && !top);
          continue;
        }
        if (hr.float() > (liana ? 0.3 : e.type === 'flowering' ? 0.45 : 0.55 + 0.4 * a)) continue;
        leafAt(h, t, i % 2 ? 1 : -1, Lb * lerp(1, 0.7, smooth(0.85, 1, i / nodes.length)), i === nodes.length - 1, h.p[1] < 0.05 ? UP : DOWN);
        if (e.type === 'flowering' && h.p[1] > 0.4 && hr.chance((0.2 + 0.35 * a) * keep)) raceme(hr, h);
      }
      if (detail >= 0.2) kids.forEach(([q, l], c) => hang(hr.fork(`k${c}`), q, l, depth + 1, (ph + 0.37 * (c + 1)) % 1, rad0 * 0.75));
    };

    /** Wisteria's raceme: a hanging spike of small pea flowers on the blossom cell, largest at its top. */
    const raceme = (hr: Random, h: Hit) => {
      const Lr = hr.range(0.18, 0.38) * clamp(Lb / 0.09, 0.7, 1.5), m = Math.max(3, Math.round(11 * Math.sqrt(keep))), p0 = add(h.p, h.n, 0.02);
      for (let f = 0; f < m; f++) {
        const t = f / (m - 1), an = f * 2.39996 + hr.float(), out: V = [Math.cos(an), 0, Math.sin(an)];
        const c = add(add(p0, DOWN, Lr * t), out, 0.012 * (1 - t)), dir = norm(add(out, DOWN, 0.5)), f0 = norm(add(out, UP, 0.8));
        const face = norm(sub(f0, scale(dir, dot(f0, dir)))), L = lerp(0.05, 0.022, t) * 11 / m;
        if (c[1] > 0.05) card(lb, c, dir, face, L, L, EPI_CELL.flower, [0, Math.min(1, h.w[1] + 0.3 * t), h.w[2], 0], h.o, hr.float(), 0.1, true);
      }
    };

    // (hanging moss's support line: three sagging spans along the ledge)
    const lineY = (x: number) => H - 0.06 * Math.sin(Math.PI * ((3 * (x / W + 0.5)) % 1)) - 0.03;
    if (s.form === 'curtain') {
      const n = Math.max(1, Math.round(s.strands * (bare ? 1 : lerp(0.5, 1, a)))), cr = er.fork('curtain');
      for (let i = 0; i < n && used() < CAP; i++) {
        const hr = cr.fork(`s${i}`);
        if (moss) {
          // (hanging moss: in clumps with gaps between, from a thin drooping support line, see below)
          const c = hr.fork('clump'), nc = Math.max(2, Math.round(n / 4)), k0 = c.int(0, nc - 1), x = clamp((-0.5 + (k0 + 0.5 + 0.18 * c.gaussian()) / nc) * W, -W / 2, W / 2);
          hang(hr, [x, lineY(x) - 0.004, c.range(-0.03, 0.03)], H * clamp(s.length * Math.exp(s.vary * 0.55 * c.gaussian()), 0.04, 1), 0, c.float(), r0);
          continue;
        }
        const x0 = (-0.5 + (i + hr.range(0.1, 0.9)) / n) * W;
        const frac = clamp(s.length * Math.exp(s.vary * 0.55 * hr.gaussian()), 0.04, 1.25);
        hang(hr, [x0, H, hr.range(-0.04, 0.04)], H * frac, 0, hr.float(), r0 * hr.range(0.8, 1.2));
      }
      if (moss) {
        // (the support: a thin bare twig drooping in three spans along the ledge)
        const pts: V[] = Array.from({ length: 19 }, (_, j) => { const x = (-0.5 + j / 18) * W; return [x, lineY(x), 0]; });
        tube(st, pts, pts.map(() => 0.006), 4, () => [0, 0, 0, 0], () => 0.85);
      }
    } else if (s.form === 'patch') {
      // An invisible wall: a plane of 25 cm cells at z = 0 facing +z, still at the foot and barely moving above.
      const g = new MeshBuilder(256, 512), nx = Math.max(1, Math.ceil(W / 0.25)), ny = Math.max(1, Math.ceil(H / 0.25));
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
        const x = (-0.5 + i / nx) * W, y = (j / ny) * H, v = g.vertex(x, y, 0, 0, 0, 1, 0, 0, 0, 0.04 * y / H, (i * 0.137) % 1, 0);
        g.setOcclusion(v, lerp(0.7, 1, smooth(0, 0.8, y)));
      }
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = j * (nx + 1) + i; g.triangle(q, q + 1, q + nx + 2); g.triangle(q, q + nx + 2, q + nx + 1); }
      const S = hostSurface(g.build(), 0, 0.09 * wide), pr = er.fork('patch');
      const starts = Math.max(2, Math.round((2 + 9 * a) * (1 + 2 * mass) * Math.max(1, W / 1.5) * (1 - 0.5 * s.woody)));
      const per = mass ? 1 + Math.round(2 * mass) : 0, step = (e.leaf === 'split' ? 0.025 : 0.05) * wide;
      let budget = Math.floor(CAP * 0.5 / (mass ? 2 + 2 * per : 11));
      const opts = (len: number, nodes: number, top = H * 0.98) => ({ step, len, top, up: 0.9 * (1 - 0.45 * mass), wander: 0.35, every: 5, branch: 0.2 + 0.4 * a, nodes, crowd: mass ? 3 : 0 });
      const roots: Hit[] = [];
      for (let i = 0; i < starts; i++) { const h = S.nearest([(-0.5 + (i + pr.range(0.15, 0.85)) / starts) * W * 0.96, 0.03, 0.02], 0.2); if (h) roots.push(h); }
      // (old ivy's bare woody main stems: a few thick stems up the foot of the wall, the leafy shoots from their tops)
      if (s.woody > 0) {
        const hw = Math.min(H * 0.6, 0.4 + 1.6 * s.woody);
        for (let i = 0; i < Math.max(1, Math.round(starts * 0.3)); i++) {
          const h = S.nearest([pr.range(-0.4, 0.4) * W, 0.03, 0.02], 0.2);
          if (!h) continue;
          const [wood] = climb(S, [h], { ...opts(hw * 1.3, 400, hw * pr.range(0.7, 1)), branch: 0, up: 1.6, wander: 0.25 }, pr.fork(`w${i}`));
          if (!wood) continue;
          // (at a low detail the thinned stem can come down to one node, which has no direction and gave NaN
          // vertices: then it is drawn from its first node to its last)
          const wn = wood.nodes.filter((_, j) => j % (2 * skip) === 0);
          stem(st, wn.length > 1 ? wn : [wood.nodes[0], wood.nodes[wood.nodes.length - 1]], 0.008 + 0.02 * s.woody, 0.006 + 0.006 * s.woody, sides + 1, 0.5);
          for (let c = 0; c < 3; c++) roots.push(wood.nodes[Math.max(1, wood.nodes.length - 1 - c * 3)]);
        }
      }
      const walked: Shoot[] = [], each = Math.ceil(budget / Math.max(1, roots.length));
      roots.forEach((h, i) => {
        if (budget <= 0) return;
        const got = climb(S, [h], opts(H * pr.range(0.45, 1.6) * lerp(0.5, 1, a), Math.min(budget, each)), pr.fork(`s${i}`));
        for (const sh of got) budget -= sh.nodes.length;
        walked.push(...got);
      });
      // (an aroid's split leaf (a monstera's) held out from the wall on a long stalk, half its length out and a third up,
      // ending where leafMaker sets the blade's foot, a quarter of its length to the side)
      const stalked: typeof leafAt = (h, t, ...more) => { const q = add(add(h.p, h.n, more[1] * 0.5), UP, more[1] * 0.3); if (detail > 0.3) stem(st, [h, { ...h, p: add(q, cross(h.n, t), more[0] * more[1] * 0.25) }], 0.007, 0.005, 3, 0.5); leafAt({ ...h, p: q }, t, ...more); };
      clothe(walked, st, bare ? new MeshBuilder(4, 4, { tint: true }) : lb, e, lr, e.leaf === 'split' ? stalked : leafAt, { mass, skip, keep: Math.min(1, keep * 1.1), sides, detail, Lb, wide, season });
    } else if (s.form === 'drape') {
      const A: V = [-W / 2, H, 0], B: V = [W / 2, s.heightB * young, 0], n = clamp(s.strands, 1, 5), dr = er.fork('drape');
      for (let i = 0; i < n; i++) {
        const d = dr.fork(`d${i}`), a1 = add(A, [d.range(-0.1, 0.1), d.range(-0.3, 0.05), d.range(-0.2, 0.2)]), b1 = add(B, [d.range(-0.1, 0.1), d.range(-0.3, 0.05), d.range(-0.2, 0.2)]);
        const segs = Math.max(11, Math.round(26 * detail * clamp(W / 4, 0.6, 2))) | 1, ph = d.float();
        let ropes = 0;
        const rope = (pts: V[], rad: number, lift = 0) => {
          const q = d.fork(`rope${ropes++}`);
          const nodes: Hit[] = pts.map((p, j) => ({ p, n: [0, 0, 0], w: [0, lift + 0.6 * Math.sin(Math.PI * j / (pts.length - 1)), ph, 0], o: 0.9 }));
          stem(st, nodes, rad, Math.max(0.006, rad * 0.55), liana ? sides + 1 : 3, 0.5);
          for (let j = 1; j < nodes.length - 1; j++) {
            if (q.float() > (liana ? 0.35 : 0.8)) continue;
            const h = nodes[j], t = norm(sub(nodes[j + 1].p, nodes[j - 1].p), [1, 0, 0]);
            h.n = norm(cross(t, [q.gaussian(), q.gaussian(), q.gaussian()]), [0, 0, 1]);
            leafAt(h, t, j % 2 ? 1 : -1, Lb * 1.1, true);
          }
          return nodes;
        };
        const pts = catenary(a1, b1, s.sag * d.range(0.93, 1.1) + 0.04 * i, segs), main = rope(pts, (liana ? d.range(0.02, 0.034) : 0.007) * (1 + s.woody));
        // (a lower loop: a looser rope hung between two points of the first, as lianas tangle)
        if (d.chance(0.5 + 0.4 * e.amount)) {
          const j1 = Math.max(1, Math.round(segs * d.range(0.05, 0.5))), j2 = Math.min(segs - 2, j1 + Math.max(3, Math.round(segs * d.range(0.2, 0.4))));
          rope(catenary(pts[j1], pts[j2], d.range(1.3, 1.9), Math.max(6, Math.round(segs * 0.5))), (liana ? 0.012 : 0.005) * (1 + s.woody), main[j1].w[1]);
        }
        // (a few dangling ends: stems hanging free from the rope)
        for (let c = 0, m = Math.round(d.range(0.3, 1.3 + a)); c < m; c++) {
          const j = clamp(Math.round(segs * d.range(0.15, 0.85)), 2, segs - 3), q = pts[j];
          if (q[1] > 0.5) hang(d.fork(`e${c}`), q, d.range(0.4, Math.min(2.2, q[1] - 0.2)), 1, ph, liana ? 0.008 : 0.003, main[j].w[1]);
        }
      }
    } else if (s.form === 'runner') {
      growRunner(er, s, Lb, k === 0 && !bare ? s.fruit : 0);
    } else {
      growTrellis(er, Lb, a, k === 0);
    }

    /** Ground runners from the root point (see the top of the file); `fruitN` fruit lie beside the main runners. */
    function growRunner(er: Random, s: VineStructure, Lb: number, fruitN: number) {
      const rr = clamp(0.003 + 0.03 * Lb, 0.003, 0.014), step = clamp(Lb * 0.45, 0.05, 0.16), mains = clamp(s.strands, 1, 12), fruitAt: Hit[] = [];
      const run = (hr: Random, p0: V, heading: number, L: number, depth: number) => {
        const nodes: Hit[] = [], ph = hr.float();
        let p = p0, hd = heading;
        for (let arc = 0; arc <= L; arc += step) {
          nodes.push({ p, n: UP, w: [0, 0.04 * arc / L, ph, 0], o: 0.85 });
          hd += hr.gaussian() * 0.2;
          p = [p[0] + Math.cos(hd) * step, rr + 0.003, p[2] + Math.sin(hd) * step];
        }
        if (nodes.length < 2) return;
        stem(st, nodes.filter((_, i) => i % skip === 0 || i === nodes.length - 1).map((h) => ({ ...h, n: [0, 0, 0] as V })), rr * Math.pow(0.8, depth), rr * 0.6, 3, 0.5);
        nodes.forEach((h, i) => {
          if (i === 0 || used() > CAP) return;
          const t = norm(sub(nodes[Math.min(nodes.length - 1, i + 1)].p, nodes[i - 1].p), [1, 0, 0]), side = scale(norm(cross(UP, t)), i % 2 ? 1 : -1);
          // (rooting at the nodes: two short roots into the soil)
          if (i % 6 === 3) for (const sgn of [-1, 1]) tube(st, [h.p, add(add(h.p, side, 0.03 * sgn), DOWN, h.p[1] + 0.002)], [rr * 0.4, rr * 0.25], 3, () => [0, 0, 0, 0], () => 0.7);
          if (depth === 0 && i > nodes.length * 0.25) fruitAt.push(h);
          if (depth < 2 && i % 5 === 0 && hr.chance(0.4)) run(hr.fork(`b${i}`), h.p, Math.atan2(t[2], t[0]) + (hr.chance(0.5) ? 1 : -1) * hr.range(0.5, 1.1), (L - i * step) * hr.range(0.35, 0.7), depth + 1);
          if (bare || (i % 2 && step < Lb * 0.3)) return;
          // (a leaf standing on its stalk, the blade held near level and facing the sky; with no stalk, lying on the runner)
          const P = s.stalk * Lb * lr.range(0.8, 1.2), q1 = add(add(h.p, UP, P * 0.65), side, P * 0.2), q2 = P < 0.01 ? add(h.p, UP, 0.004 + Lb * 0.12) : add(add(h.p, UP, P * 0.92), side, P * 0.5), w: Wind = [0, 0.35, ph, 0];
          if (P >= 0.01) tube(st, [h.p, q1, q2], [rr * 0.5, rr * 0.42, rr * 0.35], 3, (j) => [0, 0.35 * j / 2, ph, 0], () => 0.8);
          const [ks, tint] = leafSeason(season, look.mode, lr.float(), 0.85);
          if (!ks || !lr.chance(Math.sqrt(keep))) return;
          const face = norm(add(add(UP, side, P < 0.01 ? lr.range(-0.1, 0.25) : lr.range(0.2, 0.6)), t, lr.range(-0.3, 0.3))), d0 = add(side, DOWN, P < 0.01 ? -0.05 : 0.15), dir = norm(sub(d0, scale(face, dot(d0, face))));
          const Ll = Lb * lr.range(0.8, 1.2) * ks / (P < 0.01 ? 1 : Math.sqrt(Math.sqrt(keep)));
          card(lb, q2, dir, face, Ll, Ll * 0.95, EPI_CELL.leaf, w, 0.95, tint, 0.25, lean);
          if (flowering && lr.chance(0.12)) {
            // (a big trumpet flower on its own stalk: two crossed blossom cards facing up)
            const f0 = add(add(h.p, UP, P * 0.45), t, 0.04), fl = Lb * 0.4;
            for (const c of [0, 1.5708]) { const fd = norm(add(rotate(side, UP, c), UP, 1.2)); card(lb, f0, fd, norm(cross(fd, rotate(side, UP, c + 1.5708))), fl, fl, EPI_CELL.flower, w, 1, lr.float(), 0.2, true); }
          }
        });
      };
      const rn = er.fork('runner');
      for (let i = 0; i < mains; i++) { const hr = rn.fork(`r${i}`); run(hr, [0, rr + 0.003, 0], (i / mains) * 2 * Math.PI + hr.range(-0.4, 0.4), s.spread * young * hr.range(0.7, 1.15), 0); }
      // Fruit: lying on the ground beside the runners, spaced along them, each on a short curved stalk.
      const fr = er.fork('fruit');
      for (let f = 0; f < fruitN && fruitAt.length; f++) {
        const h = fruitAt[Math.floor(((f + fr.range(0.2, 0.8)) / fruitN) * fruitAt.length) % fruitAt.length], R = s.fruitSize * 0.5 * fr.range(0.75, 1.1) * young;
        const side: V = norm([fr.gaussian(), 0, fr.gaussian()], [1, 0, 0]), ry = R * (s.ribs ? 0.78 : 0.88), c = add(add(h.p, side, R + rr * 2), UP, ry * 0.94 - h.p[1]);
        fruit(pb, c, R * s.fruitLength, ry, R, s.ribs, fr.float() * 6.2832, detail);
        const top = add(c, UP, ry * 0.8), sr0 = Math.max(0.006, R * 0.09);
        tube(st, [add(top, DOWN, 0.02), add(top, UP, sr0 * 1.6), add(add(top, UP, sr0 * 2.4), side, -sr0 * 2)], [sr0, sr0 * 0.85, sr0 * 0.75], 5, () => [0, 0, 0, 0], () => 0.85);
      }
    }

    /** The trained climber of a trellis: per plant a gnarled trunk, a cordon along the lowest wire and canes up
     * through the others, bunches under the cordon; on poles (no wires) a twining stem up each pole, pods hanging. */
    function growTrellis(er: Random, Lb: number, a: number, first: boolean) {
      const tr = er.fork('trellis'), plants = clamp(s.strands, 1, 12), bunches: [V, number][] = [];
      const hop = s.strings > 0;
      if (wires === 0 || hop) {
        // (the lines twined up: on poles two stems each; with `strings` (a hop garden) that many strings a span, tied
        // from the top wire down to the ground, two bines each)
        const xs: number[] = [];
        if (hop) for (let j = 0; j + 1 < nPost; j++) for (let q = 0; q < s.strings; q++) {
          const x = lerp(postX(j), postX(j + 1), (q + 0.5) / s.strings);
          tube(st, [[x, 0, 0], [x, H, 0]], [0.003, 0.003], 3, () => [0, 0, 0, 0], () => 0.9);
          xs.push(x, x);
        }
        else for (let j = 0; j < Math.max(1, nPost); j++) xs.push(postX(j), postX(j));
        xs.forEach((x, li) => {
          const c = li & 1, hr = tr.fork(hop ? `s${li}` : `p${li >> 1}.${c}`), R = 0.016 + 0.007, ph = hr.float(), nodes: Hit[] = [];
          // (`twine`: clockwise seen from above (an angle growing from +x toward +z, y up) as hops twine; below 0
          // counter-clockwise, as runner beans do)
          const top = H * hr.range(0.85, 1.02), turn = 2 * Math.PI / hr.range(0.25, 0.35) * (s.twine < 0 ? -1 : 1), a0 = c * Math.PI + hr.float();
          for (let y = 0.02; y < top; y += hop ? 0.1 : 0.06) {
            const an = a0 + turn * y, out: V = [Math.cos(an), 0, Math.sin(an)];
            nodes.push({ p: [x + out[0] * R, y, out[2] * R], n: out, w: [0.3 * y / H, 0.15 + 0.5 * y / H, ph, 0], o: lerp(0.75, 1, y / H) });
          }
          if (nodes.length < 2) return;
          stem(st, nodes.filter((_, i) => i % skip === 0 || i === nodes.length - 1).map((h) => ({ ...h, n: [0, 0, 0] as V })), 0.004 * (1 + s.woody), 0.0025, 3, 0.5);
          nodes.forEach((h, i) => {
            if (used() > CAP) return;
            const t = norm(sub(nodes[Math.min(nodes.length - 1, i + 1)].p, nodes[Math.max(0, i - 1)].p), UP);
            // (leaves on stalks standing out from the pole; a hop's in opposite pairs)
            const hh: Hit = { ...h, p: add(h.p, h.n, Lb * 0.35) };
            if (!hop) leafAt(hh, t, i % 4 ? 1 : -1, Lb, false, UP);
            else for (const sd of [1, -1]) leafAt(hh, t, sd, Lb, false, UP);
            tendril(h.p, add(h.p, UP), h.w, hop ? 0.1 : 0.06);
            if (first && i % 6 === 2 && h.p[1] > (hop ? H * 0.45 : 0.4) && h.p[1] < H * 0.9) bunches.push([add(h.p, h.n, hop ? 0.02 : 0.05), h.w[1]]);
          });
        });
        // (pods: long thin fruit hanging from the stems; on hops, clusters of cones)
        if (!bare) for (let b = 0; b < s.fruit && bunches.length; b++) {
          const [p, sw] = bunches[Math.floor(((b + tr.range(0.2, 0.8)) / s.fruit) * bunches.length) % bunches.length], L = s.fruitSize * tr.range(0.8, 1.1);
          if (!hop) { fruit(pb, add(p, DOWN, L * 0.5 * s.fruitLength), L * 0.06, L * 0.5 * s.fruitLength, L * 0.045, 0, tr.float() * 6.28, detail * 0.5); continue; }
          const w: Wind = [0.1, sw + 0.1, tr.float(), 0];
          for (let k = 0, m = tr.int(1, 5 * detail); k < m; k++) { const an = k * 2.4 + tr.float(); strobile(pb, add(p, [Math.cos(an) * L * 0.3, -L * (0.45 + 0.2 * k), Math.sin(an) * L * 0.3]), L * tr.range(0.8, 1.1), an, detail, w); }
        }
        return;
      }
      const hc = wireY(0), wantB = first && !bare ? s.fruit : 0;
      for (let i = 0; i < plants; i++) {
        const hr = tr.fork(`v${i}`), x0 = (-0.5 + (i + 0.5) / plants) * W, rt = 0.015 + 0.045 * s.woody, ph = hr.float(), g1 = hr.float() * 6.28, g2 = hr.float() * 6.28;
        // (the trunk: a gnarled leaning stem, thick at the foot, bending as old pruned vines do)
        const trunk: V[] = [];
        for (let y = -0.03; y < hc; y += 0.08 * skip) { const k = smooth(0, hc, y); trunk.push([x0 + s.woody * 0.05 * Math.sin(y * 6 + g1) * k, y, s.woody * 0.05 * Math.cos(y * 4.3 + g2) * k]); }
        trunk.push([x0, hc - 0.02, 0]);
        tube(st, trunk, trunk.map((_, j) => rt * lerp(1.15, 0.75, j / (trunk.length - 1))), detail >= 0.75 ? 6 : 4, (j) => [0.05 * j / trunk.length, 0, ph, 0], (j) => lerp(0.7, 0.95, j / trunk.length));
        // (the cordon: two arms along the lowest wire, and canes up through the wires from spurs along them)
        const reach = W / plants * 0.47;
        for (const sgn of [-1, 1]) {
          const arm: V[] = [];
          for (let t = 0; t <= 1.0001; t += 1 / Math.max(2, Math.round(8 * detail))) arm.push([x0 + sgn * reach * t, hc - 0.02 + 0.03 * Math.sin(Math.PI * t) + 0.01 * Math.sin(t * 9 + g1), 0.025 + 0.015 * Math.sin(t * 7 + g2)]);
          tube(st, arm, arm.map((_, j) => rt * lerp(0.7, 0.3, j / (arm.length - 1))), detail >= 0.75 ? 4 : 3, () => [0.05, 0.05, ph, 0], () => 0.85);
          for (let x = Math.min(0.08, reach * 0.5); x < reach; x += hr.range(0.11, 0.17)) {
            if (used() > CAP) break;
            const cr = hr.fork(`c${sgn}${Math.round(x * 100)}`), base: V = [x0 + sgn * x, hc + 0.01, 0.03], zs = cr.chance(0.5) ? 1 : -1, nodes: Hit[] = [];
            const Lc = (H - hc) * cr.range(1.05, 1.5), cph = cr.float();
            let p = base, d: V = norm([cr.range(-0.15, 0.15), 1, zs * cr.range(0.05, 0.3)]);
            for (let arc = 0; arc <= Lc; arc += 0.09) {
              nodes.push({ p, n: norm([d[0], 0.2, zs]), w: [0.25 * p[1] / H, lerp(0.1, 1, arc / Lc), cph, 0], o: lerp(0.7, 1, p[1] / H) });
              // (up through the wires, then arching over under the weight of the leaves)
              d = p[1] > H * 0.92 ? norm(add(add(d, DOWN, 0.3), [0, 0, zs], 0.15)) : norm(add(d, [cr.gaussian(), 0, cr.gaussian()], 0.08));
              p = add(p, d, 0.09);
            }
            if (detail >= 0.2 || (bunches.length & 1)) stem(st, nodes.filter((_, j) => j % skip === 0 || j === nodes.length - 1).map((h) => ({ ...h, n: [0, 0, 0] as V })), 0.007 * (1 + 0.5 * s.woody), 0.003, detail >= 0.75 ? 4 : 3, 0.5);
            nodes.forEach((h, j) => {
              // (a tendril now and then, reaching back to the wires' plane and up)
              if (j) tendril(h.p, [h.p[0], h.p[1] + 0.1, 0], h.w, 0.09);
              if (j < 1 || cr.float() > 0.6 + 0.4 * a) return;
              // (the near side's lowest leaves thinned, so the bunches under them show)
              if (h.p[2] > 0 && h.p[1] < hc + 0.25 && j % 3) return;
              const t = norm(sub(nodes[Math.min(nodes.length - 1, j + 1)].p, nodes[j - 1].p), UP);
              leafAt(h, t, j % 2 ? 1 : -1, Lb * lerp(1.1, 0.7, j / nodes.length), j === nodes.length - 1, UP);
            });
            bunches.push([add(base, [0, -0.02, 0.09], 1), zs]);
          }
        }
      }
      // Bunches: berries on a tapering cone under a short stalk, hung from cane bases along the cordon.
      if (wantB) {
        const br = tr.fork('bunches');
        for (let b = 0; b < wantB && bunches.length && used() < CAP; b++) {
          const [top] = bunches[Math.floor(((b + br.range(0.2, 0.8)) / wantB) * bunches.length) % bunches.length], L = s.fruitSize * br.range(0.8, 1.15) * young;
          const nb = Math.max(6, Math.round(lerp(4, 26, detail * detail) * clamp(L / 0.2, 0.6, 1.6))), berry = clamp(L * 0.085, 0.007, 0.016) * Math.cbrt(26 / lerp(4, 26, detail * detail));
          tube(st, [top, add(top, DOWN, 0.06)], [0.003, 0.0025], 3, () => [0.1, 0.3, 0, 0], () => 0.8);
          // (far off, a bunch is one dark tapering egg)
          if (detail < 0.35) { fruit(pb, add(top, DOWN, 0.06 + L * 0.45), L * 0.24, L * 0.45, L * 0.24, 0, 0, 0.3, 0.8, [0.1, 0.4, br.float(), 0]); continue; }
          for (let q = 0; q < nb; q++) {
            const t = (q + 0.5) / nb, an = q * 2.39996, rc = L * 0.3 * (1 - 0.8 * t) * Math.sqrt(br.range(0.3, 1)), c = add(top, [rc * Math.cos(an), -0.06 - berry - t * (L - berry * 2), rc * Math.sin(an)]);
            if (c[1] > berry) fruit(pb, c, berry, berry * 1.08, berry, 0, an, 0.25, lerp(0.6, 1, rc / (L * 0.3 + 1e-6)), [0.1, 0.3 + 0.4 * t, br.float(), 0]);
          }
        }
      }
    }
  });

  const parts: PlantGeometry['parts'] = {};
  if (st.vertexCount) parts.bark = st.build();
  if (lb.vertexCount) parts.leaves = lb.build();
  if (pb.vertexCount) parts.petals = pb.build();
  // (a wall patch keeps nothing behind its wall: a leaf tipped back past z = 0 is laid onto it)
  if (s.form === 'patch') for (const m of [parts.bark, parts.leaves]) if (m) for (let i = 2; i < m.positions.length; i += 3) m.positions[i] = Math.max(0, m.positions[i]);
  return assemble(parts);
}

/** A hanging-moss tress on the strand cell: crossed cards (one when `lean`) `L` long, narrow where they hang from
 * `top`, widest a sixth of the way down (`Wd` across) and tapering to a point, the picture's fibres narrowed with
 * them, bowed by `bend` and swaying more toward the tip from the wind of `h`. */
function tress(lb: MeshBuilder, top: V, L: number, Wd: number, yaw: number, tint: number, bend: number, h: Hit, lean: boolean) {
  const rows = [0, 0.16, 0.5, 1], half = [0.2, 0.5, 0.3, 0.02], [cx, cy] = EPI_CELL.strand, G = LEAF_ATLAS_GRID;
  for (let c = 0; c < (lean ? 1 : 2); c++) {
    const across: V = [Math.cos(yaw + c * 1.5708), 0, Math.sin(yaw + c * 1.5708)], face = cross(across, UP), ids: number[] = [];
    rows.forEach((t, k) => {
      const centre = add(add(top, UP, -L * t), face, L * bend * t * t);
      for (const x of [-1, 1]) {
        const p = add(centre, across, x * half[k] * Wd), v = lb.vertex(p[0], p[1], p[2], face[0], face[1], face[2], (cx + 0.5 + x * half[k]) / G, (cy + 1 - t) / G, h.w[0], h.w[1] + 0.35 * t, h.w[2], t);
        lb.setOcclusion(v, h.o * lerp(1, 0.8, t)); lb.setTint(v, tint); ids.push(v);
      }
    });
    for (let i = 0; i < 3; i++) { const q = i * 2; lb.triangleFacing(ids[q], ids[q + 1], ids[q + 3], face); lb.triangleFacing(ids[q], ids[q + 3], ids[q + 2], face); }
  }
}

/** A hop cone (strobile) `L` long hanging from its top above `c`, in the petals part (tint 1: surface.centre): tiers of
 * papery bracts as rings, each tier tucked in at its top under the tier above (shaded dark) and standing out at its
 * lower edge, each ring turned half a step from the last as the bracts alternate, so the strip between two rings is an
 * antiprism's and the overlap reads as scales; its outline an egg closing to a point at the foot. Fewer tiers and
 * sides at a lower `detail`. (After the cone-scale tiers of Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty
 * of Plants", 1990, ch. 4, drawn here as a lofted surface rather than one organ each.) */
function strobile(b: MeshBuilder, c: V, L: number, yaw: number, detail: number, w: Wind) {
  const T = Math.max(1, Math.round(3 * Math.sqrt(detail))), g = Math.max(3, T + 1);
  for (let i = 0; i < 2 * T; i++) for (let j = 0; j < g; j++) {
    const o = i & 1, t = ((i >> 1) + (o || 0.15)) / T, r = L * Math.sin(Math.PI * t) ** 0.6 * (o ? 0.38 : 0.24), an = yaw + (j + i / 2) * 6.2832 / g, n = norm([Math.cos(an), 0.5, Math.sin(an)]);
    const v = b.vertex(c[0] + n[0] * r, c[1] + L * (0.5 - t), c[2] + n[2] * r, n[0], n[1], n[2], 0.5, t, w[0], w[1], w[2], 0), a = v - g, k = j + 1 < g ? 1 : 1 - g;
    b.setOcclusion(v, o || 0.55); b.setTint(v, 1);
    // (to the ring above: each ring's angle grows from +x toward +z, so these windings face out)
    if (i) { b.triangle(a, a + k, v); b.triangle(a + k, v + k, v); }
  }
}

const lerp3 = (a: V, b: V, t: number): V => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** One solid fruit round `c` in the petals part (tint 1: surface.centre): a closed surface of revolution of radii
 * `rx` (along its yaw), `ry` (up) and `rz`, its section cut into `ribs` lobes by narrow grooves (a pumpkin; 0 a smooth
 * ellipsoid, a melon or a berry) and dimpled at the poles. Rings and sides follow `detail`; normals from the surface's
 * own partial derivatives. `occ` scales its occlusion, `w` its wind (still by default). */
function fruit(b: MeshBuilder, c: V, rx: number, ry: number, rz: number, ribs: number, yaw: number, detail: number, occ = 1, w: Wind = [0, 0, 0, 0]) {
  const nr = Math.max(3, Math.round((ribs ? 10 : 8) * detail)), segs = ribs ? ribs * Math.max(2, Math.round(3 * detail)) : Math.max(4, Math.round(16 * detail));
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const at = (th: number, ph: number): V => {
    const f = ribs ? 1 - 0.09 * Math.pow(1 - Math.abs(Math.sin(ribs * ph / 2)), 3) : 1, dim = ribs ? 1 - 0.22 * Math.pow(1 - Math.sin(th), 3) : 1;
    const x = Math.sin(th) * Math.cos(ph) * rx * f, z = Math.sin(th) * Math.sin(ph) * rz * f, y = -Math.cos(th) * ry * dim;
    return [c[0] + x * cy - z * sy, c[1] + y, c[2] + x * sy + z * cy];
  };
  const start = b.vertexCount, e = 1e-3;
  for (let i = 0; i <= nr; i++) for (let j = 0; j <= segs; j++) {
    const th = clamp(Math.PI * i / nr, 0.02, Math.PI - 0.02), ph = 2 * Math.PI * j / segs, p = at(th, ph);
    let n = norm(cross(sub(at(th, ph + e), at(th, ph - e)), sub(at(th + e, ph), at(th - e, ph))), [0, 1, 0]);
    if (dot(n, sub(p, c)) < 0) n = scale(n, -1);
    const groove = ribs ? Math.pow(1 - Math.abs(Math.sin(ribs * ph / 2)), 3) : 0;
    const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.5, i / nr, w[0], w[1], w[2], w[3]);
    b.setOcclusion(v, Math.max(0.52, occ * lerp(0.6, 1, smooth(-0.3, 0.7, -Math.cos(th))) * (1 - 0.3 * groove))); b.setTint(v, 1);
  }
  for (let i = 0; i < nr; i++) for (let j = 0; j < segs; j++) {
    const q = start + i * (segs + 1) + j, u = q + segs + 1, out = sub(at(Math.PI * (i + 0.5) / nr, 2 * Math.PI * (j + 0.5) / segs), c);
    b.triangleFacing(q, q + 1, u + 1, out); b.triangleFacing(q, u + 1, u, out);
  }
}

