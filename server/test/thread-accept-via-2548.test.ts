import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptanceSource,
  ctxSourceId,
  parseTrackPatch,
  threadWriteback,
  topicThreadsView,
  type ThreadList,
  type ThreadSaid,
  type Topic,
  type TopicAcceptance,
} from "@hx-aioa/protocol";
import { threadSchema } from "../src/ctx/thread-store";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2548 (补 #2425 评审): 评审包没列验收时, 评审 "通过" 把议题上全部未过的验收标为通过, 记谁 (by + via.name), 何时 (at), 来自哪个线程结论 (via: 线程 + accept 的 seq); 列了只标列的
const PACKET = {
  goal: "评审登录页白屏的修复",
  acceptance: [] as string[],
  done_so_far: "",
  constraints: [],
};
const tick = () => new Promise((r) => setTimeout(r, 30));

async function world() {
  const t = setup();
  threadSchema(t.sql);
  const forward = { plugin: "test", run: async () => ({ handled: true }) };
  Object.assign(t.core, {
    l2a: {
      aspects: (p: string) => (p === "agent.mention.forward" ? [forward] : []),
    },
  });
  const topic = topicOf(
    await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, {
      title: "登录页白屏",
    }),
  ).id;
  const local = await t.grant({ kind: "room", channel: G });
  const cloud = await t.grant({ kind: "room", channel: G });
  t.ctx.store.update({
    ...t.ctx.store.grant(cloud.id)!,
    name: "Hark",
    kind: "cloud-user",
    product: "hark",
    target: { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p" },
  });
  const card = () => t.chats.topics.get(topic) as Topic;
  const patch = (body: object) =>
    t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${topic}`, body);
  const review = async (acceptance: string[]) => {
    const r = await local.req("POST", `/topics/${topic}/threads`, {
      to: "Hark",
      mode: "review",
      packet: { ...PACKET, acceptance },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const id = (r.body as ThreadSaid).thread.id;
    for (const body of [
      { kind: "ack", restate: "我来评审" },
      { kind: "accept", re: 1 },
    ]) {
      const s = await cloud.req("POST", `/threads/${id}/msgs`, body);
      assert.equal(s.status, 200, JSON.stringify(s.body));
      await tick();
    }
    return id;
  };
  return { t, topic, local, cloud, card, patch, review };
}

const FOUR: TopicAcceptance[] = [
  { id: "a1", text: "给出根因", passes: "unknown" },
  { id: "a2", text: "附复现命令", passes: "no" },
  { id: "a3", text: "两端截图", passes: "yes", by: "user:owner", at: 5 },
  { id: "a4", text: "单测覆盖", passes: "unknown" },
];

test("评审包没列验收: 通过把全部未过的标通过, 记谁 / 何时 / 来自哪个线程的哪条 accept; 已通过的原样不动", async () => {
  const w = await world();
  assert.equal((await w.patch({ acceptance: FOUR })).status, 200);
  const before = Date.now();
  const id = await w.review([]);
  const by = ctxSourceId(w.cloud.id);
  const acc = w.card().acceptance!;
  assert.deepEqual(
    acc.map((a) => [a.id, a.passes, a.by ?? ""]),
    [
      ["a1", "yes", by],
      ["a2", "yes", by],
      ["a3", "yes", "user:owner"],
      ["a4", "yes", by],
    ],
  );
  for (const a of acc.filter((x) => x.id !== "a3")) {
    assert.deepEqual(
      a.via,
      { thread: id, seq: 3, name: "Hark" },
      "来源: 这条评审线程的第 3 条 (accept)",
    );
    assert.ok((a.at ?? 0) >= before, "何时: 评审通过的时刻");
  }
  const a3 = acc.find((x) => x.id === "a3")!;
  assert.deepEqual([a3.at, a3.via], [5, undefined], "本来就通过的不改来源");
  assert.equal(
    acceptanceSource(acc[0]!),
    `验证: Hark · 来自协作 ${id} 接受 #3`,
  );
  assert.equal(acceptanceSource(a3), "验证: user:owner");
  assert.equal(
    (await w.patch({ state: "closed" })).status,
    200,
    "全部通过后能进已结",
  );
});

test("评审包列了验收: 只标列的 (对上文字的那几条), 别的不动", async () => {
  const w = await world();
  await w.patch({ acceptance: FOUR });
  const id = await w.review(["附复现命令"]);
  const acc = w.card().acceptance!;
  assert.deepEqual(
    acc.map((a) => [a.id, a.passes, a.via?.thread ?? ""]),
    [
      ["a1", "unknown", ""],
      ["a2", "yes", id],
      ["a3", "yes", ""],
      ["a4", "unknown", ""],
    ],
  );
});

test("来源 via 只认验收路径: 干活的 Agent 改不了; 回读再写不带 via 不丢; 主人改了结果, 旧来源去掉", async () => {
  const w = await world();
  await w.patch({ acceptance: FOUR });
  const id = await w.review(["给出根因"]);
  const now = w.card().acceptance!;
  const forged = await w.local.req("PATCH", `/topics/${w.topic}`, {
    acceptance: now.map((a) =>
      a.id === "a4" ? { ...a, via: { thread: "t-fake", seq: 9 } } : a,
    ),
  });
  assert.equal(forged.status, 403, "干活方不能给验收安一个线程来源");
  const bare = now.map(({ via: _v, ...a }) => a);
  assert.equal(
    (
      await w.local.req("PATCH", `/topics/${w.topic}`, {
        acceptance: bare.map((a) =>
          a.id === "a1" ? { ...a, evidence: "见 PR" } : a,
        ),
      })
    ).status,
    200,
  );
  assert.deepEqual(
    w.card().acceptance!.find((a) => a.id === "a1")?.via,
    { thread: id, seq: 3, name: "Hark" },
    "没带 via 的写入保留原来源",
  );
  await w.patch({
    acceptance: w
      .card()
      .acceptance!.map((a) => (a.id === "a1" ? { ...a, passes: "no" } : a)),
  });
  const a1 = w.card().acceptance!.find((a) => a.id === "a1")!;
  assert.deepEqual(
    [a1.passes, a1.via],
    ["no", undefined],
    "结果被主人改了, 来源不再是那个线程",
  );
  assert.equal(
    parseTrackPatch({
      acceptance: [
        { id: "x", text: "y", passes: "yes", via: { thread: "t1", seq: 0 } },
      ],
    }).ok,
    false,
    "via.seq 要是正整数",
  );
});

test("协作分段: 每条线程带上它标过的验收 (状态字 + 来源), 评审 core 算的 via 指向线程与 accept 的 seq", () => {
  const packet = {
    goal: "评审",
    acceptance: [],
    done_so_far: "",
    decisions: [],
    open_questions: [],
    artifacts: [],
    constraints: [],
    grants: [],
  };
  const out = threadWriteback(
    {
      thread: { id: "t7", mode: "review", packet },
      accept: { kind: "accept", re: 1, thread: "t7", seq: 4, from: "b", at: 0 },
      topic: { acceptance: FOUR, card: {} },
    },
    { names: { from: "助手", to: "Hark" }, by: "ctx:b", now: 9 },
  );
  assert.deepEqual(
    out.acceptance?.filter((a) => a.via).map((a) => [a.id, a.at, a.via]),
    [
      ["a1", 9, { thread: "t7", seq: 4, name: "Hark" }],
      ["a2", 9, { thread: "t7", seq: 4, name: "Hark" }],
      ["a4", 9, { thread: "t7", seq: 4, name: "Hark" }],
    ],
  );
  const list: ThreadList = {
    threads: [
      {
        id: "t7",
        topic: 9,
        mode: "review",
        from: "g1",
        to: "g2",
        state: "accepted",
        seq: 4,
        round: 1,
        hop: 1,
        packet,
        at: 0,
        last: 0,
        fromName: "助手",
        toName: "Hark",
      },
    ],
    escalations: [],
  };
  const v = topicThreadsView(list, out.acceptance);
  assert.deepEqual(
    v.rows[0]!.accepts.map((a) => [a.id, a.passText, a.sub, a.at]),
    [
      ["a1", "通过", "验证: Hark · 来自协作 t7 接受 #4", 9],
      ["a2", "通过", "验证: Hark · 来自协作 t7 接受 #4", 9],
      ["a4", "通过", "验证: Hark · 来自协作 t7 接受 #4", 9],
    ],
  );
  assert.deepEqual(
    topicThreadsView(list).rows[0]!.accepts,
    [],
    "不给议题卡验收时没有",
  );
});
