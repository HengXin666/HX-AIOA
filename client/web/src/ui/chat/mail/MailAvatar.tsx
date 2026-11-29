import { PATH_MAIL_ICON, siteOf } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { accessToken, fill } from "../../../core/auth";

// 发件方网站图标 (对照安卓 MailIcons / MailAvatar): 服务端按主域名代理, 这里按站点在内存里记一份 (没有图标的也记, 不反复请求)
const cache = new Map<string, Promise<string | null>>();

function iconOf(site: string): Promise<string | null> {
  let p = cache.get(site);
  if (!p) {
    p = (async () => {
      const token = await accessToken();
      const res = await fetch(fill(PATH_MAIL_ICON, site), { headers: token ? { authorization: `Bearer ${token}` } : {} }).catch(() => null);
      if (!res?.ok) return null;
      return URL.createObjectURL(await res.blob());
    })();
    cache.set(site, p);
  }
  return p;
}

// 首字母头像的底色, 按名字散列, 同一个发件人每次一样 (与安卓同一组颜色)
const LETTER = ["#2F6BFF", "#7C3AED", "#0EA5E9", "#10A37F", "#EA580C", "#E11D48", "#64748B"];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);
const SIZE = { sm: "size-9 text-sm", md: "size-10 text-base" } as const;

/** 圆形头像: 有网站图标用图标 (白底细边), 没有用首字母。 */
export function MailAvatar({ addr, label, size = "md" }: { addr: string; label: string; size?: keyof typeof SIZE }) {
  const site = siteOf(addr);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (site) void iconOf(site).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [site]);
  if (url)
    return (
      <span className={`${SIZE[size]} grid shrink-0 place-items-center rounded-full border border-border bg-white`}>
        <img src={url} alt="" className="size-[62%] object-contain" />
      </span>
    );
  const ch = [...label.trim()].find((c) => /[\p{L}\p{N}]/u.test(c))?.toUpperCase() ?? "?";
  return (
    <span className={`${SIZE[size]} grid shrink-0 place-items-center rounded-full font-semibold text-white`} style={{ background: LETTER[Math.abs(hash(label)) % LETTER.length] }}>
      {ch}
    </span>
  );
}
