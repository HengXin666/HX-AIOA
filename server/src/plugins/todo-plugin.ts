import { TODO_PLUGIN, checkTodoBody, type TodoBody } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import manifest from "../../../plugins/hengxin666.todo/plugin.json";
import { TODO_ROUTES, legacyTodoSync } from "./api-todos";
import { EXT_ROUTES } from "./ext";
import { defineServerPlugin } from "./sdk/types";
import { newRemind } from "./todo-notice";
import { TIMER_TODO } from "./todo-remind";
import { TodoStore, normTodo } from "./todos";
import type { TodoSvc } from "./todo-svc";

/**
 * 点子待办: 数据在 pdata (hengxin666.todo/items), 归个人; 存储与到点提醒都是这个插件的服务。
 * 待办接口按调用者账号自己判 (兼容旧接口的返回), 外部接入 (Markdown, MCP) 跟主人的启用走。
 */
export const todoPlugin = defineServerPlugin({
  id: TODO_PLUGIN,
  scope: "account",
  manifest,
  create: (ctx): TodoSvc => {
    const core = ctx.core;
    const pdata = core().pdata;
    return { todos: new TodoStore(ctx.sql, pdata, () => core().users.ownerId(), (fn) => ctx.storage.transactionSync(fn)), remind: newRemind(core, pdata, ctx.timers, ctx.storage) };
  },
  // 每次唤醒按 pdata 重排到点提醒 (建服务时自动排)
  boot: () => undefined,
  timer: { names: [TIMER_TODO], fire: async (svc) => void (await svc.remind.fire()) },
  // 待办的截止或提醒可能变了, 或插件被放行, 启用, 停用: 重排
  listens: {
    "core.pdata.changed": (svc, _uid, p) => void ((p as { plugin?: string }).plugin === TODO_PLUGIN && svc.remind.kick()),
    // 群删了, 它的待办一起删
    "core.chat.deleted": (svc, _uid, p) => {
      const channel = (p as { channel?: string }).channel;
      if (channel) for (const t of svc.todos.list(channel)) svc.todos.remove(channel, t.id);
    },
  },
  // 通用 pdata 接口上待办集合的规则: 按群限制, 取值校验, 服务端维护的字段, 主人的待办改了通知旧客户端
  pdata: {
    channelOf: (body) => (body as Partial<TodoBody> | null | undefined)?.channel,
    check: (id, body) => checkTodoBody(id, body),
    fix: (prev, body, id) => {
      const out = normTodo((prev as TodoBody | null) ?? null, body as TodoBody);
      const err = checkTodoBody(id, out);
      if (err) throw new ApiFail(400, CODE_BAD_REQUEST, err);
      return out;
    },
    touched: (core, channels) => channels.forEach((ch) => legacyTodoSync(core, ch)),
  },
  changed: (svc) => svc.remind.kick(),
  routes: () => [...TODO_ROUTES.map((r) => ({ ...r, gate: "none" as const })), ...EXT_ROUTES.map((r) => ({ ...r, gate: "owner" as const }))],
});
