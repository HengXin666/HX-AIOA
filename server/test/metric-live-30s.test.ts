import assert from "node:assert/strict";
import { test } from "node:test";
import { METRIC_LIVE_INTERVAL_MS, type DemandFrame } from "@hx-aioa/protocol";
import { MetricRouter } from "../src/metrics";
import type { Attachment } from "../src/sockets";
import { memSql } from "./sql";

// #1427 (#1423 Q5): 有人看总览时探针按 Hub 下发的 demand.intervalMs 推 metric 帧, 每帧一次 DO 请求; 改前 5 秒 (720 次/时/台)
const HOUR_MS = 3_600_000;

function sock(att: Attachment) {
  let a = att;
  const sent: unknown[] = [];
  const ws = {
    deserializeAttachment: () => a,
    serializeAttachment: (v: Attachment) => void (a = v),
    send: (t: string) => void sent.push(JSON.parse(t)),
  } as unknown as WebSocket;
  return { ws, sent };
}

test("有人看主机: demand 帧 intervalMs 30 秒, 看 1 小时每台 ws metric ≤120 次", () => {
  const probe = sock({ device: "probe-h1", proto: "v1", role: "probe", offer: ["h1"] } as Attachment);
  const viewer = sock({ device: "web-1", proto: "v1", role: "client", watch: ["h1"] } as Attachment);
  const router = new MetricRouter(() => [probe.ws, viewer.ws], memSql());
  router.rebalance();
  const demand = probe.sent.find((f) => (f as { t?: string }).t === "demand") as DemandFrame | undefined;
  assert.deepEqual(demand, { t: "demand", subjects: ["h1"], intervalMs: 30_000 });
  assert.equal(METRIC_LIVE_INTERVAL_MS, 30_000);
  const perHour = Math.ceil(HOUR_MS / demand!.intervalMs);
  assert.ok(perHour <= 120, `每台每小时 ${perHour} 帧`);
  console.log(`# 量化 #1427: 看 1 小时每台 ws metric 改前 ${HOUR_MS / 5000} 次 → 改后 ${perHour} 次`);
});
