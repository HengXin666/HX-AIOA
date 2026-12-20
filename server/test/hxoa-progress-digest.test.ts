import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHxoaActivity, progressFace, type HxoaActivity, type Mapping, type MappingStatus, type ProgressCard } from "@hx-aioa/protocol";
import { obsOfStatus } from "../src/hxoa/cards";

// 进度卡写成人话 (#861): 活动里的计划项, done 说明与最近动作经切点 workspace.progress.digest 进卡片, 不出 start 这类原始事件名
const T0 = Date.parse("2026-12-20T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const M: Mapping = { id: "m1", scope: { kind: "room", channel: "dev" }, conn: "c1", ws: "w1", owner: "u1", created: 0 };
const S: MappingStatus = { online: true, checkedAt: T0, agents: [{ tok: "t1", name: "Codex", state: "working", planStep: 1, planTotal: 3, ckpt: { phase: "step", decision: "start", at: iso(T0 - 1000) } }] };
const raw = {
  now: iso(T0),
  agents: [
    {
      id: "t1:", ws: "w1", home: false, tok: "t1", label: "Codex", agent: "", state: "working", ops: 9, writes: 2, files: [], repos: [], started: iso(T0 - 600_000), last: iso(T0 - 1000), spark: [], attention: [],
      ckpt: { phase: "step", decision: "start", at: iso(T0 - 1000) },
      recent: [
        { id: 5, at: iso(T0 - 1000), op: "ckpt", act: "step", target: "start" },
        { id: 4, at: iso(T0 - 5000), op: "write", act: "patch", target: "client/web/src/ui/chat/ProgressCard.tsx" },
      ],
      steps: [
        { id: "a5", title: "读出 hxoad 的进度字段", note: "活动解析补上 steps", state: "done", src: "plan" },
        { id: "a6", title: "进度卡写成人话", state: "current", src: "plan" },
        { id: "a7", title: "侧栏展开运行中 Agent", state: "pending", src: "plan" },
        { title: "bogus" },
      ],
    },
  ],
};

test("活动里的计划项, 上一步与最近动作进卡片", () => {
  const act = parseHxoaActivity(raw) as HxoaActivity;
  assert.equal(typeof act, "object");
  assert.equal(act.agents[0]!.steps?.length, 3, "认不出的一项丢掉, 整份活动不作废");
  const [o] = obsOfStatus(M, S, act);
  assert.deepEqual(o!.digest?.step, { done: 1, total: 3, title: "进度卡写成人话" });
  assert.deepEqual(o!.digest?.prev, { title: "读出 hxoad 的进度字段", note: "活动解析补上 steps" });
  assert.equal(o!.digest?.act?.text, "改了 chat/ProgressCard.tsx");
  const card: ProgressCard = { issue: 861, agent: "Codex", state: "working", origin: "group", step: o!.digest!.step, prev: o!.digest!.prev, act: o!.digest!.act, ckpt: { phase: "step", text: "start", at: T0 }, at: T0 };
  const f = progressFace(card);
  assert.equal(JSON.stringify(f).includes('"start"'), false, "卡上没有 start");
  assert.deepEqual([f.plan?.step, f.ckpt?.label, f.now?.text], ["进度卡写成人话", "上一步", "改了 chat/ProgressCard.tsx"]);
});
