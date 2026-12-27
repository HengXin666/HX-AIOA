import { TODO_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import type { GrantPoint } from "../src/ctx/grant-points";
import { TODO_BOARD_ASPECTS } from "../src/plugins/todo-board-follow";
import { TODO_TOPIC_ASPECTS } from "../src/plugins/todo-topic";
import type { TodoStore } from "../src/plugins/todos";
import type { TodoSvc } from "../src/plugins/todo-svc";

// 测试用的插件宿主: 只装待办插件, 它在通用切点上的切面 (回合落定, 读面板, 议题结单) 照真宿主的样子进链
export function todoL2a(core: () => Core, todos: TodoStore) {
  const svc = { todos } as unknown as TodoSvc;
  const ctx = { core } as never;
  type Run = (svc: TodoSvc, jp: unknown, next: unknown, ctx: never) => unknown;
  return {
    svc,
    l2a: {
      aspects: (p: GrantPoint) => {
        const a = ({ ...TODO_BOARD_ASPECTS, ...TODO_TOPIC_ASPECTS } as Record<string, Run | undefined>)[p];
        return a ? [{ plugin: TODO_PLUGIN, run: (input: unknown, next: unknown, jp?: object) => a(svc, { point: p, input, ...(jp ?? {}) }, next, ctx) }] : [];
      },
      get: () => svc,
      publish: () => undefined,
      on: () => false,
    },
  };
}
