import { gifCrop, type GifCrop } from "@hx-aioa/protocol";

// 动图逐帧裁剪放 Worker (#2129): 几十帧的解码与量化要几百毫秒到几秒, 不卡住裁剪弹窗
export type GifCropJob = { src: ArrayBuffer; crop: GifCrop; edge: number; maxBytes: number };
export type GifCropDone = { ok: true; gif: ArrayBuffer } | { ok: false; error: string };

self.onmessage = (e: MessageEvent<GifCropJob>) => {
  const { src, crop, edge, maxBytes } = e.data;
  try {
    const out = gifCrop(new Uint8Array(src), crop, { edge, maxBytes });
    const gif = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
    (self as unknown as Worker).postMessage({ ok: true, gif } satisfies GifCropDone, [gif]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies GifCropDone);
  }
};
