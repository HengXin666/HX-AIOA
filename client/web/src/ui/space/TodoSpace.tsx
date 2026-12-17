import type { SpaceWithState } from "@hx-aioa/protocol";
import { LayoutGrid } from "lucide-react";
import { Suspense } from "react";
import { lazyPreload } from "../../core/cache";
import { nav } from "../../app/router";
import { spaceIcon } from "../../core/spaces";
import { PageHeader } from "../kit/Panes";
import { NavIcon } from "../shell/NavIcon";

const TodoBoard = lazyPreload(() => import("../todo/TodoBoard").then((m) => ({ default: m.TodoBoard })));

// 空间里待办组件的整页看板 (#170): #/plugins/<空间>/board, 或整个空间只有一个待办组件时直接显示
export const TODO_BOARD = "board";
export const wholeTodo = (s: SpaceWithState) => {
  const items = s.panels.flatMap((p) => p.items);
  return items.length === 1 && items[0]!.type === "todo";
};

export function TodoSpace({ space, back }: { space: SpaceWithState; back?: () => void }) {
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader
        back={back}
        title={
          <span className="flex items-center gap-2">
            <NavIcon icon={spaceIcon(space)} fallback={LayoutGrid} />
            {space.title}
          </span>
        }
      />
      <Suspense fallback={null}>
        <TodoBoard onJump={(ch, seq) => nav("chat", ch, String(seq))} />
      </Suspense>
    </div>
  );
}
