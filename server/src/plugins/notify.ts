import { type PDataSyncFrame, type PluginChange, type PluginUpdateFrame } from "@hx-aioa/protocol";
import { PROTO_V1 } from "../constants";
import type { Core } from "../core";
import { attOf, sendFrame } from "../sockets";
import { pushWidgetTo, syncWidgets } from "./widgets";

/**
 * 插件变化推给界面连接: uid 为空发给所有人 (白名单变化), 否则只发给该账号; 安卓后台连接不发。
 * keyId 给了就再推给该插件 Agent 的长连, 带 guide 让它立即重拉专属指令。
 */
export function pushPlugin(core: Core, id: string, change: PluginChange, opts: { uid?: string; version?: string; keyId?: string } = {}): void {
  const frame: PluginUpdateFrame = { t: "plugin_update", id, change, ...(opts.version ? { version: opts.version } : {}) };
  // 私有插件放行后也按账号独享 (#200), 白名单变化推给所有人
  toAccount(core, opts.uid, frame);
  core.l2a.changed(id, opts.uid ?? core.users.ownerId(), change);
  // 组件空间跟所有账号的启用走 (#200): 有账号启用就落成, 都停用了才拆
  void syncWidgets(core, id)
    .then(() => (opts.uid ? pushWidgetTo(core, opts.uid, id) : undefined))
    .catch((e) => console.error(`插件 ${id} 组件同步失败:`, e));
  if (!opts.keyId) return;
  const guide: PluginUpdateFrame = { ...frame, guide: opts.version ?? change };
  for (const ws of core.sockets.chatSockets(opts.keyId)) sendFrame(ws, guide);
}

/** 界面连接: uid 为空发给所有人, 主人的 uid 发给主人的连接, 否则只发给该子号; 安卓后台连接不发。 */
export function toAccount(core: Core, uid: string | undefined, frame: unknown): void {
  const owner = core.users.ownerId();
  for (const ws of core.sockets.clients()) {
    const a = attOf(ws);
    if (a.proto !== PROTO_V1 || a.bg) continue;
    if (uid && (uid === owner ? a.member : a.uid !== uid)) continue;
    sendFrame(ws, frame);
  }
}

export function pushPData(core: Core, uid: string, plugin: string, coll: string, rev: number): void {
  toAccount(core, uid, { t: "pdata_sync", plugin, coll, rev } satisfies PDataSyncFrame);
  // hxoad 读副本 (#1409): 插件数据变了就作废它缓存的看板 (不点名插件, 任何插件数据变都作废); 测试里的假 Core 可能没有 ctx
  core.ctx?.stream?.dirty("pdata", { uid });
  // 共享给别人的 (#204): 已接受的成员也收, 带 owner 让他按 ?owner= 拉所有者那份; 测试里的假 Core 可能没有 shares
  const members = new Set((core.shares?.list() ?? []).filter((s) => s.owner === uid && s.plugin === plugin && s.state === "active").map((s) => s.member));
  for (const m of members) toAccount(core, m, { t: "pdata_sync", plugin, coll, rev, owner: uid } satisfies PDataSyncFrame);
  // 插件数据变了: 发内核事件, 关心的插件 (如待办重排到点提醒) 自己订阅
  core.l2a.publish(uid, "core.pdata.changed", { plugin, coll, rev });
}
