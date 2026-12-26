import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { AgentService } from "../src/agents";
import { TASK_ENVELOPE_PREFIX } from "../src/constants";
import type { Pipeline } from "../src/pipeline";
import type { Sockets } from "../src/sockets";
import type { Spaces } from "../src/spaces";
import { TaskStore } from "../src/taskstore";
import type { Timers } from "../src/timers";
import { memSql } from "./sql";

const AGENT_GROUP = "100007";

// 总线按来源把没带群的事件归进 Agent 自己的群, 带了群的照原样
function setup() {
  const db = new TaskStore(memSql());
  const landed = new Map<string, Envelope>();
  const ingested: Envelope[] = [];
  const frames: unknown[] = [];
  const pipeline = {
    ingest: async (ev: Envelope) => {
      ingested.push(ev);
      const out = { ...ev, channel: ev.channel ?? AGENT_GROUP } as Envelope;
      landed.set(out.id, out);
      return out;
    },
  } as unknown as Pipeline;
  const sockets = { toV1Clients: (f: unknown) => frames.push(f), agentSockets: () => [], onlineAgents: () => new Set() } as unknown as Sockets;
  const timers = { set: async () => {}, clear: async () => {} } as unknown as Timers;
  const agents = new AgentService(db, sockets, pipeline, timers, {} as Spaces, (id) => landed.get(id)?.channel);
  return { agents, db, landed, ingested, frames };
}

test("任务归它的事件落进的群: 返回值, task 帧, 列表, 详情都带 channel (G11)", async () => {
  const { agents, ingested, frames } = setup();
  const task = await agents.op({ taskId: "t1", op: "create", title: "部署" }, { keyId: "k1", agent: "dev" });
  assert.equal(task.channel, AGENT_GROUP);
  await agents.op({ taskId: "t1", op: "wait", prompt: { question: "上线吗" } }, { keyId: "k1" });
  assert.equal(ingested[1]?.channel, AGENT_GROUP, "之后的任务事件留在同一个群");
  const taskFrames = frames.filter((f): f is { t: "task"; task: { channel?: string } } => (f as { t: string }).t === "task");
  assert.ok(taskFrames.length === 2 && taskFrames.every((f) => f.task.channel === AGENT_GROUP));
  assert.equal((await agents.list("waiting", 10))[0]?.channel, AGENT_GROUP);
  assert.equal((await agents.detail("t1", 10))?.task.channel, AGENT_GROUP);
});

test("早先落库没记群的任务, 读出来时按任务事件所在的群补上", async () => {
  const { agents, db, landed } = setup();
  db.saveTask({ id: "old", agent: "dev", title: "旧任务", state: "waiting", created: 1, updated: 2 });
  assert.equal((await agents.list("waiting", 10))[0]?.channel, undefined);
  landed.set(TASK_ENVELOPE_PREFIX + "old", { id: TASK_ENVELOPE_PREFIX + "old", channel: "100003" } as Envelope);
  assert.equal((await agents.list("waiting", 10))[0]?.channel, "100003");
  assert.equal((await agents.detail("old", 10))?.task.channel, "100003");
});

test("纯进度不入总线, 群照旧", async () => {
  const { agents, ingested } = setup();
  await agents.op({ taskId: "t2", op: "create", title: "同步" }, { keyId: null, agent: "probe" });
  const t = await agents.op({ taskId: "t2", op: "progress", progress: 0.5 }, { keyId: null });
  assert.equal(ingested.length, 1);
  assert.equal(t.channel, AGENT_GROUP);
});
