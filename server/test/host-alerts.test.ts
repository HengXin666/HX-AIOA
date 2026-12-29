import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTICE_SOURCE_ID, SYSTEM_CHANNEL, navHref, type EventEnvelope, type HostFrame, type RouteInfo } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { hostForget } from "../src/host-alerts";
import { releaseWs } from "../src/hub-release";
import { MetricRouter } from "../src/metrics";
import { probeFrame } from "../src/probe-frames";
import type { Attachment } from "../src/sockets";
import { chatCore } from "./chat-core";

// 主机离线 / 恢复与磁盘高占用进主人的铃铛 (经 notice.emit): 状态翻转才发或原地改, 闭环静默, 同一台主机同一件事只有一条
type ProbeWs = WebSocket & { a: Attachment };

function hostWorld(sql?: SqlStorage) {
  const t = chatCore([], sql);
  const probes: ProbeWs[] = [];
  const metrics = new MetricRouter(() => probes, t.sql);
  const routes: RouteInfo[] = [];
  const real = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, fixed) => (fixed && routes.push(fixed), real(input, origin, fixed));
  Object.assign(t.core, { metrics, files: { track: async () => {} }, terms: { release() {} }, agentGui: { watchHost: (_ws: WebSocket, apply: () => void) => apply(), probeGone() {} }, agents: { broadcastAgents() {} } });
  const core = t.core as Core;
  const connect = (subject: string): ProbeWs => {
    const ws = {
      a: { role: "probe", device: `probe-${subject}`, offer: [subject] } as Attachment,
      deserializeAttachment: () => ws.a,
      serializeAttachment: (v: Attachment) => void (ws.a = v),
      send() {},
    } as unknown as ProbeWs;
    probes.push(ws);
    return ws;
  };
  const frame = (ws: ProbeWs, subject: string, disk?: number) => {
    const f: HostFrame = { t: "host", subject, info: { pv: 21 }, ...(disk !== undefined ? { last: { ts: Date.now(), values: { disk } } } : {}) };
    return probeFrame(core, ws, ws.a, f);
  };
  const drop = async (ws: ProbeWs) => {
    await releaseWs(core, ws);
    probes.splice(probes.indexOf(ws), 1);
  };
  const notices = async () => ((await t.store.inChannel(SYSTEM_CHANNEL, 0, 100)) as EventEnvelope[]).filter((e) => e.source.id === NOTICE_SOURCE_ID && !e.deleted);
  return { core, connect, frame, drop, notices, routes, sql: t.sql };
}

const ringing = (r: RouteInfo) => r.channels.some((c) => c !== "ws");

test("探针断开: 主人收件箱一条要我知道的离线提醒, 响, 点开去主机详情", async () => {
  const w = hostWorld();
  const ws = w.connect("nas");
  await w.frame(ws, "nas", 40);
  assert.equal((await w.notices()).length, 0, "在线且磁盘正常不发");
  await w.drop(ws);
  const [n, ...rest] = await w.notices();
  assert.equal(rest.length, 0);
  assert.equal(n!.data.title, "主机: nas 离线");
  assert.match(n!.data.summary ?? "", /^最后在线 /);
  assert.equal(n!.priority, "need_me");
  assert.ok(!n!.resolved);
  assert.equal(n!.data.url, "/#/res/hosts/nas");
  assert.equal(navHref(n!.data.open!), "/#/res/hosts/nas");
  assert.ok(ringing(w.routes.at(-1)!), "离线提醒响");
});

test("重连: 同一条原地改成已恢复与离线时长并闭环, 静默", async () => {
  const w = hostWorld();
  const ws = w.connect("nas");
  await w.frame(ws, "nas");
  await w.drop(ws);
  const id = (await w.notices())[0]!.id;
  const sent = w.routes.length;
  await w.frame(w.connect("nas"), "nas");
  const all = await w.notices();
  assert.equal(all.length, 1);
  assert.equal(all[0]!.id, id, "原地改同一条");
  assert.ok(all[0]!.resolved);
  assert.match(all[0]!.data.title, /已恢复, 离线 \d+ 分钟$/);
  assert.equal(w.routes.length, sent + 1);
  assert.ok(!ringing(w.routes.at(-1)!), "闭环不响");
  await w.frame(w.connect("nas"), "nas");
  assert.equal(w.routes.length, sent + 1, "已恢复的主机后续帧不再写");
});

test("来回掉线两次: 始终只有一条离线提醒", async () => {
  const w = hostWorld();
  for (let i = 0; i < 2; i++) {
    const ws = w.connect("pi");
    await w.frame(ws, "pi");
    await w.drop(ws);
  }
  let all = await w.notices();
  assert.equal(all.length, 1);
  assert.ok(!all[0]!.resolved, "第二次掉线重新打开同一条");
  await w.frame(w.connect("pi"), "pi");
  all = await w.notices();
  assert.equal(all.length, 1);
  assert.ok(all[0]!.resolved);
});

test("磁盘 91 开一条, 92 不再发, 87 仍开着, 80 原地闭环静默", async () => {
  const w = hostWorld();
  const ws = w.connect("nas");
  await w.frame(ws, "nas", 91);
  let all = await w.notices();
  assert.equal(all.length, 1);
  assert.equal(all[0]!.data.title, "主机: nas 磁盘 91%");
  assert.equal(all[0]!.data.url, "/#/res/hosts/nas/disk");
  assert.ok(ringing(w.routes.at(-1)!));
  const sent = w.routes.length;
  await w.frame(ws, "nas", 92);
  await w.frame(ws, "nas", 87);
  assert.equal(w.routes.length, sent, "开着时不重发, 85 以上不闭环");
  await w.frame(ws, "nas", 80);
  all = await w.notices();
  assert.equal(all.length, 1);
  assert.ok(all[0]!.resolved);
  assert.ok(!ringing(w.routes.at(-1)!));
  await w.frame(ws, "nas", 93);
  all = await w.notices();
  assert.equal(all.length, 1, "再超限还是同一条");
  assert.ok(!all[0]!.resolved);
});

test("删除主机: 开着的离线与磁盘提醒都闭环", async () => {
  const w = hostWorld();
  const ws = w.connect("old");
  await w.frame(ws, "old", 95);
  await w.drop(ws);
  assert.equal((await w.notices()).filter((n) => !n.resolved).length, 2);
  await hostForget(w.core, "old");
  const all = await w.notices();
  assert.equal(all.length, 2);
  assert.ok(all.every((n) => n.resolved));
  assert.ok(!ringing(w.routes.at(-1)!));
});

test("Hub 回收后内存清空: 按通知本身补回状态, 重连照样闭环而不新开", async () => {
  const a = hostWorld();
  const ws = a.connect("nas");
  await a.frame(ws, "nas", 96);
  await a.drop(ws);
  // 同一份库, 新的 core (内存状态为空)
  const b = hostWorld(a.sql);
  await b.frame(b.connect("nas"), "nas", 50);
  const all = await b.notices();
  assert.equal(all.length, 2);
  assert.ok(all.every((n) => n.resolved), "离线与磁盘都按库里开着的那条闭环");
});
