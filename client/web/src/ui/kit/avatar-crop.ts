import { MAX_AVATAR_GIF_BYTES, countFrames, type GifCrop } from "@hx-aioa/protocol";
import type { GifCropDone, GifCropJob } from "./gif-crop.worker";

// 切点 ui.avatar.crop 的 core (#2129, 与 avatar.tsx 的 ui.avatar.fallback 同法挂 data-point): 多帧 GIF 在 Worker 里逐帧裁成方形动图; 别的图返回 null, 由裁剪弹窗照旧画布裁静态图
export type CropArea = { x: number; y: number; width: number; height: number };

/** 读出帧数; 不是 GIF 为 0。 */
export async function gifFrameCount(src: Blob): Promise<number> {
  if (src.type !== "image/gif") return 0;
  return countFrames(new Uint8Array(await src.arrayBuffer()));
}

function runJob(job: GifCropJob): Promise<ArrayBuffer> {
  const w = new Worker(new URL("./gif-crop.worker.ts", import.meta.url), { type: "module" });
  return new Promise<ArrayBuffer>((ok, fail) => {
    w.onmessage = (e: MessageEvent<GifCropDone>) => (e.data.ok ? ok(e.data.gif) : fail(new Error(e.data.error)));
    w.onerror = (e) => fail(new Error(e.message || "动图处理失败"));
    w.postMessage(job, [job.src]);
  }).finally(() => w.terminate());
}

export async function avatarCropCore(src: Blob, area: CropArea, edge: number, motion: boolean): Promise<Blob | null> {
  if (!motion) return null;
  const crop: GifCrop = { x: area.x, y: area.y, side: Math.min(area.width, area.height) };
  const gif = await runJob({ src: await src.arrayBuffer(), crop, edge, maxBytes: MAX_AVATAR_GIF_BYTES });
  return new Blob([gif], { type: "image/gif" });
}
