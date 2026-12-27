import { isCloudMediaHubUrl, parseCloudMediaProxyUrl } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { accessToken, authChanged } from "./auth";
import { directMedia } from "./ca-direct";

// Hub 代理的附件 (云 Agent 消息 media 里以 "/" 开头的地址) 要带凭证, <img> 带不上: 取成 blob 地址;
// 进程内只留最近几十个, 退出登录清空
const KEEP = 40;
// 代理回 404 (云端还没有附件接口或没有这个文件) 时与没给地址同样的说法
export const MEDIA_GONE = "云端暂未提供下载";
const cache = new Map<string, Promise<string | null>>();

function drop(url: string) {
  const p = cache.get(url);
  cache.delete(url);
  void p?.then((b) => b && URL.revokeObjectURL(b));
}

export function hubBlob(url: string): Promise<string | null> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      // 主人自己的网关附件直取 (#1737 P3), 取不到路由或连不上才走 Hub 代理
      const at = parseCloudMediaProxyUrl(url);
      const direct = at ? await directMedia(at.gateway, at.accountId, at.ref).catch(() => null) : null;
      if (direct) return URL.createObjectURL(direct);
      if (direct === false) return null;
      const token = await accessToken();
      if (!token) return null;
      const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
      return res?.ok ? URL.createObjectURL(await res.blob()) : null;
    })();
    cache.set(url, p);
    void p.then((b) => !b && cache.get(url) === p && cache.delete(url));
    while (cache.size > KEEP) drop(cache.keys().next().value as string);
  }
  return p;
}

/** 地址是 Hub 代理时取成 blob (取到前为 null, 取不到为 false, 如云端 404); 别的地址原样用。 */
export function useMediaSrc(url: string | undefined): string | null | false {
  const hub = url && isCloudMediaHubUrl(url) ? url : null;
  const [src, setSrc] = useState<string | null | false>(hub ? null : (url ?? null));
  useEffect(() => {
    let live = true;
    setSrc(hub ? null : (url ?? null));
    if (hub) void hubBlob(hub).then((b) => live && setSrc(b ?? false));
    return () => {
      live = false;
    };
  }, [url, hub]);
  return src;
}

/** 新标签页打开 Hub 代理的附件: 先同步开空白页 (点击当下才不会被拦), 取到 blob 再导过去。 */
export async function openHubMedia(url: string): Promise<void> {
  const w = window.open("about:blank", "_blank");
  if (w) w.opener = null;
  const blob = await hubBlob(url);
  if (!blob) {
    w?.close();
    throw new Error(MEDIA_GONE);
  }
  if (w) w.location.href = blob;
}

authChanged.on((u) => {
  if (!u) for (const k of [...cache.keys()]) drop(k);
});
