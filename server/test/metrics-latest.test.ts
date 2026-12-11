import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_METRICS_LATEST, type MetricLatest } from "@hx-aioa/protocol";
import { EVENT_ROUTES } from "../src/api-events";
import type { Core, Principal } from "../src/core";
import { MetricRouter } from "../src/metrics";
import { OWNER_UID, call, user } from "./chat-core";
import { memSql } from "./sql";

// 铃铛数据道 (#270): metrics/latest 不带 subjects 时给全部主体的最新值, 落库的与只在内存的都算
const owner: Principal = { owner: true, user: user(OWNER_UID) };

test("metrics/latest 不带 subjects 返回全部主体", async () => {
  const sql = memSql();
  new MetricRouter(() => [], sql).ingest("nas", { values: { cpu: 10 } }, Date.now());
  const metrics = new MetricRouter(() => [], sql);
  metrics.ingest("vps", { values: { mem: 40 } }, 1);
  const core = { metrics } as unknown as Core;
  const all = (await call(core, EVENT_ROUTES, owner, "GET", PATH_METRICS_LATEST)).body as { metrics: Record<string, MetricLatest> };
  assert.deepEqual(Object.keys(all.metrics).sort(), ["nas", "vps"]);
  assert.equal(all.metrics.nas?.values.cpu, 10);
  const one = (await call(core, EVENT_ROUTES, owner, "GET", `${PATH_METRICS_LATEST}?subjects=vps`)).body as { metrics: Record<string, MetricLatest> };
  assert.deepEqual(Object.keys(one.metrics), ["vps"]);
});
