import assert from "node:assert/strict";
import { test } from "node:test";
import { type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

const WS = "w:team";
const G1 = "1001";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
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
  const grant = async (perms = ["read", "listen", "send"], scope: CtxScope = { kind: "project", id: "j:a" }, uid = "u_in") => {
    const r = await ctx.store.issue(uid, { kind: "local", name: "Codex", scope, perms: perms as never, ttlMs: 90 * 86_400_000 });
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
// #1849: 取到的行里有撤回的 (撤回占了取数名额), 副本按页补时窗口条数对不上 Hub; 这时不给页模型, 副本照旧整份存
test("#1849 议题页与议题范围群尾巴取到撤回行时不给页模型", async () => {
  const t = setup();
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "撤回", card: { goal: "撤回", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const inTopic = (text: string) => t.say("u_b", text, { topic: id } as never);
  await inTopic("一");
  const two = await inTopic("二");
  await inTopic("三");
  await t.core.store.put({ ...two, seq: 0, deleted: { at: Date.now(), seq: two.seq, mode: "recall" } } as Envelope);
  const scoped = await t.grant(["read", "listen", "send"], { kind: "room", channel: G1, topic: id });
  const reads: [string, Awaited<ReturnType<typeof t.grant>>][] = [[`/topics/${id}?limit=3`, await t.grant()], [`/messages?room=${G1}&limit=3`, scoped]];
  for (const [path, g] of reads) {
    const model = await g.get(`${path}&format=json&relay_model=2`);
    // 副本照 limit 补页: 窗口 + 新的一条, 超出 limit 去最早的; 与 Hub 之后的窗口比
    const win: number[] = model.body?.relay?.window.map((w: { seq: number }) => w.seq) ?? [];
    const live = await inTopic("四");
    const after = await g.get(`${path}&format=json&relay_model=2`);
    const hub: number[] | undefined = after.body?.relay?.window.map((w: { seq: number }) => w.seq);
    if (model.body?.relay && hub) assert.deepEqual([...win, live.seq].slice(-3), hub, `${path}: 给了页模型就要补得对`);
    assert.equal(model.body?.relay, undefined, `${path}: 取到撤回行不给页模型`);
    await t.core.store.put({ ...live, seq: 0, deleted: { at: Date.now(), seq: live.seq, mode: "recall" } } as Envelope);
  }
});
