import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BOTS_FRAME, type CtxChatBots, type CtxGrant } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { pushBots } from "../src/ctx/bots-push";

// #1913: 派活, 报到, 收回改到在读时, 服务端按各人视图推 ctx_bots, 端上就地换, 不再整份重读 GET chats/{群}/ctx
const view = (uid: string): CtxChatBots => ({ bots: [], polls: [], featured: { local: [], cloud: [] }, templates: [{ id: uid } as never] });
const g = (id: string, ch: string) => ({ id, uid: "owner", scope: { kind: "room", channel: ch } }) as unknown as CtxGrant;
const flushed = () => new Promise((r) => setTimeout(r, 0));

function setup(online: string[]) {
  const sent: { uid: string; f: { t: string; channel: string; view: CtxChatBots } }[] = [];
  const views: string[] = [];
  const core = {
    users: { ownerId: () => "owner" },
    sockets: { onlineUids: () => new Set(online), toUser: (uid: string, _o: string, f: never) => void sent.push({ uid, f }) },
    chats: { chat: (ch: string) => (ch === "gone" ? { deleted: true } : { channel: ch }) },
    rooms: { members: (ch: string) => (ch === "r1" ? [{ member: "u1" }] : []) },
  } as unknown as Core;
  const dep = {
    rooms: (_c: Core, x: CtxGrant) => [(x.scope as { channel: string }).channel],
    view: async (_c: Core, ch: string, uid: string) => (views.push(`${ch}:${uid}`), view(uid)),
    sees: () => true,
  };
  return { core, sent, views, dep };
}

test("推在读: 同一轮改到的令牌攒一起, 一个群每个在线的人算一次, 只推给看得到的; 不在线不算", async () => {
  const { core, sent, views, dep } = setup(["owner", "u1", "u2"]);
  pushBots(core, [g("a", "r1")], dep);
  pushBots(core, [g("b", "r1"), g("c", "gone")], dep);
  assert.equal(sent.length, 0, "微任务末尾才推");
  await flushed();
  assert.deepEqual(views.sort(), ["r1:owner", "r1:u1"], "u2 不在群里不算; 删了的群不推");
  assert.deepEqual(sent.map((x) => [x.uid, x.f.t, x.f.channel]).sort(), [["owner", CTX_BOTS_FRAME, "r1"], ["u1", CTX_BOTS_FRAME, "r1"]]);
  assert.equal((sent.find((x) => x.uid === "u1")!.f.view.templates[0] as { id: string }).id, "u1", "各人自己的视图");
});

test("推在读: 没人在线不算视图; 算视图出错只记日志, 不抛给改令牌的人", async () => {
  const a = setup([]);
  pushBots(a.core, [g("a", "r1")], a.dep);
  await flushed();
  assert.equal(a.views.length, 0);
  const b = setup(["owner"]);
  const err = console.error;
  let logged = 0;
  console.error = () => void logged++;
  try {
    pushBots(b.core, [g("a", "r1")], { ...b.dep, view: async () => { throw new Error("x"); } });
    await flushed();
    await flushed();
  } finally {
    console.error = err;
  }
  assert.equal(logged, 1);
  assert.equal(b.sent.length, 0);
});
