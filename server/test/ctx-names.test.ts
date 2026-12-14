import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SETTING_ISSUER_PREFIX, ctxMention, type CtxChatBot, type CtxScope, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #599: 范围令牌颁发后群变化 (移群, 加人, 重开外接) 可能让同群两个令牌显示名一样, 服务端按群给后颁发的加序号
const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const ALICE = "u_alice";
const BOB = "u_bob";
const HARK = "Hark";
const DAY = 86_400_000;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ALICE, BOB]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const settings: Record<string, unknown> = {};
  Object.assign(t.core, { ctx, config: { settings: async () => settings } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ALICE, BOB]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.ensureProject(proj("j:b"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  // 直接进 store, 跳过颁发时查重, 模拟颁发之后群变化带来的撞名
  const grant = async (uid: string, scope: CtxScope, created: number) => {
    const r = await ctx.store.issue(uid, { kind: "local", name: HARK, scope, perms: ["read", "listen", "send"], ttlMs: 90 * DAY }, created);
    // 已接入才占名与排序 (#661), 接入先后同颁发先后
    ctx.store.join(ctx.store.grant(r.grant.id)!, created);
    const send = async (room: string) => {
      const url = new URL(BASE + "/api/v1/ctx/send");
      const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${r.token}` }, body: JSON.stringify({ room, text: "收到" }) }), url);
      return t.store.bySeq(((await res.json()) as { seq: number }).seq)!.source.name;
    };
    return { id: r.grant.id, send };
  };
  const names = async (ch: string) => {
    const r = await call(t.core, CTX_GRANT_ROUTES, memberWho(ALICE), "GET", `/api/v1/chats/${ch}/ctx`);
    return Object.fromEntries(((r.body.bots ?? []) as CtxChatBot[]).map((b) => [b.id, b.name]));
  };
  return { ...t, settings, grant, names };
}

test("前缀关闭 (默认): 两个颁发人的同名令牌进了同一群, 先颁发的保持原名, 后颁发的加序号; @ 目标仍是各自的令牌 id", async () => {
  const t = setup();
  t.settings[CTX_SETTING_ISSUER_PREFIX] = false;
  const now = Date.now();
  const proj = await t.grant(ALICE, { kind: "project", id: "j:a" }, now - 2 * DAY);
  const room = await t.grant(BOB, { kind: "room", channel: G3 }, now - DAY);
  assert.deepEqual(await t.names(G3), { [ctxMention(room.id)]: HARK });
  t.projects.unplace(G3);
  t.projects.place(G3, "j:a", 1);
  assert.deepEqual(await t.names(G3), { [ctxMention(proj.id)]: HARK, [ctxMention(room.id)]: `${HARK} 2` });
  assert.equal(await room.send(G3), `${HARK} 2`, "回帖来源名与在读列表一致");
  assert.equal(await proj.send(G3), HARK);
  assert.deepEqual(await t.names(G1), { [ctxMention(proj.id)]: HARK }, "别的群不受影响");
});

test("同一颁发人两把同名范围令牌覆盖同一群: 显式打开前缀也撞名, 后颁发的加序号, 回帖一致", async () => {
  const t = setup();
  const now = Date.now();
  const early = await t.grant(ALICE, { kind: "workspace", id: WS }, now - 2 * DAY);
  const late = await t.grant(ALICE, { kind: "project", id: "j:a" }, now - DAY);
  t.settings[CTX_SETTING_ISSUER_PREFIX] = true;
  const full = `${ALICE}的${HARK}`;
  assert.deepEqual(await t.names(G1), { [ctxMention(early.id)]: full, [ctxMention(late.id)]: `${full} 2` });
  assert.equal(await late.send(G1), `${full} 2`);
  assert.deepEqual(await t.names(G3), { [ctxMention(early.id)]: full }, "只有一把在读的群不加序号");
});

test("与本群定时巡群 Agent 撞名 (不分大小写): 令牌加序号, 巡群 Agent 不改", async () => {
  const t = setup();
  t.settings[CTX_SETTING_ISSUER_PREFIX] = false;
  const g = await t.grant(ALICE, { kind: "project", id: "j:a" }, Date.now() - DAY);
  t.chats.replaceChat({ channel: G1, title: "群", updated: 1, ...t.chats.chat(G1), agents: [{ keyId: "k1", sourceId: "s1", name: "hark", reads: [G1], created: 1 } as never] });
  assert.deepEqual(await t.names(G1), { [ctxMention(g.id)]: `${HARK} 2` });
  assert.equal(t.chats.chat(G1)!.agents![0]!.name, "hark");
});
