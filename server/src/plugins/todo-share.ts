import { TODO_COLL, TODO_PLUGIN, pluginChannel, todoAreaOf, type TodoBody } from "@hx-aioa/protocol";
import type { Core } from "../core";

/**
 * 成员写所有者共享的分区 (#204) 时的附加规则: 不能把待办挪到所有者别的群 (到点提醒会以系统身份发进那个群);
 * 新建只能放进该分区已有待办的群, 或所有者的待办插件群。
 */
export function todoShareWrite(core: Core, owner: string, prev: unknown, next: unknown): string | null {
  const old = prev as Partial<TodoBody> | null;
  const body = next as Partial<TodoBody> | null;
  if (!body) return null;
  if (old) return old.channel === body.channel ? null : "共享的待办不能换群";
  const area = todoAreaOf(body);
  if (body.channel === pluginChannel(TODO_PLUGIN)) return null;
  const used = core.pdata.withPrefix(owner, TODO_PLUGIN, TODO_COLL, "").some((it) => (it.body as TodoBody).channel === body.channel && todoAreaOf(it.body as TodoBody) === area);
  return used ? null : "共享分区里新建的待办只能放进这个分区已有的群";
}
