// GIF 编码 (#2129): 每帧整画布, 处置 2; 每帧调色板 (≤255 色原样, 多了 5-5-5 桶中位切分), LZW 重编码
export type GifFrame = { rgba: Uint8ClampedArray; delay: number };
export type GifInfo = { width: number; height: number; frames: number };

type Box = { buckets: number[]; count: number };
const ch = (q: number, s: number) => (q >> s) & 31;

/** 中位切分: 5-5-5 位桶直方图切成最多 n 个盒子, 每盒按数量加权取平均色。 */
function medianCut(hist: Uint32Array, sums: Float64Array, n: number): { pal: number[]; map: Int16Array } {
  const all: number[] = [];
  let total = 0;
  for (let q = 0; q < hist.length; q++) if (hist[q]) all.push(q), (total += hist[q]!);
  const boxes: Box[] = [{ buckets: all, count: total }];
  while (boxes.length < n) {
    let best = -1;
    let bestScore = 0;
    let axis = 0;
    boxes.forEach((bx, i) => {
      if (bx.buckets.length < 2) return;
      for (const s of [10, 5, 0]) {
        let lo = 31;
        let hi = 0;
        for (const q of bx.buckets) {
          const v = ch(q, s);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const score = (hi - lo) * Math.sqrt(bx.count);
        if (score > bestScore) (bestScore = score), (best = i), (axis = s);
      }
    });
    if (best < 0) break;
    const bx = boxes[best]!;
    bx.buckets.sort((p, q) => ch(p, axis) - ch(q, axis));
    let acc = 0;
    let cut = 1;
    for (; cut < bx.buckets.length - 1; cut++) {
      acc += hist[bx.buckets[cut - 1]!]!;
      if (acc * 2 >= bx.count) break;
    }
    const a = bx.buckets.slice(0, cut);
    const b = bx.buckets.slice(cut);
    const cnt = (xs: number[]) => xs.reduce((s, q) => s + hist[q]!, 0);
    boxes.splice(best, 1, { buckets: a, count: cnt(a) }, { buckets: b, count: cnt(b) });
  }
  const pal: number[] = [];
  const map = new Int16Array(hist.length).fill(-1);
  boxes.forEach((bx, i) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const q of bx.buckets) {
      r += sums[q * 3]!;
      g += sums[q * 3 + 1]!;
      b += sums[q * 3 + 2]!;
      map[q] = i;
    }
    const c = Math.max(1, bx.count);
    pal.push(Math.round(r / c), Math.round(g / c), Math.round(b / c));
  });
  return { pal, map };
}

/** 一帧量化成索引: 返回调色板 (RGB 平铺), 索引, 透明索引 (没有透明像素时 -1)。 */
function quantize(px: Uint8ClampedArray): { pal: number[]; idx: Uint8Array; transparent: number } {
  const n = px.length / 4;
  const idx = new Uint8Array(n);
  let hasAlpha = false;
  const exact = new Map<number, number>();
  for (let i = 0; i < n && exact.size <= 256; i++) {
    if (!px[i * 4 + 3]) {
      hasAlpha = true;
      continue;
    }
    const c = (px[i * 4]! << 16) | (px[i * 4 + 1]! << 8) | px[i * 4 + 2]!;
    if (!exact.has(c)) exact.set(c, exact.size);
  }
  const room = hasAlpha ? 255 : 256;
  if (exact.size <= room) {
    for (let i = 0; i < n; i++) hasAlpha = hasAlpha || !px[i * 4 + 3];
    const pal: number[] = [];
    for (const c of exact.keys()) pal.push(c >> 16, (c >> 8) & 255, c & 255);
    const t = hasAlpha ? exact.size : -1;
    if (hasAlpha) pal.push(0, 0, 0);
    for (let i = 0; i < n; i++) {
      idx[i] = px[i * 4 + 3] ? exact.get((px[i * 4]! << 16) | (px[i * 4 + 1]! << 8) | px[i * 4 + 2]!)! : t;
    }
    return { pal, idx, transparent: t };
  }
  const hist = new Uint32Array(32768);
  const sums = new Float64Array(32768 * 3);
  for (let i = 0; i < n; i++) {
    if (!px[i * 4 + 3]) {
      hasAlpha = true;
      continue;
    }
    const r = px[i * 4]!;
    const g = px[i * 4 + 1]!;
    const b = px[i * 4 + 2]!;
    const q = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    hist[q]!++;
    sums[q * 3]! += r;
    sums[q * 3 + 1]! += g;
    sums[q * 3 + 2]! += b;
  }
  const { pal, map } = medianCut(hist, sums, hasAlpha ? 255 : 256);
  const t = hasAlpha ? pal.length / 3 : -1;
  if (hasAlpha) pal.push(0, 0, 0);
  for (let i = 0; i < n; i++) {
    if (!px[i * 4 + 3]) {
      idx[i] = t;
      continue;
    }
    idx[i] = map[((px[i * 4]! >> 3) << 10) | ((px[i * 4 + 1]! >> 3) << 5) | (px[i * 4 + 2]! >> 3)]!;
  }
  return { pal, idx, transparent: t };
}

class Writer {
  buf = new Uint8Array(1 << 16);
  n = 0;
  byte(v: number): void {
    if (this.n === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.n++] = v;
  }
  u16(v: number): void {
    this.byte(v & 255);
    this.byte((v >> 8) & 255);
  }
  all(b: ArrayLike<number>): void {
    for (let i = 0; i < b.length; i++) this.byte(b[i]!);
  }
  out(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

function lzwEncode(w: Writer, idx: Uint8Array, minSize: number): void {
  w.byte(minSize);
  const clear = 1 << minSize;
  const eoi = clear + 1;
  let size = minSize + 1;
  let next = eoi + 1;
  const dict = new Map<number, number>();
  const block: number[] = [];
  let acc = 0;
  let bits = 0;
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      block.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
      if (block.length === 255) w.byte(255), w.all(block), (block.length = 0);
    }
  };
  emit(clear);
  let prefix = idx[0]!;
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i]!;
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict.clear();
      size = minSize + 1;
      next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) block.push(acc & 255);
  for (let i = 0; i < block.length; i += 255) {
    const part = block.slice(i, i + 255);
    w.byte(part.length);
    w.all(part);
  }
  w.byte(0);
}

/** 编码成 GIF89a (每帧整画布, 处置 2); 测试也拿它造样图。 */
export function gifEncode(frames: GifFrame[], width: number, height: number, loop = 0): Uint8Array {
  const w = new Writer();
  w.all([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  w.u16(width);
  w.u16(height);
  w.byte(0);
  w.byte(0);
  w.byte(0);
  if (frames.length > 1) {
    w.all([0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1]);
    w.u16(loop);
    w.byte(0);
  }
  for (const f of frames) {
    const q = quantize(f.rgba);
    const colors = q.pal.length / 3;
    let bitsN = 1;
    while (1 << bitsN < colors) bitsN++;
    w.all([0x21, 0xf9, 4, (2 << 2) | (q.transparent >= 0 ? 1 : 0)]);
    w.u16(f.delay);
    w.byte(Math.max(0, q.transparent));
    w.byte(0);
    w.byte(0x2c);
    w.u16(0);
    w.u16(0);
    w.u16(width);
    w.u16(height);
    w.byte(0x80 | (bitsN - 1));
    w.all(q.pal);
    for (let i = colors; i < 1 << bitsN; i++) w.all([0, 0, 0]);
    lzwEncode(w, q.idx, Math.max(2, bitsN));
  }
  w.byte(0x3b);
  return w.out();
}
