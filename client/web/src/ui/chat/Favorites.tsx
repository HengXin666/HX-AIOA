import type { Favorite } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import { NavLink } from "../../app/nav-link";
import { link as hrefTo } from "../../app/router";
import { groupOf, textOf, type Message } from "../../core/chats";
import { link } from "../../core/link";
import { favorites, unfavorite } from "../../core/msg-actions";
import { shortTime } from "../ChatList";
import { KitLoading, KitOverlay } from "../kit";
import { MessageText } from "./MessageText";

// 收藏 (对照安卓 ch-fav): 按引用存, 点一条回原群定位; 别的设备改了收到 chat_sync 再拉; channel 给了只列这个会话的 (群资料里的入口)
export default function Favorites({ channel, onClose }: { channel?: string; onClose: () => void }) {
  const [all, setItems] = useState<Favorite[] | null>(null);
  const items = channel ? (all?.filter((f) => groupOf(f.ev) === channel) ?? null) : all;
  useEffect(() => {
    const load = () =>
      void favorites()
        .then(setItems)
        .catch((e: Error) => kitToast.error(e.message));
    load();
    return link.frames.on((f) => f.t === "chat_sync" && f.topic === "favorites" && load());
  }, []);

  // 原消息还在才是链接 (左键先关抽屉, 中键新标签页); 不在了只读
  const hrefOf = (f: Favorite): string | undefined => {
    const g = groupOf(f.ev);
    return g && !f.gone ? hrefTo("chat", g, String(f.seq)) : undefined;
  };
  const remove = (seq: number) => {
    setItems((old) => old?.filter((x) => x.seq !== seq) ?? null);
    void unfavorite(seq).catch((e: Error) => kitToast.error(e.message));
  };

  return (
    <KitOverlay
      open
      onClose={onClose}
      kind="drawer"
      size="sm"
      title={channel ? "本会话的收藏" : "收藏"}
      description={items ? `${items.length} 条` : <KitLoading inline label="正在读取收藏" />}
    >
      <ul className="-mx-2">
        {items?.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">还没有收藏</li>}
        {items?.map((f) => (
          <li key={f.seq} className="group flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-muted">
            {/* 正文与群消息同一套画法 (#1991, 同安卓 FavoritesPage 的 MarkdownText): 外链胶囊, @, 议题引用; 定位在下面那行, 免得链接套链接 */}
            <div className={`${FAV_BODY} ${f.gone ? "opacity-60" : ""}`}>
              <div className="line-clamp-3 text-sm break-words text-foreground" data-fav-text="">
                {f.ev.kind === "metric" ? f.ev.source.name : <MessageText text={textOf(f.ev as Message)} />}
              </div>
              <FavMeta href={hrefOf(f)} onNav={onClose}>
                {f.ev.source.name} · {shortTime(f.ev.ts)}
                {f.gone ? " · 原消息已不在" : ""}
              </FavMeta>
            </div>
            <Button size="icon-xs" variant="ghost" aria-label="取消收藏" onClick={() => remove(f.seq)}>
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
    </KitOverlay>
  );
}

const FAV_BODY = "min-w-0 flex-1 text-left";

/** 来源与时间: 原消息还在是回原群定位的站内链接, 不在了只读 */
function FavMeta({ href, onNav, children }: { href?: string; onNav: () => void; children: ReactNode }) {
  const cls = "block text-xs text-muted-foreground";
  return href ? (
    <NavLink href={href} onNav={onNav} className={`${cls} hover:text-foreground hover:underline`} title="定位到原消息">
      {children}
    </NavLink>
  ) : (
    <p className={cls}>{children}</p>
  );
}
