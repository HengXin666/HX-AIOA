// 生成 protocol/fixtures/gif-crop/cases.json (#2190): 跑协议的 gifCrop, 安卓 GifCropTest 读同一份样例逐字节对照
// 用法: node --import tsx tools/gen-gif-crop.ts   (源图 *.gif 与本脚本造的 d.gif 在同一目录; 协议的 GIF 编解码改了就重跑)
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gifCrop } from "../protocol/src/v1/gif-crop";
import { countFrames } from "../protocol/src/v1/gif-decode";
import { gifEncode, type GifFrame } from "../protocol/src/v1/gif-encode";

const DIR = join(import.meta.dirname, "../protocol/fixtures/gif-crop");

/** 多帧大图: 逼出降边长与隔帧 */
function longGif(): Uint8Array {
  const W = 180;
  const H = 150;
  const frames: GifFrame[] = [];
  for (let f = 0; f < 8; f++) {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        const bx = x >> 2;
        const by = y >> 2;
        rgba[o] = (bx * 23 + f * 31) & 255;
        rgba[o + 1] = (by * 37 + bx * 11) & 255;
        rgba[o + 2] = (bx * by * 7 + f * 13) & 255;
        rgba[o + 3] = (bx + by + f) % 9 ? 255 : 0;
      }
    frames.push({ rgba, delay: 4 + f });
  }
  return gifEncode(frames, W, H, 0);
}
writeFileSync(join(DIR, "d.gif"), longGif());

/** 平滑渐变: 缩小后更省, 逼出 128 边长那一档 */
function smoothGif(): Uint8Array {
  const S = 160;
  const frames: GifFrame[] = [];
  for (let f = 0; f < 2; f++) {
    const rgba = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const o = (y * S + x) * 4;
        rgba[o] = x + f * 40;
        rgba[o + 1] = y;
        rgba[o + 2] = (x + y) >> 1;
        rgba[o + 3] = 255;
      }
    frames.push({ rgba, delay: 10 });
  }
  return gifEncode(frames, S, S, 0);
}
writeFileSync(join(DIR, "e.gif"), smoothGif());

type Case = { name: string; src: string; crop: { x: number; y: number; side: number }; edge: number; maxBytes: number };
const CASES: Case[] = [
  { name: "处置与透明, 缩小", src: "a.gif", crop: { x: 4.4, y: 2.5, side: 33.6 }, edge: 24, maxBytes: 1 << 20 },
  { name: "放大取景 (边长不超过框)", src: "a.gif", crop: { x: -3, y: 10, side: 60 }, edge: 256, maxBytes: 1 << 20 },
  { name: "超过 256 色走中位切分", src: "b.gif", crop: { x: 10, y: 0, side: 60 }, edge: 40, maxBytes: 1 << 20 },
  { name: "隔行单帧", src: "c.gif", crop: { x: 3, y: 1, side: 25 }, edge: 16, maxBytes: 1 << 20 },
  { name: "降到 128 边长", src: "e.gif", crop: { x: 0, y: 0, side: 160 }, edge: 256, maxBytes: 16000 },
  { name: "隔帧合并延时", src: "d.gif", crop: { x: 20, y: 0, side: 150 }, edge: 256, maxBytes: 50000 },
  { name: "放不下报错", src: "d.gif", crop: { x: 20, y: 0, side: 150 }, edge: 256, maxBytes: 20000 },
];

const out = CASES.map((c) => {
  const src = new Uint8Array(readFileSync(join(DIR, c.src)));
  try {
    const gif = gifCrop(src, c.crop, { edge: c.edge, maxBytes: c.maxBytes });
    return { ...c, frames: countFrames(src), out: { size: gif.length, frames: countFrames(gif), sha256: createHash("sha256").update(gif).digest("hex") } };
  } catch (e) {
    return { ...c, frames: countFrames(src), error: (e as Error).message };
  }
});
writeFileSync(join(DIR, "cases.json"), JSON.stringify({ about: "tools/gen-gif-crop.ts 生成, 勿手改", cases: out }, null, 2) + "\n");
console.log(out.map((c) => `${c.name}: ${"out" in c ? JSON.stringify(c.out) : c.error}`).join("\n"));
