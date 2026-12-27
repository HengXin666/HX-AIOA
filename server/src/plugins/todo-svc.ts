import { TODO_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { TodoRemind } from "./todo-remind";
import type { TodoStore } from "./todos";
import type { PluginContext } from "./sdk/types";

// ctx: 评审件 (#2025) 的登记在事件监听里, 要内核与插件提醒
export type TodoSvc = { todos: TodoStore; remind: TodoRemind; ctx?: PluginContext };

/** 点子待办插件的服务实例 (存储与到点提醒), 第一次用到才建。 */
export const todoSvc = (core: Core): TodoSvc => core.l2a.get(TODO_PLUGIN) as TodoSvc;
