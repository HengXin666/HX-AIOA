import { Button } from "@hx/ui/ui/button";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { KitBackdrop, KitBrandMark } from "./brand";

/** 整页 (#214): 页头 (徽章或图标, 标题, 说明, 右上动作) 叠在特色背景上, 下面是可滚动的内容; app.page 插槽的外框也是它。
 * fill: 内容占满页头下的高度且自己滚动 (插件自带前端的 iframe, #2624)。 */
export function KitPage({ title, sub, icon, actions, back, fill = false, children }: { title: ReactNode; sub?: ReactNode; icon?: ReactNode; actions?: ReactNode; back?: () => void; fill?: boolean; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <KitBackdrop className="border-b border-sem-border">
        <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-6 pt-8 pb-5">
          {back && (
            <Button size="icon-sm" variant="ghost" aria-label="返回" onClick={back}>
              <ArrowLeft />
            </Button>
          )}
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg border border-sem-border bg-sem-card text-sem-text-muted [&>svg]:size-4">
            {icon ?? <KitBrandMark size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold tracking-tight text-sem-text">{title}</h1>
            {sub && <p className="truncate text-sm text-sem-text-muted">{sub}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      </KitBackdrop>
      <div className={fill ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto"}>
        <div className={fill ? "mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-6 py-5" : "mx-auto flex w-full max-w-6xl flex-col gap-4 px-6 py-5"}>{children}</div>
      </div>
    </div>
  );
}
