// 发现指纹 (#2273 设计第 2.4 节): 锚定窗口取锚定行加上下各 2 行非平凡行, fp = sha256(path, side, 规范化窗口) 前 24 位
import type { CrSide } from "./codereview";

export const CR_FP_LEN = 24;
export const CR_TRACK_MIN = 4;
export const CR_WINDOW_SPAN = 2;
// 窗口里锚定行的前缀, 重锚时据它找回锚定行在窗口里的位置
export const CR_WINDOW_MARK = "> ";
const TRIVIAL_RE = /^[\s{}()[\];,]*$/;
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** 同步 sha256 (协议是纯函数, 闸门在请求里同步算指纹), 回十六进制。 */
export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const len = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(len);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 4, msg.length * 8);
  view.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      w[i] = (w[i - 16]! + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7]! + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, k] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const t1 = (k! + (rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)) + ((e! & f!) ^ (~e! & g!)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)) + ((a! & b!) ^ (a! & c!) ^ (b! & c!))) >>> 0;
      [k, g, f, e, d, c, b, a] = [g, f, e, (d! + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => (h[i] = (h[i]! + x!) >>> 0));
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

/** 只含括号, 分号, 逗号, 空白或空行的行 (`}` `);` 一类) 不算锚点, 也不进窗口。 */
export const crTrivial = (line: string) => TRIVIAL_RE.test(line);

const norm = (line: string) => line.trim().replace(/\s+/g, " ");

/** 锚定窗口: lines 是同一侧按顺序的行, at 是锚定行的下标; 上下各取 CR_WINDOW_SPAN 行非平凡行, 空白折叠。 */
export function crWindow(lines: readonly string[], at: number): string {
  const up: string[] = [];
  const down: string[] = [];
  for (let i = at - 1; i >= 0 && up.length < CR_WINDOW_SPAN; i--) if (!crTrivial(lines[i]!)) up.unshift(norm(lines[i]!));
  for (let i = at + 1; i < lines.length && down.length < CR_WINDOW_SPAN; i++) if (!crTrivial(lines[i]!)) down.push(norm(lines[i]!));
  return [...up, `${CR_WINDOW_MARK}${norm(lines[at] ?? "")}`, ...down].join("\n");
}

export const crFp = (path: string, side: CrSide, window: string) => sha256Hex(`${path}\n${side}\n${window}`).slice(0, CR_FP_LEN);

/** 跟踪号: fp 前 4 位, 同一 PR 撞了再加长。 */
export function crTrack(fp: string, taken: ReadonlySet<string>): string {
  for (let n = CR_TRACK_MIN; n < fp.length; n++) if (!taken.has(fp.slice(0, n))) return fp.slice(0, n);
  return fp;
}

/** 窗口在一份文本里出现的位置 (按同样规范化的非平凡行比对); 回锚定行的 1 起行号, 找不到或不止一处回 null。 */
export function crFindWindow(text: string, window: string): number | null {
  const want = window.split("\n");
  const at = Math.max(0, want.findIndex((w) => w.startsWith(CR_WINDOW_MARK)));
  const bare = want.map((w) => (w.startsWith(CR_WINDOW_MARK) ? w.slice(CR_WINDOW_MARK.length) : w));
  const keep = text.split("\n").flatMap((l, i) => (crTrivial(l) ? [] : [{ l: norm(l), i }]));
  const hits: number[] = [];
  for (let s = 0; s + bare.length <= keep.length; s++) if (bare.every((w, j) => keep[s + j]!.l === w)) hits.push(s);
  return hits.length === 1 ? keep[hits[0]! + at]!.i + 1 : null;
}
