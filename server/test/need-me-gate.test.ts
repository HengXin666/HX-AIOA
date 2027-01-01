import assert from "node:assert/strict";
import { test } from "node:test";
import { API_V1, PATH_NEED_ME, type NeedMeList, type Topic } from "@hx-aioa/protocol";
import { CONVERGE_ROUTES } from "../src/converge/api";
import { call, ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";

// 议题关卡待主人评审进 "需要我" (needMeOfGate): 服务端 /need-me 列出, 点头或要改后消失, 关了的议题不算
async function world() {
  const t = setup();
  Object.assign(t.core, { agents: { list: async () => [] } });
  const open = async (title: string, room = G) => topicOf(await t.api(ownerWho, "POST", `${API_V1}/chats/${room}/topics`, { title }));
  const gate = (tp: Topic, state: "pending" | "approved" | "changes", status: Topic["status"] = "open") => t.chats.topics.put({ ...t.chats.topics.get(tp.id)!, status, gate: { kind: "review", state } });
  const list = async () => ((await call(t.core, CONVERGE_ROUTES, ownerWho, "GET", PATH_NEED_ME)).body as unknown as NeedMeList).items;
  return { t, open, gate, list };
}

test("关卡待评审: 进需要我, 关卡类排最前, 带群与议题号", async () => {
  const w = await world();
  const a = await w.open("发布 v2");
  const b = await w.open("换图标", OTHER);
  await w.open("没有关卡的");
  w.gate(a, "pending");
  w.gate(b, "pending");
  const items = await w.list();
  const gates = items.filter((it) => it.kind === "gate");
  assert.deepEqual(gates.map((it) => it.id).sort(), [`g:${a.id}`, `g:${b.id}`].sort());
  assert.equal(items[0]!.kind, "gate");
  const ga = gates.find((it) => it.topic === a.id)!;
  assert.equal(ga.channel, G);
  assert.equal(ga.title, "发布 v2");
});

test("点头 / 要改 / 议题关了: 不再算", async () => {
  const w = await world();
  const a = await w.open("甲");
  const b = await w.open("乙");
  const c = await w.open("丙");
  for (const x of [a, b, c]) w.gate(x, "pending");
  w.gate(a, "approved");
  w.gate(b, "changes");
  w.gate(c, "pending", "done");
  assert.deepEqual((await w.list()).filter((it) => it.kind === "gate"), []);
});
