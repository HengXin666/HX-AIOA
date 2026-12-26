import { type CtxFilter, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 读副本页模型单测的最小台子 (#1794 #1849): 一个群, 发言, 颁发令牌 (可带过滤器), 经 handleCtx 读
export const WS = "w:team";
export const G1 = "1001";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

export function setup() {
  const t = chatCore(["u_in", "u_b"]);
  const host = { acceptWebSocket() {}, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const hub = { of: () => ({ bases: () => [] }), push: { get: () => ({ ov: 1 }) }, live: { server: () => "hxoad/2.31.26" } };
  Object.assign(t.core, { ctx, l2a: { on: () => false, get: () => hub, publish: () => undefined }, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const say = (uid: string, text: string, extra: Partial<Envelope> = {}) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { title: text, severity: "normal" }, ...extra } as never, { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }, ROUTE_ROOM);
  const grant = async (perms = ["read", "listen", "send"], scope: CtxScope = { kind: "project", id: "j:a" }, uid = "u_in", filter?: CtxFilter) => {
    const r = await ctx.store.issue(uid, { kind: "local", name: "Codex", scope, perms: perms as never, ttlMs: 90 * 86_400_000, ...(filter ? { filter: filter.id } : {}) });
    if (filter) ctx.store.saveFilter(uid, filter);
    const get = async (path: string) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url);
      const text = await res.text();
      return { status: res.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
    };
    return { ...r, get };
  };
  return { ...t, say, grant };
}
