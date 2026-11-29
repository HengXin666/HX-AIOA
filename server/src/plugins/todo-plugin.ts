import { TODO_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.todo/plugin.json";
import { TODO_ROUTES } from "./api-todos";
import { EXT_ROUTES } from "./ext";
import { defineServerPlugin } from "./sdk/types";

/**
 * 点子待办: 数据在 pdata (hengxin666.todo/items), 归个人。
 * 待办接口按调用者账号自己判 (兼容旧接口的返回), 外部接入 (Markdown, MCP) 跟主人的启用走。
 */
export const todoPlugin = defineServerPlugin({
  id: TODO_PLUGIN,
  scope: "account",
  manifest,
  create: () => null,
  // 放行, 启用, 停用等变化后重排到点提醒
  changed: (_svc, _uid, _change, ctx) => ctx.core().remind?.kick(),
  routes: () => [...TODO_ROUTES.map((r) => ({ ...r, gate: "none" as const })), ...EXT_ROUTES.map((r) => ({ ...r, gate: "owner" as const }))],
});
