import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { MMB_PLUGIN, MMB_RUN, MMB_SNAP, MMB_WATCH, checkMmbReport, checkMmbWatch } = await import("@hx-aioa/protocol");
const { PDataStore } = await import("../src/plugins/pdata");
const { MmbService, nextSnap } = await import("../src/mmb/service");

const A = "u-owner";
const B = "u-bob";
const W = { title: "RTX 5080", kw: "RTX 5080", cat: "gpu", on: true };
const offer = (p: number) => ({ p, mall: "京东", title: "显卡 RTX 5080", url: "https://item.jd.com/1.html" });

function fake(enabled: string[]) {
  const pdata = new PDataStore(memSql());
  const pushed: string[] = [];
  const core = {
    pdata,
    kernel: { isEnabled: (uid: string) => enabled.includes(uid) },
    users: { ownerId: () => A },
    sockets: { clients: () => [] },
    l2a: { publish: (_u: string, _e: string, p: { coll: string }) => void pushed.push(p.coll) },
  };
  return { svc: new MmbService(() => core as never), pdata, pushed };
}

test("清单按账号隔离, 只给启用且打开的项", () => {
  const { svc, pdata } = fake([A]);
  pdata.put(A, MMB_PLUGIN, MMB_WATCH, "w1", 0, W);
  pdata.put(A, MMB_PLUGIN, MMB_WATCH, "w2", 0, { ...W, on: false });
  pdata.put(B, MMB_PLUGIN, MMB_WATCH, "w1", 0, W);
  pdata.put(A, MMB_PLUGIN, MMB_WATCH, "bad", 0, { title: "x" });
  assert.deepEqual(svc.jobs().map((j) => [j.uid, j.id]), [[A, "w1"]]);
});

test("回写: 进度与结果各推一次, 历史只在变价时加点, 跌 3% 提醒", () => {
  const { svc, pdata, pushed } = fake([A]);
  pdata.put(A, MMB_PLUGIN, MMB_WATCH, "w1", 0, { ...W, target: 9000 });
  const run = { state: "running" as const, i: 1, n: 3, cur: "w1", started: 1, at: 1 };
  assert.equal(svc.report({ uid: A, run, item: { id: "w1", state: "ok", offers: [offer(10000), offer(9999)] } }, 10), null);
  assert.deepEqual(pushed, [MMB_RUN, MMB_SNAP]);
  svc.report({ uid: A, item: { id: "w1", state: "ok", offers: [offer(9999)] } }, 20);
  const s1 = pdata.get(A, MMB_PLUGIN, MMB_SNAP, "w1")!.body as { hist: unknown[]; best: { p: number }; low: number };
  assert.equal(s1.hist.length, 1);
  const alert = svc.report({ uid: A, item: { id: "w1", state: "ok", offers: [offer(8999)] } }, 30);
  assert.ok(alert && alert.from === 9999 && alert.to === 8999 && alert.target === 9000);
  const s2 = pdata.get(A, MMB_PLUGIN, MMB_SNAP, "w1")!.body as { hist: unknown[]; prev: number; low: number };
  assert.equal(s2.hist.length, 2);
  assert.equal(s2.prev, 9999);
  assert.equal(s2.low, 8999);
});

test("没启用的账号不写库", () => {
  const { svc, pdata } = fake([]);
  pdata.put(B, MMB_PLUGIN, MMB_WATCH, "w1", 0, W);
  svc.report({ uid: B, item: { id: "w1", state: "ok", offers: [offer(1)] } });
  assert.equal(pdata.get(B, MMB_PLUGIN, MMB_SNAP, "w1"), null);
});

test("没结果时保留历史最低", () => {
  const prev = nextSnap(null, { id: "w", state: "ok", offers: [offer(5)] }, 1);
  const next = nextSnap(prev, { id: "w", state: "no_match", offers: [] }, 2);
  assert.equal(next.low, 5);
  assert.equal(next.best, undefined);
  assert.equal(next.prev, 5);
});

test("校验", () => {
  assert.equal(checkMmbWatch(W), null);
  assert.ok(checkMmbWatch({ ...W, min: 10, max: 1 }));
  assert.ok(checkMmbReport({ uid: A }));
  assert.ok(checkMmbReport({ uid: A, item: { id: "w", state: "ok", offers: [{ p: 1, mall: "京东", title: "t", url: "javascript:1" }] } }));
  assert.equal(checkMmbReport({ uid: A, item: { id: "w", state: "ok", offers: [offer(1)] } }), null);
});

test("导入: 校验不过或已存在的跳过", () => {
  const { svc, pdata } = fake([A]);
  pdata.put(A, MMB_PLUGIN, MMB_WATCH, "w1", 0, W);
  const n = svc.seed(A, [{ id: "w1", watch: W }, { id: "w2", watch: W as never }, { id: "w3", watch: { title: "x" } as never }, { id: "../x", watch: W as never }]);
  assert.equal(n, 1);
  assert.ok(pdata.get(A, MMB_PLUGIN, MMB_WATCH, "w2"));
});
