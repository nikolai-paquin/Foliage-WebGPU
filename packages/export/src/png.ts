// A minimal PNG encoder (W3C, "Portable Network Graphics (PNG) Specification", 2nd ed., 2003): 8-bit greyscale-free
// truecolour (RGB), truecolour with alpha (RGBA) or indexed colour (a palette of up to 256 RGBA entries, from the
// median-cut quantiser below), no interlacing. Each row is filtered with whichever of the five
// standard filters gives the smallest sum of absolute differences (the heuristic the specification suggests in
// section 12.8), then the whole is zlib-compressed by the platform's CompressionStream('deflate'), which exists in
// browsers and in Node 18+. No DOM, no canvas, no dependencies.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as PNG uses it (ISO 3309 polynomial). */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** zlib (RFC 1950) deflate of bytes, through the platform's CompressionStream. */
export async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** The filtered scanlines: each row a filter-type byte then the row's filtered bytes. */
export function filterRows(data: Uint8Array, width: number, height: number, channels: number): Uint8Array {
  const stride = width * channels, out = new Uint8Array(height * (stride + 1));
  const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const zero = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * stride, (y + 1) * stride), up = y ? data.subarray((y - 1) * stride, y * stride) : zero;
    let best = 0, bestCost = Infinity;
    for (let f = 0; f < 5; f++) {
      const t = trial[f];
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? row[i - channels] : 0, b = up[i], c = i >= channels ? up[i - channels] : 0;
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const v = (row[i] - pred) & 0xff;
        t[i] = v;
        cost += v < 128 ? v : 256 - v;
      }
      if (cost < bestCost) { bestCost = cost; best = f; }
    }
    out[y * (stride + 1)] = best;
    out.set(trial[best], y * (stride + 1) + 1);
  }
  return out;
}

/** Encodes width×height pixels, `channels` bytes each (1 grey, 3 RGB or 4 RGBA), row 0 first (the top of the picture). */
export async function encodePNG(data: Uint8Array, width: number, height: number, channels: 1 | 3 | 4): Promise<Uint8Array> {
  if (data.length !== width * height * channels) throw new Error(`encodePNG: expected ${width * height * channels} bytes, got ${data.length}`);
  const idat = await deflate(filterRows(data, width, height, channels));
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : channels === 3 ? 2 : 0; // (bit depth 8; colour type 6 RGBA, 2 RGB or 0 grey; compression, filter, interlace 0)
  return pngFile([['IHDR', ihdr], ['IDAT', idat], ['IEND', new Uint8Array(0)]]);
}

/** Encodes an indexed-colour PNG (colour type 3, 8 bits): one palette index a pixel, the palette as RGBA (its alpha
 * goes in a tRNS chunk, trailing opaque entries left off). Rows unfiltered, as the specification advises for
 * palette images (section 12.8), or filtered as encodePNG does when that is smaller. */
export async function encodeIndexedPNG(indices: Uint8Array, palette: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  if (indices.length !== width * height) throw new Error(`encodeIndexedPNG: expected ${width * height} indices, got ${indices.length}`);
  const n = palette.length / 4;
  const rows = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) rows.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  // (unfiltered, as the specification advises for palette images, unless the usual filter choice packs smaller)
  const [plain, filtered] = await Promise.all([deflate(rows), deflate(filterRows(indices, width, height, 1))]);
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 3;
  const plte = new Uint8Array(n * 3);
  let last = -1;
  for (let i = 0; i < n; i++) { plte.set(palette.subarray(i * 4, i * 4 + 3), i * 3); if (palette[i * 4 + 3] !== 255) last = i; }
  const trns = palette.filter((_, i) => i % 4 === 3).subarray(0, last + 1);
  const chunks: [string, Uint8Array][] = [['IHDR', ihdr], ['PLTE', plte], ...(trns.length ? [['tRNS', trns] as [string, Uint8Array]] : []), ['IDAT', plain.length <= filtered.length ? plain : filtered], ['IEND', new Uint8Array(0)]];
  return pngFile(chunks);
}

/** The PNG signature and the chunks, each with its length and CRC. */
function pngFile(chunks: [string, Uint8Array][]): Uint8Array {
  const total = 8 + chunks.reduce((s, [, d]) => s + 12 + d.length, 0);
  const out = new Uint8Array(total), o = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let p = 8;
  for (const [type, d] of chunks) {
    o.setUint32(p, d.length);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    out.set(d, p + 8);
    o.setUint32(p + 8 + d.length, crc32(out, p + 4, p + 8 + d.length));
    p += 12 + d.length;
  }
  return out;
}

/**
 * Reduces RGBA pixels to at most `colours` palette entries by median cut (Heckbert, "Color Image Quantization for
 * Frame Buffer Display", SIGGRAPH 1982): the distinct colours, weighted by how many pixels have them, are put in one
 * box; the box whose widest channel spread times the square root of its pixel count is largest is cut at the
 * weighted median of that channel, until there are enough boxes; each box's entry is its weighted mean, and every
 * colour maps to the nearest entry. Alpha counts twice in the spreads and distances, so the alpha-tested edge keeps
 * its place. No dithering (it would only add noise for the compressor). Deterministic.
 */
export function quantizeRGBA(rgba: Uint8Array, colours = 256): { palette: Uint8Array; indices: Uint8Array } {
  const W = [1, 1, 1, 2];
  const count = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    const key = ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const keys = [...count.keys()].sort((a, b) => a - b);
  const ch = (k: number, c: number) => (k >>> (24 - 8 * c)) & 255;
  type Box = { items: number[]; weight: number; spread: number; axis: number };
  const boxOf = (items: number[]): Box => {
    let weight = 0, spread = -1, axis = 0;
    const lo = [255, 255, 255, 255], hi = [0, 0, 0, 0];
    for (const k of items) { weight += count.get(k)!; for (let c = 0; c < 4; c++) { const v = ch(k, c); if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } }
    for (let c = 0; c < 4; c++) { const s = (hi[c] - lo[c]) * W[c]; if (s > spread) { spread = s; axis = c; } }
    return { items, weight, spread, axis };
  };
  const boxes = [boxOf(keys)];
  while (boxes.length < colours) {
    let best = -1, score = 0;
    boxes.forEach((b, i) => { const sc = b.items.length > 1 ? b.spread * Math.sqrt(b.weight) : 0; if (sc > score) { score = sc; best = i; } });
    if (best < 0) break;
    const b = boxes[best], axis = b.axis;
    const items = b.items.slice().sort((x, y) => ch(x, axis) - ch(y, axis) || x - y);
    let acc = 0, cut = 1;
    for (let i = 0; i < items.length - 1; i++) { acc += count.get(items[i])!; if (acc >= b.weight / 2) { cut = i + 1; break; } cut = i + 1; }
    boxes.splice(best, 1, boxOf(items.slice(0, cut)), boxOf(items.slice(cut)));
  }
  const palette = new Uint8Array(boxes.length * 4);
  boxes.forEach((b, i) => {
    const sum = [0, 0, 0, 0];
    for (const k of b.items) { const w = count.get(k)!; for (let c = 0; c < 4; c++) sum[c] += ch(k, c) * w; }
    for (let c = 0; c < 4; c++) palette[i * 4 + c] = Math.round(sum[c] / b.weight);
  });
  const index = new Map<number, number>();
  for (const k of keys) {
    let best = 0, dist = Infinity;
    for (let i = 0; i < boxes.length; i++) {
      let d = 0;
      for (let c = 0; c < 4; c++) { const e = (ch(k, c) - palette[i * 4 + c]) * W[c]; d += e * e; }
      if (d < dist) { dist = d; best = i; }
    }
    index.set(k, best);
  }
  const indices = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < indices.length; i++) indices[i] = index.get(((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0)!;
  return { palette, indices };
}

/** Drops the fourth byte of every pixel (RGBA to RGB). */
export function rgbaToRgb(rgba: Uint8Array): Uint8Array {
  const n = rgba.length / 4, out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) { out[i * 3] = rgba[i * 4]; out[i * 3 + 1] = rgba[i * 4 + 1]; out[i * 3 + 2] = rgba[i * 4 + 2]; }
  return out;
}
