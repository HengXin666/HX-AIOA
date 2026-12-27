// GIF 解码 (#2129): 纯 TS 无依赖, 两端共用; LZW 解出索引, 按处置方式 (1 留, 2 清成透明, 3 退回上一帧) 合成整画布
import type { GifFrame, GifInfo } from "./gif-encode";

/** 解码的安全上限: 画布像素与 (帧数 x 画布像素) */
const MAX_CANVAS_PX = 4096 * 4096;
const MAX_DECODE_PX = 400_000_000;
const MAX_FRAMES = 1000;

export const isGif = (b: Uint8Array): boolean => b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38;

class Reader {
  p = 0;
  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  u8(): number {
    if (this.p >= this.b.length) throw new Error("GIF 数据不完整");
    return this.b[this.p++]!;
  }
  u16(): number {
    const lo = this.u8();
    return lo | (this.u8() << 8);
  }
  bytes(n: number): Uint8Array {
    if (this.p + n > this.b.length) throw new Error("GIF 数据不完整");
    const out = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return out;
  }
  blocks(): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let n = this.u8(); n; n = this.u8()) {
      const part = this.bytes(n);
      parts.push(part);
      total += n;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const part of parts) {
      out.set(part, o);
      o += part.length;
    }
    return out;
  }
  skipBlocks(): void {
    for (let n = this.u8(); n; n = this.u8()) this.p += n;
  }
}

function lzwDecode(data: Uint8Array, minSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minSize;
  const eoi = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) {
    suffix[i] = i;
    first[i] = i;
  }
  let size = minSize + 1;
  let next = eoi + 1;
  let prev = -1;
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (let i = 0; i < data.length && o < count; ) {
    while (bits < size && i < data.length) {
      acc |= data[i++]! << bits;
      bits += 8;
    }
    if (bits < size) break;
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minSize + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    let sp = 0;
    let cur = code;
    if (code >= next) {
      if (prev < 0) break;
      stack[sp++] = first[prev]!;
      cur = prev;
    }
    while (cur >= clear) {
      stack[sp++] = suffix[cur]!;
      cur = prefix[cur]!;
    }
    stack[sp++] = cur;
    while (sp && o < count) out[o++] = stack[--sp]!;
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev;
      suffix[next] = cur;
      first[next] = first[prev]!;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    prev = code;
  }
  return out;
}

function deinterlace(px: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(px.length);
  let row = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) {
    for (let y = start; y < h; y += step) out.set(px.subarray(row * w, row * w + w), y * w), row++;
  }
  return out;
}

/** 逐帧解出合成后的整画布 (RGBA), 每帧回调一次; 返回画布尺寸与循环次数。 */
export function gifDecode(src: Uint8Array, onFrame: (f: GifFrame, w: number, h: number) => void): { width: number; height: number; loop: number; frames: number } {
  if (!isGif(src)) throw new Error("不是 GIF 图片");
  const r = new Reader(src);
  r.p = 6;
  const width = r.u16();
  const height = r.u16();
  if (!width || !height || width * height > MAX_CANVAS_PX) throw new Error("GIF 尺寸太大");
  const packed = r.u8();
  r.u8();
  r.u8();
  const gct = packed & 0x80 ? r.bytes(3 * (1 << ((packed & 7) + 1))) : null;
  const canvas = new Uint8ClampedArray(width * height * 4);
  let saved: Uint8ClampedArray | null = null;
  let loop = 0;
  let frames = 0;
  let gce = { disposal: 0, transparent: -1, delay: 0 };
  let pending: { disposal: number; x: number; y: number; w: number; h: number } | null = null;
  for (;;) {
    const t = r.p < src.length ? r.u8() : 0x3b;
    if (t === 0x3b) break;
    if (t === 0x21) {
      const label = r.u8();
      if (label === 0xf9) {
        const body = r.blocks();
        gce = { disposal: (body[0]! >> 2) & 7, transparent: body[0]! & 1 ? body[3]! : -1, delay: body[1]! | (body[2]! << 8) };
      } else if (label === 0xff) {
        const id = r.blocks();
        const tag = String.fromCharCode(...id.subarray(0, 11));
        if ((tag === "NETSCAPE2.0" || tag === "ANIMEXTS1.0") && id.length >= 14) loop = id[12]! | (id[13]! << 8);
      } else r.skipBlocks();
      continue;
    }
    if (t !== 0x2c) throw new Error("GIF 数据损坏");
    if (++frames > MAX_FRAMES || frames * width * height > MAX_DECODE_PX) throw new Error("GIF 帧数太多");
    const x = r.u16();
    const y = r.u16();
    const w = r.u16();
    const h = r.u16();
    const ip = r.u8();
    const lct = ip & 0x80 ? r.bytes(3 * (1 << ((ip & 7) + 1))) : null;
    const minSize = r.u8();
    if (minSize < 2 || minSize > 11) throw new Error("GIF 数据损坏");
    let px = lzwDecode(r.blocks(), minSize, w * h);
    if (ip & 0x40) px = deinterlace(px, w, h);
    const pal = lct ?? gct;
    if (!pal) throw new Error("GIF 缺调色板");
    if (pending) {
      if (pending.disposal === 2) clearRect(canvas, width, height, pending);
      else if (pending.disposal === 3 && saved) canvas.set(saved);
    }
    if (gce.disposal === 3) saved = canvas.slice();
    const tr = gce.transparent;
    for (let j = 0; j < h; j++) {
      const cy = y + j;
      if (cy >= height) break;
      for (let i = 0; i < w; i++) {
        const cx = x + i;
        if (cx >= width) break;
        const k = px[j * w + i]!;
        if (k === tr || k * 3 + 2 >= pal.length) continue;
        const o = (cy * width + cx) * 4;
        canvas[o] = pal[k * 3]!;
        canvas[o + 1] = pal[k * 3 + 1]!;
        canvas[o + 2] = pal[k * 3 + 2]!;
        canvas[o + 3] = 255;
      }
    }
    onFrame({ rgba: canvas, delay: gce.delay }, width, height);
    pending = { disposal: gce.disposal, x, y, w, h };
    gce = { disposal: 0, transparent: -1, delay: 0 };
  }
  if (!frames) throw new Error("GIF 里没有图像");
  return { width, height, loop, frames };
}

function clearRect(c: Uint8ClampedArray, W: number, H: number, r: { x: number; y: number; w: number; h: number }): void {
  for (let y = r.y; y < Math.min(H, r.y + r.h); y++) c.fill(0, (y * W + r.x) * 4, (y * W + Math.min(W, r.x + r.w)) * 4);
}

/** 解出每帧合成后的整画布 (复制一份)。 */
export function gifFrames(src: Uint8Array): { width: number; height: number; loop: number; frames: GifFrame[] } {
  const frames: GifFrame[] = [];
  const d = gifDecode(src, (f) => frames.push({ rgba: f.rgba.slice(), delay: f.delay }));
  return { width: d.width, height: d.height, loop: d.loop, frames };
}

export function gifInfo(src: Uint8Array): GifInfo {
  const d = gifDecode(src, () => {});
  return { width: d.width, height: d.height, frames: d.frames };
}

/** 只扫结构数帧, 不解 LZW (定抽帧步长用)。 */
export function countFrames(src: Uint8Array): number {
  if (!isGif(src)) return 0;
  const r = new Reader(src);
  r.p = 10;
  const packed = r.u8();
  r.p = 13 + (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0);
  let n = 0;
  while (r.p < src.length) {
    const t = r.u8();
    if (t === 0x3b) break;
    if (t === 0x21) {
      r.u8();
      r.skipBlocks();
    } else if (t === 0x2c) {
      r.p += 8;
      const ip = r.u8();
      if (ip & 0x80) r.p += 3 * (1 << ((ip & 7) + 1));
      r.u8();
      r.skipBlocks();
      n++;
    } else break;
  }
  return n;
}
