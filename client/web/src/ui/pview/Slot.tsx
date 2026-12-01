import { SLOTS, type SlotId, type SlotItem } from "@hx-aioa/protocol";
import { Puzzle } from "lucide-react";
import { nav } from "../../app/router";
import { slotReady, useMounts, useSlot } from "../../core/slots";
import { KitBlock, KitFold, KitNotice, KitPage, KitQuiet } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { PluginView } from "./PluginView";

// 插槽宿主 (#214): 外框 (标题, 图标, 背景) 由宿主按插槽登记的 frame 画, 里面放插件界面; 一项出错只坏它自己
export const PAGE_SEG = "page";

function Frame({ slot, it, ctx }: { slot: SlotId; it: SlotItem; ctx?: Record<string, string> }) {
  const body = it.error ? (
    <KitNotice tone="danger" title={it.title}>
      {it.error}
    </KitNotice>
  ) : (
    <PluginView plugin={it.plugin} view={it.view} bare opts={{ slot, ctx, initial: it.view$ }} />
  );
  if (SLOTS[slot].frame === "fold")
    return (
      <KitFold title={it.title} summary={it.summary}>
        {body}
      </KitFold>
    );
  return (
    <KitBlock title={it.title} hint={it.summary} icon={<NavIcon icon={it.icon} fallback={Puzzle} />}>
      {body}
    </KitBlock>
  );
}

/** 一个插槽里的全部挂载; only 给了就只画这几项 (总览只画用户添加的卡片), plugin 给了只画这个插件的。 */
export function PluginSlot({ slot, ctx, only, plugin, className }: { slot: SlotId; ctx?: Record<string, string>; only?: readonly string[]; plugin?: string; className?: string }) {
  const ready = slotReady(slot);
  const { items } = useSlot(slot, ready ? ctx : undefined);
  const shown = items.filter((it) => (!only || only.includes(it.id)) && (!plugin || it.plugin === plugin));
  if (!ready || !shown.length) return null;
  return (
    <div className={className ?? "flex min-w-0 flex-col gap-3"}>
      {shown.map((it) => (
        <Frame key={it.id} slot={slot} it={it} ctx={ctx} />
      ))}
    </div>
  );
}

/** app.page 插槽: #/plugins/page/<挂载 id>/<子路径>; 页头, 图标与特色背景由 KitPage 画。 */
export function PluginPage({ path }: { path: string[] }) {
  const mounts = useMounts("app.page");
  const m = mounts.find((x) => x.id === path[0]);
  if (!m) return <KitQuiet>{mounts.length ? "这个页面不存在, 或插件已停用" : "加载中"}</KitQuiet>;
  const sub = path.slice(1).join("/");
  return (
    <KitPage title={m.title} sub={m.summary} icon={<NavIcon icon={m.icon} fallback={Puzzle} />} back={() => nav("plugins")}>
      <PluginView plugin={m.plugin} view={m.view} bare opts={{ slot: "app.page", ctx: sub ? { path: sub } : {} }} />
    </KitPage>
  );
}
