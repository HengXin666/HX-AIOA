// 私有源服务端插件 (#207) 用的宿主接口: 只经 "@hx-aioa/server/sdk" 引入, 不要直接引内核文件; 需要更多接口时在这里加导出
export { messageInput } from "../../api-events";
export { DELETE, GET, POST, PUT } from "../../constants";
export { type Core, type Handler, type ReqCtx, ROOM, type Route, route } from "../../core";
export type { Env } from "../../env";
export { seal, unseal } from "../../gh/crypto";
export { ApiFail, fail, json, readJson } from "../../http";
export { pushPData } from "../notify";
export type { PDataStore } from "../pdata";
export { dataAcctOf, personOf } from "../who";
export { defineServerPlugin, type PluginContext, type PluginRoute, type ServerPluginDef, type ViewArgs, type ViewAt, type ViewCall, type ViewDef, viewCallDeclared } from "./types";
export { ui } from "./view";
// 通知群消息与跳转目标 open: 平时用 ctx.notify; 这里给需要自定义群名 / 发送者的插件; checkActions 给自己拼消息 (如推送卡片) 又要带通知按钮的插件
export { checkActions, notifyPlugin, unnotifyPlugin, PLUGIN_NOTICE_ROUTE, type NoticeAction, type NoticeLook, type PluginNotice } from "./notify";
export { navHref, parseNavHref, parseNavTarget, type NavTarget } from "@hx-aioa/protocol";
export { recipes } from "./recipes";
// 组件目录与图标 (#214): 写界面前先看这里有哪些件, 什么时候用
export { UI_ICONS, UI_KIT, SLOTS } from "@hx-aioa/protocol";
