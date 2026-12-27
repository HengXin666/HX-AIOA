import assert from "node:assert/strict";
import { test } from "node:test";
import { AVATAR_EDGE, MAX_AVATAR_BYTES, MAX_AVATAR_GIF_BYTES, gifCrop, gifEncode, gifFrames, gifInfo, type GifFrame } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import type { Principal, ReqCtx } from "../src/core";
import { chatCore, ownerWho } from "./chat-core";

// GIF 动态头像 + 裁剪 (#2129): 协议 gifCrop 保留帧, 延时, 透明; 服务端按动图上限收, 认魔数

const W = 300;
const H = 200;

/** 样图: 左上 60x60 透明, 其余是随帧平移的渐变 (远超 256 色, 走量化); 右下角一个随帧变色的纯色块 */
function sample(frames: number): Uint8Array {
  const out: GifFrame[] = [];
  for (let f = 0; f < frames; f++) {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (x < 60 && y < 60) continue;
        const block = x >= 240 && y >= 140;
        rgba[o] = block ? (f * 40) % 256 : (x + f * 7) % 256;
        rgba[o + 1] = block ? 0 : (y * 2) % 256;
        rgba[o + 2] = block ? 255 : (x * y) % 256;
        rgba[o + 3] = 255;
      }
    }
    out.push({ rgba, delay: 5 + f });
  }
  return gifEncode(out, W, H, 0);
}

const px = (f: GifFrame, side: number, x: number, y: number) => [...f.rgba.subarray((y * side + x) * 4, (y * side + x) * 4 + 4)];

test("gifCrop: 方形取景裁出的动图帧数, 延时, 循环不变, 透明与纯色块落在对应位置", () => {
  const src = sample(6);
  assert.deepEqual(gifInfo(src), { width: W, height: H, frames: 6 });
  const out = gifCrop(src, { x: 0, y: 0, side: 200 }, { edge: 100, maxBytes: MAX_AVATAR_GIF_BYTES });
  const d = gifFrames(out);
  assert.deepEqual([d.width, d.height, d.frames.length], [100, 100, 6]);
  assert.deepEqual(
    d.frames.map((f) => f.delay),
    [5, 6, 7, 8, 9, 10],
  );
  assert.equal(px(d.frames[0]!, 100, 5, 5)[3], 0, "左上透明区仍透明");
  assert.equal(px(d.frames[0]!, 100, 50, 50)[3], 255);
});

test("gifCrop: 取景框越界夹回画布; 放不下时降边长或隔帧, 总时长不变", () => {
  const src = sample(4);
  const d = gifFrames(gifCrop(src, { x: 250, y: 50, side: 999 }, { edge: AVATAR_EDGE, maxBytes: MAX_AVATAR_GIF_BYTES }));
  assert.equal(d.width, 200, "边长夹到画布短边, 不放大");
  const block = px(d.frames[2]!, 200, 190, 190);
  assert.ok(block[1]! < 16 && block[2]! > 240 && block[3] === 255, `右下纯色块还在: ${block}`);
  const big = gifCrop(src, { x: 0, y: 0, side: 200 }, { edge: 200, maxBytes: MAX_AVATAR_GIF_BYTES }).length;
  const s = gifFrames(gifCrop(src, { x: 0, y: 0, side: 200 }, { edge: 200, maxBytes: Math.floor(big * 0.6) }));
  assert.ok(s.width < 200 || s.frames.length < 4, "降边长或隔帧");
  assert.equal(
    s.frames.reduce((n, f) => n + f.delay, 0),
    5 + 6 + 7 + 8,
  );
  assert.throws(() => gifCrop(src, { x: 0, y: 0, side: 200 }, { edge: 200, maxBytes: 100 }), /超过/);
});

async function put(who: Principal, mime: string, body: Uint8Array) {
  const t = chatCore(["u_a"]);
  const url = new URL("https://aioa.test/api/v1/avatars");
  const r = CHAT_ROUTES.find((x) => x.method === "PUT" && x.re.test(url.pathname))!;
  const req = new Request(url, { method: "PUT", headers: { "content-type": mime }, body });
  const res = await r.handler({ req, url, params: [], who, core: t.core } as unknown as ReqCtx);
  const json = (await res.json()) as { id?: string; error?: string };
  return { status: res.status, json, stored: json.id ? t.core.chats.avatar(json.id) : null };
}

test("PUT /avatars: GIF 走动图上限原样存且仍是多帧; 魔数不对拒; 静态图照旧 64KB", async () => {
  const src = gifCrop(sample(8), { x: 50, y: 0, side: 200 }, { edge: 200, maxBytes: MAX_AVATAR_GIF_BYTES });
  assert.ok(src.length > MAX_AVATAR_BYTES, `样图 ${src.length} 比静态头像上限大`);
  const ok = await put(ownerWho, "image/gif", src);
  assert.equal(ok.status, 200);
  assert.equal(ok.stored?.mime, "image/gif");
  assert.equal(gifFrames(new Uint8Array(ok.stored!.data as ArrayBuffer)).frames.length, 8);
  assert.equal((await put(ownerWho, "image/gif", new Uint8Array([1, 2, 3, 4, 5, 6, 7]))).status, 400, "魔数不对");
  assert.equal((await put(ownerWho, "image/png", src)).status, 400, "非 GIF 仍按 64KB");
  assert.equal((await put(ownerWho, "image/gif", new Uint8Array(MAX_AVATAR_GIF_BYTES + 1).fill(0x47))).status, 400, "超过动图上限");
});
