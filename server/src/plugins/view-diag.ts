import type { ViewDiag, ViewDiagEntry } from "@hx-aioa/protocol";
import type { ReqCtx } from "../core";
import { json } from "../http";
import { acct, pluginParam } from "./allow-common";

// 插件界面诊断 (#214): 每个账号每个插件每个界面只记最近一次的校验错误与写法告警, 放内存不落库 (DO 休眠就清),
// 让插件作者在插件详情页看到 "为什么没显示 / 哪里在手搓"; 干净的界面不占位置。
const MAX_KEYS = 500;
const MAX_LINES = 10;
const seen = new Map<string, ViewDiagEntry>();

export function noteView(uid: string, plugin: string, view: string, errors: string[], lint: string[]): void {
  const key = `${uid}|${plugin}|${view}`;
  if (!errors.length && !lint.length) {
    seen.delete(key);
    return;
  }
  if (!seen.has(key) && seen.size >= MAX_KEYS) seen.delete(seen.keys().next().value!);
  seen.set(key, { view, at: Date.now(), errors: errors.slice(0, MAX_LINES), lint: lint.slice(0, MAX_LINES) });
}

/** GET /plugin-view-diag/{id}: 本账号在这个插件上最近的界面诊断。 */
export function viewDiag(c: ReqCtx): Response {
  const uid = acct(c);
  const plugin = pluginParam(c);
  const head = `${uid}|${plugin}|`;
  const items = [...seen.entries()].filter(([k]) => k.startsWith(head)).map(([, v]) => v);
  return json({ plugin, items } satisfies ViewDiag);
}
