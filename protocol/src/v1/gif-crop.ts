// GIF 动态头像的裁剪 (#2129, 切点 ui.avatar.crop 的 core 用它): Web 在 Worker 里调; 每帧按取景方框面积平均缩到边长, 保留延时与循环; 超过上限先降边长, 再隔帧合并延时
import { gifDecode, countFrames } from "./gif-decode";
import { gifEncode, type GifFrame } from "./gif-encode";

// 换头像时的取景 (界面切点): 入参 { 源类型, 取景矩形, 边长 }, 结果头像图; core 是多帧 GIF 逐帧裁成方形动图 (gifCrop), 其余照旧画布裁静态图; 插件可改边长, 上限或整个换掉
export const POINT_AVATAR_CROP = "ui.avatar.crop";
export type GifCrop = { x: number; y: number; side: number };
export type GifCropOptions = { edge: number; maxBytes: number };

/** 头像动图的边长退路: 256 放不下依次试这些 */
export const GIF_AVATAR_EDGES = [256, 192, 128] as const;
const MAX_SKIP = 4;

/** 方框按面积平均缩到 edge x edge; 不透明度低于一半的像素当透明。 */
function sample(c: Uint8ClampedArray, W: number, H: number, crop: GifCrop, edge: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(edge * edge * 4);
  const k = crop.side / edge;
  for (let oy = 0; oy < edge; oy++) {
    const y0 = crop.y + oy * k;
    const y1 = y0 + k;
    const ya = Math.max(0, Math.floor(y0));
    const yb = Math.min(H, Math.max(ya + 1, Math.ceil(y1)));
    for (let ox = 0; ox < edge; ox++) {
      const x0 = crop.x + ox * k;
      const x1 = x0 + k;
      const xa = Math.max(0, Math.floor(x0));
      const xb = Math.min(W, Math.max(xa + 1, Math.ceil(x1)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let y = ya; y < yb; y++) {
        for (let x = xa; x < xb; x++) {
          const i = (y * W + x) * 4;
          const al = c[i + 3]!;
          n++;
          if (!al) continue;
          r += c[i]!;
          g += c[i + 1]!;
          b += c[i + 2]!;
          a++;
        }
      }
      const o = (oy * edge + ox) * 4;
      if (n && a * 2 >= n) {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
        out[o + 3] = 255;
      }
    }
  }
  return out;
}

/** 每 step 帧留一帧, 被并掉的帧延时加到留下的那帧上。 */
function thin(frames: GifFrame[], step: number): GifFrame[] {
  if (step <= 1) return frames;
  const out: GifFrame[] = [];
  for (let i = 0; i < frames.length; i += step) {
    let delay = 0;
    for (let j = i; j < Math.min(frames.length, i + step); j++) delay += frames[j]!.delay;
    out.push({ rgba: frames[i]!.rgba, delay });
  }
  return out;
}

/** 把取景框夹进画布, 边长至少 1。 */
export function clampCrop(c: GifCrop, width: number, height: number): GifCrop {
  const side = Math.max(1, Math.min(Math.round(c.side), width, height));
  return { side, x: Math.min(Math.max(0, Math.round(c.x)), width - side), y: Math.min(Math.max(0, Math.round(c.y)), height - side) };
}

/** 内存里最多留这么多帧 (256 边长一帧 256KB), 再多先隔帧合并 */
const KEEP_FRAMES = 120;

/** 裁出方形动图头像: 输出不超过 maxBytes, 先按 edge, 放不下降边长 (GIF_AVATAR_EDGES 里更小的), 再隔帧合并; 都不行抛错。 */
export function gifCrop(src: Uint8Array, crop: GifCrop, o: GifCropOptions): Uint8Array {
  const pre = Math.max(1, Math.ceil(countFrames(src) / KEEP_FRAMES));
  const kept: GifFrame[] = [];
  let seen = 0;
  let base = 0;
  const { loop } = gifDecode(src, (f, W, H) => {
    const c = clampCrop(crop, W, H);
    if (seen++ % pre === 0) kept.push({ rgba: sample(f.rgba, W, H, c, (base = Math.min(o.edge, c.side))), delay: f.delay });
    else kept[kept.length - 1]!.delay += f.delay;
  });
  const edges = [base, ...GIF_AVATAR_EDGES.filter((e) => e < base)];
  const scaled = new Map<number, GifFrame[]>([[base, kept]]);
  const at = (e: number) => scaled.get(e) ?? scaled.set(e, kept.map((f) => ({ rgba: sample(f.rgba, base, base, { x: 0, y: 0, side: base }, e), delay: f.delay }))).get(e)!;
  let smallest = Infinity;
  for (let step = 1; step <= MAX_SKIP; step *= 2) {
    if (step > 1 && kept.length < 2) break;
    for (const e of edges) {
      const out = gifEncode(thin(at(e), step), e, e, loop);
      if (out.length <= o.maxBytes) return out;
      smallest = Math.min(smallest, out.length);
    }
  }
  throw new Error(`动图压到最小仍有 ${Math.ceil(smallest / 1024)}KB, 超过 ${Math.floor(o.maxBytes / 1024)}KB, 换一张短一点的`);
}
