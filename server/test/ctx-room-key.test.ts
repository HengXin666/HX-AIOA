import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxRoomKey, type ChatAgent, type ChatMeta, type Project } from "@hx-aioa/protocol";
import { putAgent } from "../src/agent-want";
import { markDone } from "../src/api-agent-next";
import { saveAgents } from "../src/api-chats";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho, said, type FakeWs } from "./chat-core";

// #1471: 定时巡群记账 (游标, lastRun) 推的 chat_sync 不改本群 GET ctx 的键, 端上不再跟着重读
const WS = "w:team";
const G1 = "1001";
const PEER = "u_two";
const WRITES = 100;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const poll: ChatAgent = { keyId: "k1", sourceId: "s1", name: "早报", reads: [G1], created: 1 };

type Sync = { t: string; topic?: string; channel?: string; chat?: ChatMeta; bots?: true };
const syncs = (ws: FakeWs): Sync[] => (ws.frames as Sync[]).filter((f) => f.t === "chat_sync" && f.topic === "chats" && f.channel === G1);

function setup() {
  const t = chatCore([PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, PEER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  t.rooms.add(G1, PEER, "member");
  saveAgents(t.core, G1, [poll]);
  const owner = t.connect({ uid: OWNER_UID });
  const peer = t.connect({ uid: PEER, member: true });
  return { ...t, ctx, owner, peer };
}

test("记账写 100 次: 推给主人的帧键都没变, 按键要重读的是 0 次", async () => {
  const t = setup();
  const cached = ctxRoomKey(t.chats.chat(G1));
  for (let i = 0; i < WRITES; i++) {
    said(t.store, G1, `消息${i}`);
    if (i % 2) await markDone(t.core, G1, poll.keyId, [t.store.head()]);
    else putAgent(t.core, G1, poll.keyId, (a) => ({ ...a, lastRun: i + 1, active: i + 1 }));
  }
  const frames = syncs(t.owner);
  assert.ok(frames.length >= WRITES / 2, `记账照常推主人, 实为 ${frames.length}`);
  assert.equal(frames.filter((f) => f.bots || !f.chat || ctxRoomKey(f.chat) !== cached).length, 0);
  assert.equal(syncs(t.peer).length, 0, "成员收不到记账帧");
});

test("名单名字, 外接开关, 加 Agent 都改键; 名单变了带 bots, 成员也重读", () => {
  const t = setup();
  const base = ctxRoomKey(t.chats.chat(G1));
  const meta = t.chats.chat(G1)!;
  assert.notEqual(ctxRoomKey({ ...meta, ctx: false }), base);
  assert.notEqual(ctxRoomKey({ ...meta, scopeRead: false }), base);
  assert.equal(ctxRoomKey({ ...meta, updated: meta.updated + 1 }), base);
  putAgent(t.core, G1, poll.keyId, (a) => ({ ...a, name: "晚报" }));
  assert.notEqual(ctxRoomKey(t.chats.chat(G1)), base);
  assert.ok(syncs(t.owner).at(-1)?.bots, "主人帧带 bots");
  assert.ok(syncs(t.peer).at(-1)?.bots, "成员视图没有 agents, 靠 bots 重读");
  const before = ctxRoomKey(t.chats.chat(G1));
  saveAgents(t.core, G1, [...(t.chats.chat(G1)?.agents ?? []), { ...poll, keyId: "k2", sourceId: "s2", name: "周报" }]);
  assert.notEqual(ctxRoomKey(t.chats.chat(G1)), before);
});

test("外接 Agent 改名推给看得到它的群, 帧带 bots", async () => {
  const t = setup();
  const r = await t.ctx.store.issue(PEER, { kind: "local", name: "Codex", scope: { kind: "project", id: "j:a" }, perms: ["read"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
  t.peer.frames.length = 0;
  const res = await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "PATCH", `/api/v1/ctx-grants/${r.grant.id}`, { name: "小助手" });
  assert.equal(res.status, 200);
  const frames = syncs(t.peer);
  assert.ok(frames.length > 0 && frames.every((f) => f.bots), "改名帧都带 bots");
});
