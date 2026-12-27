import { PATH_AVATAR, countFrames } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { accessToken, fill } from "./auth";

/** 一张头像的本地地址: src 是原图; 动图 (GIF, #2129) 另有首帧 still, 列表画它, 资料卡与大图才画 src 让它动。 */
export type AvatarImage = { src: string; still: string | null };

// 头像接口要带凭证, <img> 带不了请求头: 取一次转成 blob 地址; 头像 id 不变内容就不变, 进程内永久缓存
const cache = new Map<string, Promise<AvatarImage | null>>();

/** GIF 的首帧: createImageBitmap 只解第一帧, 画到画布转 PNG; 解不出 (坏图, 老浏览器) 当静态图画原图。 */
async function firstFrame(blob: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0);
    bmp.close();
    return URL.createObjectURL(await canvas.convertToBlob({ type: "image/png" }));
  } catch {
    return null;
  }
}

function load(id: string): Promise<AvatarImage | null> {
  let p = cache.get(id);
  if (!p) {
    p = (async () => {
      const token = await accessToken();
      if (!token) return null;
      const res = await fetch(fill(PATH_AVATAR, id), { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
      if (!res?.ok) return null;
      const blob = await res.blob();
      // 只扫结构数帧 (不解码), 单帧 GIF 当静态图
      const moving = blob.type === "image/gif" && countFrames(new Uint8Array(await blob.arrayBuffer())) > 1;
      return { src: URL.createObjectURL(blob), still: moving ? await firstFrame(blob) : null };
    })();
    cache.set(id, p);
  }
  return p;
}

export function useAvatarImage(id: string | undefined): AvatarImage | null {
  const [img, setImg] = useState<AvatarImage | null>(null);
  useEffect(() => {
    let live = true;
    setImg(null);
    if (id) void load(id).then((v) => live && setImg(v));
    return () => {
      live = false;
    };
  }, [id]);
  return img;
}

/** 原图地址 (看大图, 动图照样动)。 */
export const useAvatar = (id: string | undefined): string | null => useAvatarImage(id)?.src ?? null;
