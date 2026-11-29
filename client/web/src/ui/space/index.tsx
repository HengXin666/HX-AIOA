import { Empty, EmptyDescription, EmptyTitle } from "@hx/ui/ui/empty";
import type { Item } from "@hx-aioa/protocol";
import { lazy, Suspense } from "react";
import { nav } from "../../app/router";
import { useSpace } from "../../core/spaces";
import { PageHeader } from "../kit/Panes";
import type { AreaProps } from "../Shell";

const TodoBoard = lazy(() => import("../todo/TodoBoard").then((m) => ({ default: m.TodoBoard })));

// 工作台栏 #/space/<id> (#170): 插件声明的空间在 Web 上的页面; 按组件类型画, Web 还不会画的组件给提示, 不硬凑
export default function SpaceArea({ loc }: AreaProps) {
  const id = loc.path[0] ?? "";
  const space = useSpace(id);
  if (!space) {
    return (
      <Empty size="page">
        <EmptyTitle>这个工作台不在了</EmptyTitle>
        <EmptyDescription>插件可能停用了, 或者它还不支持 Web 端。</EmptyDescription>
      </Empty>
    );
  }
  const items = space.panels.flatMap((p) => p.items);
  // 只有一个整页组件 (如待办看板) 时直接占满, 不再套面板
  const whole = items.length === 1 && items[0]!.type === "todo";
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader title={space.title} />
      <Suspense fallback={null}>
        {whole ? (
          <ItemView item={items[0]!} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
            {space.panels.map((p) => (
              <section key={p.id} className="flex min-h-80 flex-col rounded-xl border border-border">
                <h3 className="border-b border-border px-3 py-2 text-sm font-semibold text-foreground">{p.title}</h3>
                {p.items.map((it) => (
                  <ItemView key={it.id} item={it} />
                ))}
              </section>
            ))}
          </div>
        )}
      </Suspense>
    </div>
  );
}

function ItemView({ item }: { item: Item }) {
  if (item.type === "todo") return <TodoBoard onJump={(ch, seq) => nav("chat", ch, String(seq))} />;
  return (
    <Empty size="compact">
      <EmptyDescription>"{item.title ?? item.type}" 组件 Web 端还不支持, 请在安卓上看。</EmptyDescription>
    </Empty>
  );
}
