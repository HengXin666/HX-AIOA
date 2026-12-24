import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { LayoutGrid, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { kitToast } from "./kit/feedback";
import { useChats, useUser } from "../app/hooks";
import { href, link } from "../app/router";
import { chats, titleOf } from "../core/chats";
import { searchMessages } from "../core/msg-search";
import { useNavIcons } from "../core/home-tabs";
import { runCommand, useContrib, type ContribItem } from "../core/plugin-ext";
import { spaceIcon, useSpaces } from "../core/spaces";
import { NAV, useResNav } from "./shell/nav";
import { NavIcon } from "./shell/NavIcon";
import { KitAvatar } from "./kit";

// Ctrl+K: 搜会话, 消息 (本地已加载的, #416), 跳页面与插件空间; 页面表与侧栏同一份 (NAV), 懒加载, 首屏不带 cmdk
export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { version } = useChats();
  const [q, setQ] = useState("");
  const hits = useMemo(
    () => (open ? searchMessages(chats.ordered().map((c) => ({ channel: c.channel, items: chats.thread(c.channel)?.items ?? [] })), q) : []),
    // version 变了说明有新消息或新加载的页
    [open, q, version],
  );
  const owner = useUser()?.role === "owner";
  const resNav = useResNav();
  const icons = useNavIcons();
  const { list: spaces } = useSpaces();
  // 插件命令 (commands 扩展点): 没写 run 的是安卓手写页面的命令, Web 不列
  const commands = useContrib("commands").filter((c) => c.run);
  const exec = (c: ContribItem) => {
    onOpenChange(false);
    runCommand(c).then(
      (msg) => kitToast.success(`${c.title}: ${msg}`),
      (e: unknown) => kitToast.error(`${c.title} 失败: ${e instanceof Error ? e.message : String(e)}`),
    );
  };
  const go = (to: string) => {
    onOpenChange(false);
    location.hash = to;
  };
  const pages = NAV.flatMap((n) => [
    { key: n.area, label: n.label, to: link(n.area), id: n.id, icon: n.icon },
    ...(n.area === "res" ? resNav : (n.subs ?? []))
      .filter((s) => !s.owner || owner)
      .filter((s) => s.path.length > 0)
      .map((s) => ({ key: `${n.area}/${s.path.join("/")}`, label: `${n.label} · ${s.label}`, to: link(n.area, ...s.path), id: s.id, icon: s.icon })),
  ]);
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="命令面板" description="搜会话与消息, 跳页面, 跑插件命令">
      <CommandInput placeholder="搜会话, 消息, 页面或插件空间" value={q} onValueChange={setQ} />
      <CommandList>
        <CommandEmpty>没有匹配的结果</CommandEmpty>
        <CommandGroup heading="会话">
          {chats.ordered().map((c) => (
            <CommandItem key={c.channel} value={`chat ${titleOf(c)} ${c.channel}`} onSelect={() => go(href({ name: "chat", channel: c.channel }))}>
              <KitAvatar face={{ kind: "chat", channel: c.channel, photo: c.avatar }} name={titleOf(c)} size="sm" />
              {titleOf(c)}
            </CommandItem>
          ))}
        </CommandGroup>
        {hits.length > 0 && (
          <CommandGroup heading="消息">
            {hits.map((h) => {
              const c = chats.meta(h.channel);
              return (
                <CommandItem key={`${h.channel}:${h.seq}`} value={`msg ${q} ${h.channel} ${h.seq}`} onSelect={() => go(link("chat", h.channel, String(h.seq)))}>
                  <KitAvatar face={{ kind: "chat", channel: h.channel, photo: c?.avatar }} name={c ? titleOf(c) : h.channel} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{h.snippet}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{`${c ? titleOf(c) : h.channel} · ${h.from}`}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        <CommandGroup heading="页面">
          {pages.map((p) => (
            <CommandItem key={p.key} value={`page ${p.label}`} onSelect={() => go(p.to)}>
              <NavIcon icon={icons[p.id]} fallback={p.icon} />
              {p.label}
            </CommandItem>
          ))}
        </CommandGroup>
        {commands.length > 0 && (
          <CommandGroup heading="插件命令">
            {commands.map((c) => (
              <CommandItem key={c.id} value={`cmd ${c.title} ${c.plugin}`} onSelect={() => exec(c)}>
                <NavIcon icon={c.icon} fallback={Zap} />
                {c.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {spaces.length > 0 && (
          <CommandGroup heading="插件空间">
            {spaces.map((s) => (
              <CommandItem key={s.id} value={`space ${s.title} ${s.id}`} onSelect={() => go(link("plugins", s.id))}>
                <NavIcon icon={spaceIcon(s)} fallback={LayoutGrid} />
                {s.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
