import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #21443: Hub 冷唤醒后, 收信等入口落一条消息, 每条休眠的全局流长连都要重建订阅。改前先算整个可读范围:
// 群位置整表读, 范围里每个群查一遍群资料 (过 3 个群就整表读); 改后只判这条消息所在的群。读行按语句返回行数近似 CF rowsRead。
const WS = "w:team";
const ROOMS = 60;
const HIDDEN = "1999";
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const room = (i: number) => String(1001 + i);

function counting(sql: SqlStorage) {
  const n = { meta: 0, place: 0 };
  const exec = sql.exec.bind(sql);
  const wrapped = Object.create(sql) as SqlStorage;
  (wrapped as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    const rows = exec(q, ...b).toArray();
    if (/^\s*SELECT\b[^]*\bFROM chat_meta\b/i.test(q)) n.meta += rows.length;
    if (/^\s*SELECT\b[^]*\bFROM chat_place\b/i.test(q)) n.place += rows.length;
    return Object.assign(rows[Symbol.iterator](), { toArray: () => rows, one: () => rows[0], rowsRead: rows.length, rowsWritten: 0 }) as never;
  }) as SqlStorage["exec"];
  return { sql: wrapped, n };
}

function instance(sql: SqlStorage, socks: Map<string, WebSocket[]>) {
  const t = chatCore(["u_in", "u_b"], sql);
  const host = {
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(sql, host as never, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const say = (ch: string, text: string) =>
    t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" } } as never, { source: { id: "user:u_b", name: "u_b", type: "user" }, by: "u_b" }, ROUTE) as Promise<Envelope>;
  return { ...t, ctx, host, say };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

test("冷唤醒推一条: 全局流订阅只判这条所在的群, 群资料与群位置各读个位数行; 看不到的群照样不推", async () => {
  const base = memSql();
  const socks = new Map<string, WebSocket[]>();
  const warm = instance(base, socks);
  warm.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  warm.projects.joinWorkspace(WS, "u_in", "member");
  warm.projects.joinWorkspace(WS, "u_b", "member");
  warm.projects.ensureProject(proj("j:a", "workspace"));
  warm.projects.ensureProject(proj("j:b", "invite"));
  for (let i = 0; i < ROOMS; i++) {
    warm.projects.place(room(i), "j:a", i);
    warm.chats.patchChat(room(i), { title: `群 ${i}` });
  }
  warm.projects.place(HIDDEN, "j:b", 0);
  warm.chats.patchChat(HIDDEN, { title: "机密" });
  const g = await warm.ctx.store.issue("u_in", { kind: "local", name: "监听", scope: { kind: "workspace", id: WS }, perms: ["read"], ttlMs: 86_400_000 });
  const frames: Record<string, any>[] = [];
  const ws = Object.assign({ send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: g.grant.id, stream: {} }) }) as never as WebSocket;
  warm.host.acceptWebSocket(ws, [CTX_STREAM_TAG]);

  // 休眠后唤醒: 同一个库换一个实例, 连接还在
  const { sql, n } = counting(base);
  const cold = instance(sql, socks);
  const ev = await cold.say(room(7), "收到一封信");
  await flush();
  console.log(`冷唤醒推一条 (范围 ${ROOMS + 1} 个群): 群资料读 ${n.meta} 行, 群位置读 ${n.place} 行`);
  assert.deepEqual(frames.flatMap((f) => (f.events ?? []).map((e: { seq: number }) => e.seq)), [ev.seq]);
  assert.ok(n.meta <= 3, `群资料 ${n.meta} 行`);
  assert.ok(n.place <= 3, `群位置 ${n.place} 行`);

  await cold.say(HIDDEN, "看不到");
  const next = await cold.say(room(30), "第二封");
  await flush();
  assert.deepEqual(frames.flatMap((f) => (f.events ?? []).map((e: { seq: number }) => e.seq)), [ev.seq, next.seq], "邀请制项目的群不推");
});
