import { describe, expect, it } from 'vitest';
import { createRandom } from '@foliage/core';
import { LEAF_SHAPES, alphaMips, fillPolygon, leafAtlasOptions, leafForm, leafOutline, leafPolys, leafVeins, packClusters, paintLeafAtlas } from '../src/atlas';
import { createHash } from 'node:crypto';
// (the needle atlas's hash: needle and tuft cells must not change by accident. Round 13 made the tuft rows denser and
// finer on purpose, so a card seen face-on from below is a brush, not a comb: was d2103e65a709)
const NEEDLE_HASH = '48f9659960eb';
import { readFileSync } from 'node:fs';
import { defaults, normalise } from '@foliage/core';

// (signed area by the shoelace formula; positive counter-clockwise)
const area = (p: number[]) => { let a = 0; for (let i = 0, n = p.length / 2; i < n; i++) { const j = (i + 1) % n; a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1]; } return a / 2; };

describe('leaf outline', () => {
  it('is a closed polygon inside its cell for every shape and edge, stem at the bottom centre', () => {
    for (let shape = 0; shape < LEAF_SHAPES.length; shape++) {
      for (const edge of ['smooth', 'serrate', 'double', 'wavy', 'spiny']) {
        for (const [aspect, serration, lobes] of [[0.1, 0, 0], [0.55, 0.25, 0], [1, 1, 9], [0.8, 0.5, 3]]) {
          for (let seed = 0; seed < 3; seed++) {
            const form = leafForm(LEAF_SHAPES[shape], aspect, serration, lobes, createRandom(seed), { edge, tip: seed === 1 ? 'notched' : 'auto', base: seed === 2 ? 'heart' : 'auto' });
            // (every blade: a compound leaf's leaflets and a palmate leaf's lobes too, each closed and inside the cell)
            for (const p of leafPolys(form)) {
              expect(p.length % 2).toBe(0);
              expect(p.length / 2).toBeGreaterThan(60);
              for (const v of p) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(1); }
              expect(Math.hypot(p[p.length - 2] - p[0], p[p.length - 1] - p[1])).toBeLessThan(0.2); // (closed: back beside its start, a heart's lobe below it)
              expect(Math.abs(area(p))).toBeGreaterThan(form.blades.length > 1 ? 0.0004 : 0.005);
            }
            const p = leafOutline(form);
            expect(Math.max(...p.filter((_, i) => i % 2))).toBeGreaterThan(0.9); // (the main blade reaches the top of the cell)
            if (form.blades.length === 1) { expect(Math.abs(p[0] - 0.5)).toBeLessThan(0.05); expect(p[1]).toBeLessThan(0.25); }
            else expect(form.stalk[1]).toBe(0); // (a compound or palmate leaf's stalk starts at the bottom of the cell)
            for (const v of leafVeins(form, createRandom(seed))) for (const c of v.pts) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThan(1); }
          }
        }
      }
    }
  }, 60000);

  it('accepts old whole-number shapes and paints every shape from a recipe', () => {
    for (let i = 0; i <= 4; i++) expect(normalise({ kind: 'tree', foliage: { leafShape: i } }).foliage.leafShape).toBe(LEAF_SHAPES[i]);
    for (const leafShape of LEAF_SHAPES) {
      const r = { ...defaults('tree'), foliage: { ...defaults('tree').foliage, leafShape, variegation: 'edge', blemish: 0.6, underside: '#9aa890', newGrowth: 0.5 } };
      const a = paintLeafAtlas(leafAtlasOptions(r, 64));
      let n = 0;
      for (let i = 3; i < 16 * 16 * 4 * 16; i += 4) if (a.colour[i] >= 128) n++;
      expect(n).toBeGreaterThan(0);
    }
  });

  it('fills a polygon with antialiased coverage', () => {
    const c = new Float32Array(16 * 16);
    fillPolygon(c, 16, 16, [2, 2, 14, 2, 14, 14, 2, 14]);
    expect(c[8 * 16 + 8]).toBeCloseTo(1, 5);
    expect(c[0]).toBe(0);
    expect(c.reduce((a, b) => a + b, 0)).toBeCloseTo(144, 3);
  });
});

describe('species leaf forms', () => {
  // (the blade's half-width at t along it, from the outline's right side)
  const halfAt = (shape: string, t: number) => { const f = leafForm(shape, 1, 0, 0, createRandom(3), { edge: 'smooth' }); return f.smooth(t); };
  it('a ginkgo leaf is a fan: narrow at the stalk, widest in its outer half, a broad round margin and a notch', () => {
    expect(halfAt('ginkgo', 0.15)).toBeLessThan(halfAt('ginkgo', 0.5) * 0.5);
    let peak = 0, at = 0;
    for (let i = 1; i < 100; i++) { const h = halfAt('ginkgo', i / 100); if (h > peak) { peak = h; at = i / 100; } }
    expect(at).toBeGreaterThan(0.4);
    // (still more than half as wide three quarters of the way out: a round outer margin, not a point)
    expect(halfAt('ginkgo', 0.8)).toBeGreaterThan(peak * 0.6);
    // (veins fan out from the stalk: no long midrib, and several veins either side)
    const f = leafForm('ginkgo', 1, 0, 0, createRandom(3), { edge: 'smooth' }), v = leafVeins(f, createRandom(3));
    expect(v.length).toBeGreaterThanOrEqual(14);
    expect(Math.max(...v[0].pts.filter((_, i) => i % 2))).toBeLessThan(0.2);
  });
});

describe('leaf atlas', () => {
  const opts = { size: 128, seed: 7, shape: 0, aspect: 0.55, serration: 0.3, lobes: 0, colour: '#4f7a32', variation: 0.4 };
  it('is deterministic and fills colour behind the transparent parts', () => {
    const a = paintLeafAtlas(opts), b = paintLeafAtlas(opts);
    expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
    expect(Buffer.from(a.normal).equals(Buffer.from(b.normal))).toBe(true);
    // (a corner of a cell is outside the leaf: no coverage, but leaf-coloured, not black)
    expect(a.colour[3]).toBe(0);
    expect(a.colour[1]).toBeGreaterThan(40);
    expect(a.colourMips.at(-1)!.width).toBe(1);
  });
  it('keeps alpha coverage through the mips', () => {
    const a = paintLeafAtlas(opts);
    const cov = (d: Uint8Array) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] >= 128) n++; return n / (d.length / 4); };
    const m = alphaMips(a.colour, 128);
    expect(Math.abs(cov(m[3].data) - cov(m[0].data))).toBeLessThan(0.05);
  });
  it('paints a blossom single cell as a spur of separate flowers with dark eyes, not a petal-coloured disc', () => {
    const a = paintLeafAtlas({ ...opts, size: 256, shape: 'round', aspect: 1, blossom: 1, petal: '#f0a0c0' }), C = 64;
    let n = 0, pink = 0, eye = 0;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const i = (y * 256 + x) * 4;
      if (a.colour[i + 3] < 128) continue;
      n++;
      if (a.colour[i] > 180 && a.colour[i] > a.colour[i + 1] + 30) pink++;
      if (a.colour[i] > 2 * a.colour[i + 1] && a.colour[i] < 160) eye++;
    }
    // (a round leaf fills about 70% of its cell; three flowers on a twig far less, with sky between them)
    expect(n / (C * C)).toBeGreaterThan(0.12);
    expect(n / (C * C)).toBeLessThan(0.5);
    expect(pink / n).toBeGreaterThan(0.6);
    expect(eye).toBeGreaterThan(6);
  });
  it('keeps each cell\'s coverage through the mips, and paints needles as a shoot', () => {
    const a = paintLeafAtlas({ ...opts, size: 256, shape: 4, aspect: 1 });
    const cell = (d: Uint8Array, w: number, cx: number, cy: number) => {
      const C = w / 4; let n = 0;
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (d[((cy * C + y) * w + cx * C + x) * 4 + 3] >= 128) n++;
      return n / (C * C);
    };
    expect(cell(a.colour, 256, 1, 0)).toBeGreaterThan(0.01);
    // (single needle cells keep their coverage over the strip a card shows, so only roughly over the whole cell;
    // the cluster cells, a branched shoot, over the whole cell)
    for (const [cx, cy] of [[0, 0], [1, 1]]) expect(Math.abs(cell(a.colourMips[2].data, 64, cx, cy) - cell(a.colour, 256, cx, cy))).toBeLessThan(0.08);
    for (const [cx, cy] of [[2, 0], [3, 3], [0, 2]]) {
      expect(cell(a.colour, 256, cx, cy)).toBeGreaterThan(0.04);
      expect(Math.abs(cell(a.colourMips[2].data, 64, cx, cy) - cell(a.colour, 256, cx, cy))).toBeLessThan(0.03);
    }
    expect(a.cellColour).toHaveLength(48);
    expect(a.leafHalf).toBeGreaterThan(0);
  });
  it('paints a narrow needle spray for every conifer kind, its needles thinning in the small mips rather than fusing', () => {
    const cell = (d: Uint8Array, w: number, cx: number, cy: number) => {
      const C = w / 4; let n = 0;
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (d[((cy * C + y) * w + cx * C + x) * 4 + 3] >= 128) n++;
      return n / (C * C);
    };
    const covers: Record<string, number> = {};
    for (const shape of ['needle', 'pine', 'scale', 'fir', 'spur']) {
      const a = paintLeafAtlas({ ...opts, size: 256, shape, aspect: 1, clusterSize: 9 }), b = paintLeafAtlas({ ...opts, size: 256, shape, aspect: 1, clusterSize: 9 });
      expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
      covers[shape] = cell(a.colour, 256, 3, 3);
      // (at a 16-texel cell the needles may thin out but never fatten into a blob, nor vanish)
      const small = cell(a.colourMips[2].data, 64, 3, 3);
      expect(small).toBeLessThan(covers[shape] * 1.35 + 0.02);
      expect(small).toBeGreaterThan(covers[shape] * 0.3);
    }
    // (narrow sprays, a spiky fringe round a dense core: spruce, fir and scale fill more of the cell than larch's spurs)
    for (const s of ['needle', 'scale', 'fir', 'pine']) expect(covers[s]).toBeGreaterThan(0.08);
    expect(covers.spur).toBeGreaterThan(0.03);
    expect(LEAF_SHAPES).toContain('spur');
  });


  // Each broadleaf its own leaf (Ellis et al., "Manual of Leaf Architecture", 2009, for the outlines measured here).
  describe('species leaves', () => {
    const plant = (id: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/tree/${id}/recipe.json`, import.meta.url), 'utf8')));
    // (a cell's share of texels at or above half alpha, cell (cx, cy) of a G x G atlas)
    const cover = (c: Uint8Array, size: number, cx: number, cy: number) => { const C = size / 4; let n = 0; for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (c[((cy * C + y) * size + cx * C + x) * 4 + 3] >= 128) n++; return n / (C * C); };
    const box = (p: number[]) => { const xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
    it('aspen round (about as wide as long), maple five-lobed, ginkgo a notched fan', () => {
      const [w, h] = box(leafOutline(leafForm('round', 0.95, 0.3, 0, createRandom(1))));
      expect(w / h).toBeGreaterThan(0.85); expect(w / h).toBeLessThan(1.25);
      expect(leafForm('palmate', 0.95, 0.35, 0, createRandom(1)).blades.length).toBe(5);
      // (the ginkgo's notch: the outline at the midrib's top lies below its shoulders either side)
      const g = leafOutline(leafForm('ginkgo', 1, 0, 0, createRandom(1), { edge: 'smooth' }));
      const topAt = (x: number) => Math.max(...g.filter((_, i) => i % 2 && Math.abs(g[i - 1] - x) < 0.02));
      expect(topAt(0.5)).toBeLessThan(Math.min(topAt(0.35), topAt(0.65)) - 0.015);
    });
    it('cluster cells show separate leaves: coverage in a band, gaps kept, and the mips do not fatten them', () => {
      for (const id of ['aspen', 'ginkgo', 'birch', 'apple', 'elm']) {
        const a = paintLeafAtlas(leafAtlasOptions(plant(id), 256));
        for (const [cx, cy] of [[2, 0], [3, 3], [0, 2]]) {
          const c = cover(a.colour, 256, cx, cy);
          expect(c, id).toBeGreaterThan(0.08); expect(c, id).toBeLessThan(0.45);
          const m = a.colourMips[2];
          expect(cover(m.data, m.width, cx, cy) / c, id).toBeLessThan(1.25);
        }
      }
    });
    it('paints a bunch (clusterForm) as a rounded clump about the cell middle, a twig as a spray up the cell', () => {
      // (the covered texels' spread across and along, and their mean height, in cell units)
      const shape = (c: Uint8Array, size: number, cx: number, cy: number) => {
        const C = size / 4; let n = 0, sy = 0, x0 = C, x1 = 0, y0 = C, y1 = 0;
        for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (c[((cy * C + y) * size + cx * C + x) * 4 + 3] >= 128) { n++; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        return { round: (x1 - x0) / Math.max(1, y1 - y0), mid: sy / n / C, n };
      };
      const twig = plant('apple'), bunch = normalise({ ...twig, foliage: { ...twig.foliage, clusterForm: 'bunch' } });
      expect(normalise(twig).foliage.clusterForm ?? 'twig').toBe(twig.foliage.clusterForm ?? 'twig');
      const plain = normalise({ ...twig, foliage: { ...twig.foliage, clusterForm: 'twig' } });
      const a = paintLeafAtlas(leafAtlasOptions(bunch, 256)), b = paintLeafAtlas(leafAtlasOptions(plain, 256));
      for (const [cx, cy] of [[2, 0], [3, 3], [0, 2]]) {
        const s = shape(a.colour, 256, cx, cy), t = shape(b.colour, 256, cx, cy);
        expect(s.round).toBeGreaterThan(0.6); // (the bbox reaches down the short stem to the cell foot) expect(s.mid).toBeGreaterThan(0.35); expect(s.mid).toBeLessThan(0.65);
        expect(cover(a.colour, 256, cx, cy)).toBeGreaterThan(0.08);
        expect(t.round).toBeLessThan(s.round);
      }
    });
    it('paints a spray (clusterForm) as a flat fan of fine twiglets with many small leaves, deterministic', () => {
      // (covered texels, and the spread across the cell in its lower and upper halves: a fan widens toward its tip)
      const stats = (c: Uint8Array, size: number, cx: number, cy: number) => {
        const C = size / 4, span = [[C, 0], [C, 0]]; let n = 0, parts = 0;
        for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (c[((cy * C + y) * size + cx * C + x) * 4 + 3] >= 128) {
          n++; const h = y < C / 2 ? 0 : 1; span[h][0] = Math.min(span[h][0], x); span[h][1] = Math.max(span[h][1], x);
        }
        // (separate leaves: covered runs along the middle row; a plate would be one or two)
        const row = Math.round(C * 0.6);
        for (let x = 1; x < C; x++) { const a = c[((cy * C + row) * size + cx * C + x) * 4 + 3] >= 128, b = c[((cy * C + row) * size + cx * C + x - 1) * 4 + 3] >= 128; if (a && !b) parts++; }
        return { cover: n / (C * C), low: span[0][1] - span[0][0], high: span[1][1] - span[1][0], parts };
      };
      const beech = plant('beech'), spray = normalise({ ...beech, foliage: { ...beech.foliage, clusterForm: 'spray' } });
      expect(spray.foliage.clusterForm).toBe('spray');
      const bunch = normalise({ ...beech, foliage: { ...beech.foliage, clusterForm: 'bunch' } });
      const a = paintLeafAtlas(leafAtlasOptions(spray, 256)), b = paintLeafAtlas(leafAtlasOptions(bunch, 256));
      const again = paintLeafAtlas(leafAtlasOptions(spray, 256));
      expect(Buffer.compare(Buffer.from(a.colour), Buffer.from(again.colour))).toBe(0);
      expect(Buffer.compare(Buffer.from(a.colour), Buffer.from(b.colour))).not.toBe(0);
      for (const [cx, cy] of [[2, 0], [3, 3], [0, 2]]) {
        const s = stats(a.colour, 256, cx, cy);
        expect(s.cover, `${cx},${cy}`).toBeGreaterThan(0.12); expect(s.cover).toBeLessThan(0.5);
        expect(s.high).toBeGreaterThan(s.low); // (wider toward the tip than at the foot: a fan)
        expect(s.parts).toBeGreaterThanOrEqual(4); // (separate leaves across it, not a lobed plate)
      }
      // (the single-leaf cells are not touched by the cluster layout)
      const C = 64, single = (c: Uint8Array) => { const out: number[] = []; for (let y = 0; y < 2 * C; y++) for (let x = 0; x < 2 * C; x++) out.push(c[(y * 256 + x) * 4 + 3]); return out.join(); };
      expect(single(a.colour)).toBe(single(b.colour));
    });
    it('keeps sky between a spray\'s leaves down to the mip a far crown samples (32 texels a cell)', () => {
      // (elm and beech: in the mip whose cell is 32 texels, the covered share of each spray's bounding box stays well
      // short of a solid plate, so a far crown keeps its grain rather than averaging into soft blobs)
      for (const id of ['elm', 'beech']) {
        const a = paintLeafAtlas(leafAtlasOptions(plant(id), 512)), m = a.colourMips[2], C = m.width / 4;
        for (const [cx, cy] of [[2, 0], [3, 3], [0, 2]]) {
          let n = 0, x0 = C, x1 = 0, y0 = C, y1 = 0;
          for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (m.data[((cy * C + y) * m.width + cx * C + x) * 4 + 3] >= 128) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
          expect(n, `${id} ${cx},${cy}`).toBeGreaterThan(0.1 * C * C);
          expect(n / ((x1 - x0 + 1) * (y1 - y0 + 1)), `${id} ${cx},${cy}`).toBeLessThan(0.6);
        }
      }
    });
    it('leaves the needle cells as they were', () => {
      const r = normalise({ ...defaults('tree'), seed: 3, foliage: { ...defaults('tree').foliage, leafShape: 'fir', tufts: 1 } });
      const a = paintLeafAtlas(leafAtlasOptions(r, 256));
      expect(createHash('sha1').update(a.colour).update(a.normal).digest('hex').slice(0, 12)).toBe(NEEDLE_HASH);
    });
    it('lays a scanned pack\'s twig cells out again from its own single leaves', () => {
      const size = 256, C = 64, colour = new Uint8Array(size * size * 4), normal = new Uint8Array(128 * 128 * 4).fill(128);
      // (four disc leaves in the single cells)
      for (let q = 0; q < 4; q++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (Math.hypot(x - 32, y - 36) < 22) { const o = (((q >> 1) * C + y) * size + (q & 1) * C + x) * 4; colour.set([60, 120, 40, 255], o); }
      const before = colour.slice(0, size * C * 2 * 4);
      packClusters(colour, normal, size, 128, leafAtlasOptions(plant('maple-autumn'), size));
      for (const [cx, cy] of [[2, 0], [0, 3], [3, 2]]) expect(cover(colour, size, cx, cy)).toBeGreaterThan(0.05);
      expect(cover(colour, size, 0, 0)).toBe(cover(before, size, 0, 0));
    });
  });
});

describe('autumn colour', () => {
  it('turns the crown bough by bough: the turn and the hue follow the scaffold branch (vClump), the leaf only a little', async () => {
    const { leafColour } = await import('../src/glsl/leaf');
    const turn = /float fwTurn = (.+?), fwHue = ([^;]+);/.exec(leafColour)!;
    expect(turn[1]).toContain('vClump');
    expect(turn[2]).toMatch(/fract\(vClump \* [\d.]+\) \* 1\.3/);
    // (every season term reads the bough's turn, none the raw per-leaf one)
    expect(leafColour.split('\n').filter((l) => !l.includes('fwTurn =') && /vSea\.x/.test(l))).toHaveLength(0);
  });
});
