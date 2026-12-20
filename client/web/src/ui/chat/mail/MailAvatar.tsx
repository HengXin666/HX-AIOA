import { MAIL_SOURCE_PREFIX, PATH_MAIL_ICON, senderLook, siteOf } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { accessToken, fill } from "../../../core/auth";
import { KitAvatar, lookFace } from "../../kit";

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

const SIZE = { sm: 36, md: 40 } as const;
const MAIL_TYPE = "email";

/** 圆形头像: 有网站图标用图标 (白底细边), 认得品牌画品牌, 其余画邮件图形 (#859, 切点 ui.sender.face); 邮件不套二次元头像 (#757), 不写首字母。 */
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
      <span style={{ width: SIZE[size], height: SIZE[size] }} className="grid shrink-0 place-items-center rounded-full border border-border bg-white">
        <img src={url} alt={label} className="size-[62%] object-contain" />
      </span>
    );
  return <KitAvatar face={lookFace(senderLook({ sid: MAIL_SOURCE_PREFIX + (site ?? ""), type: MAIL_TYPE }), label)} name={label} size={SIZE[size]} />;
}
