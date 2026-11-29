import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { LayoutGrid, Zap } from "lucide-react";
import { toast } from "sonner";
import { useChats, useUser } from "../app/hooks";
import { href, link } from "../app/router";
import { chats, titleOf } from "../core/chats";
import { useNavIcons } from "../core/home-tabs";
import { runCommand, useContrib, type ContribItem } from "../core/plugin-ext";
import { spaceIcon, useSpaces } from "../core/spaces";
import { NAV } from "./shell/nav";
import { NavIcon } from "./shell/NavIcon";
import { UserAvatar } from "./UserAvatar";

// Ctrl+K: 搜会话, 跳页面与插件空间; 页面表与侧栏同一份 (NAV), 懒加载, 首屏不带 cmdk
export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  useChats();
  const owner = useUser()?.role === "owner";
  const icons = useNavIcons();
  const { list: spaces } = useSpaces();
  // 插件命令 (commands 扩展点): 没写 run 的是安卓手写页面的命令, Web 不列
  const commands = useContrib("commands").filter((c) => c.run);
  const exec = (c: ContribItem) => {
    onOpenChange(false);
    runCommand(c).then(
      (msg) => toast.success(`${c.title}: ${msg}`),
      (e: unknown) => toast.error(`${c.title} 失败: ${e instanceof Error ? e.message : String(e)}`),
    );
  };
  const go = (to: string) => {
    onOpenChange(false);
    location.hash = to;
  };
  const pages = NAV.flatMap((n) => [
    { key: n.area, label: n.label, to: link(n.area), id: n.id, icon: n.icon },
    ...(n.subs ?? [])
      .filter((s) => !s.owner || owner)
      .filter((s) => s.path.length > 0)
      .map((s) => ({ key: `${n.area}/${s.path.join("/")}`, label: `${n.label} · ${s.label}`, to: link(n.area, ...s.path), id: s.id, icon: s.icon })),
  ]);
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="命令面板" description="搜会话, 跳页面, 跑插件命令">
      <CommandInput placeholder="搜会话, 页面或插件空间" />
      <CommandList>
        <CommandEmpty>没有匹配的结果</CommandEmpty>
        <CommandGroup heading="会话">
          {chats.ordered().map((c) => (
            <CommandItem key={c.channel} value={`chat ${titleOf(c)} ${c.channel}`} onSelect={() => go(href({ name: "chat", channel: c.channel }))}>
              <UserAvatar id={c.avatar} name={titleOf(c)} size="sm" />
              {titleOf(c)}
            </CommandItem>
          ))}
        </CommandGroup>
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
        {owner && spaces.length > 0 && (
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
