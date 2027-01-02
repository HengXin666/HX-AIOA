import { SLOTS, type SlotId, type SlotItem } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight, Puzzle, RefreshCw } from "lucide-react";
import { nav } from "../../app/router";
import { slotReady, useMounts, useSlot } from "../../core/slots";
import { KitBlock, KitFold, KitLoading, KitNotice, KitPage, KitQuiet } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { FrontendGate } from "./FrontendGate";
import { PluginView, usePvRefresh } from "./PluginView";

// 插槽宿主 (#214): 外框 (标题, 图标, 背景) 由宿主按插槽登记的 frame 画, 里面放插件界面; 一项出错只坏它自己
// 带下划线, 不会与插件空间 id 撞车
export const PAGE_SEG = "_page";
const TXT_REFRESH = "刷新";

/** 外框右上的入口 (如铃铛里的 GitHub 今天卡去 GitHub 页, #1361): 宿主给, 插件界面里不放导航按钮。 */
export type SlotMore = { label: string; href: string };

function Frame({ slot, it, ctx, more }: { slot: SlotId; it: SlotItem; ctx?: Record<string, string>; more?: SlotMore }) {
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
    <KitBlock
      title={it.title}
      hint={it.summary}
      icon={<NavIcon icon={it.icon} fallback={Puzzle} />}
      action={
        more && (
          <Button asChild size="xs" variant="ghost">
            <a href={more.href}>
              {more.label}
              <ChevronRight />
            </a>
          </Button>
        )
      }
    >
      {body}
    </KitBlock>
  );
}

/** 一个插槽里的挂载; only 给了只取这几项 (总览只画用户添加的卡片), plugin 给了只取这个插件的, 都由服务端过滤。 */
export function PluginSlot({ slot, ctx, only, plugin, className, more }: { slot: SlotId; ctx?: Record<string, string>; only?: readonly string[]; plugin?: string; className?: string; more?: SlotMore }) {
  const ready = slotReady(slot);
  const { items: shown } = useSlot(slot, ready ? ctx : undefined, { plugin, only });
  if (!ready || !shown.length) return null;
  return (
    <div className={className ?? "flex min-w-0 flex-col gap-3"}>
      {shown.map((it) => (
        <Frame key={it.id} slot={slot} it={it} ctx={ctx} more={more} />
      ))}
    </div>
  );
}

/** app.page 插槽: #/plugins/_page/<挂载 id>/<子路径>; 页头, 图标与特色背景由 KitPage 画。插件带了自带前端 (#2624) 时页头下整块是它的 iframe。 */
export function PluginPage({ path }: { path: string[] }) {
  const mounts = useMounts("app.page");
  const r = usePvRefresh();
  const m = mounts.find((x) => x.id === path[0]);
  if (!m) return mounts.length ? <KitQuiet>这个页面不存在, 或插件已停用</KitQuiet> : <KitLoading />;
  const sub = path.slice(1).join("/");
  const icon = <NavIcon icon={m.icon} fallback={Puzzle} />;
  return (
    <FrontendGate
      plugin={m.plugin}
      slot="app.page"
      ctx={sub || undefined}
      frame={(body) => (
        <KitPage title={m.title} sub={m.summary} icon={icon} back={() => nav("plugins")} fill>
          {body}
        </KitPage>
      )}
      views={(view) => (
        <KitPage title={m.title} sub={m.summary} icon={icon} back={() => nav("plugins")}
          actions={
            <Button size="icon-sm" variant="ghost" aria-label={TXT_REFRESH} title={TXT_REFRESH} disabled={r.busy} onClick={r.run}>
              <RefreshCw className={r.busy ? "animate-spin motion-reduce:animate-none" : undefined} />
            </Button>
          }
        >
          <PluginView plugin={m.plugin} view={view || m.view} bare refresh={r.refresh} opts={{ slot: "app.page", ctx: sub ? { path: sub } : {} }} />
        </KitPage>
      )}
    />
  );
}
