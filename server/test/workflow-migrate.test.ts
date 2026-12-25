import assert from "node:assert/strict";
import { test } from "node:test";
import { columnsOf } from "../src/schema";
import { WorkflowD1 } from "../src/workflow/d1";
import { FlowStore } from "../src/workflow/flow-store";
import { WF_FAIL_KEY, migrateHubWorkflow } from "../src/workflow/migrate";
import { WfStore } from "../src/workflow/store";
import { fakeD1 } from "./d1-fake";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// Hub 旧工作流表一次性搬进插件 D1 (#1440): 搬完 D1 内容与 Hub 一致, Hub 三张表删掉; 重跑 0 条 D1 语句; D1 出错时旧表留着, 记标记, 6 小时内不重试
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const BIG = 60_000;
// 旧版 FlowStore / WfStore 建表语句原样
const OLD_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS flow (id TEXT PRIMARY KEY, owner TEXT NOT NULL, channel TEXT NOT NULL, enabled INTEGER NOT NULL, keyword TEXT NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS flow_channel ON flow (channel)",
  "CREATE INDEX IF NOT EXISTS flow_owner ON flow (owner)",
  "CREATE TABLE IF NOT EXISTS flow_run (id TEXT PRIMARY KEY, flow TEXT NOT NULL, state TEXT NOT NULL, wait INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS flow_run_flow ON flow_run (flow, at)",
  "CREATE INDEX IF NOT EXISTS flow_run_wait ON flow_run (wait)",
  "CREATE TABLE IF NOT EXISTS wf_run (key TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL, gateway TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS wf_run_session ON wf_run (gateway, account, project)",
  "CREATE INDEX IF NOT EXISTS wf_run_pr ON wf_run (repo, number)",
];
const TABLES = ["flow", "flow_run", "wf_run"] as const;
const D1_OF = { flow: "aioa_flow", flow_run: "aioa_flow_run", wf_run: "aioa_wf_run" } as const;

function oldHub() {
  const hub = memSql();
  hub.exec("CREATE TABLE ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  for (const q of OLD_SCHEMA) hub.exec(q);
  const flow = { id: "fl_1", name: "日报", channel: "1001", owner: "u_in", enabled: true, graph: { nodes: [], edges: [] }, created: 1, updated: 2 };
  hub.exec("INSERT INTO flow VALUES (?, ?, ?, ?, ?, ?, ?)", flow.id, flow.owner, flow.channel, 1, "开工", 2, JSON.stringify(flow));
  // 一次运行的正文约 60 KB (Agent 输出), 单条语句文本只有占位符
  const run = { id: "fr_1", flow: "fl_1", name: "日报", channel: "1001", state: "running", steps: [{ node: "a", output: "它's 输出".repeat(BIG / 6) }], loops: {}, at: 3 };
  hub.exec("INSERT INTO flow_run VALUES (?, ?, ?, ?, ?, ?)", run.id, run.flow, run.state, 42, run.at, JSON.stringify(run));
  for (const n of [1, 2]) hub.exec("INSERT INTO wf_run VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", `o/r#7@${n}`, "o/r", 7, n === 1 ? "settled" : "started", "gw", "acc", `p${n}`, n === 1 ? "需改" : "", NOW - n, JSON.stringify({ key: `o/r#7@${n}`, n }));
  return hub;
}

const dump = (q: () => Record<string, unknown>[]) => JSON.stringify(q().map((r) => ({ ...r })));

test("迁移: 三张表的行原样进 D1 (60 KB 正文也行), Hub 表删掉; 存储经 ensure 读得到; 重跑 0 条 D1 语句", async () => {
  const hub = oldHub();
  const before = Object.fromEntries(TABLES.map((t) => [t, dump(() => hub.exec(`SELECT * FROM ${t} ORDER BY 1`).toArray() as Record<string, unknown>[])]));
  assert.ok(before.flow_run!.length > BIG, "正文确实很大");
  const f = fakeD1();
  const d = new WorkflowD1(f.d1, hub);
  const flows = new FlowStore(d);
  const wf = new WfStore(d);
  // 两个存储同时用, 迁移只跑一次
  const [flow, started] = await Promise.all([flows.flow("fl_1"), wf.started("gw", "acc", "p2")]);
  assert.equal(flow?.name, "日报");
  assert.equal((started as { n?: number } | null)?.n, 2);
  assert.equal((await flows.waiting(42))?.steps[0]?.output?.length, BIG);
  assert.deepEqual(d.migrated, { hubRead: 4, flows: 1, runs: 1, wfRuns: 2, d1Statements: 4 });
  for (const t of TABLES) {
    assert.equal(dump(() => f.db.prepare(`SELECT * FROM ${D1_OF[t]} ORDER BY 1`).all() as Record<string, unknown>[]), before[t], `${t} 内容一致`);
    assert.equal(columnsOf(hub, t).size, 0, `Hub 的 ${t} 已删`);
  }
  assert.equal(hub.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND (name LIKE 'flow%' OR name LIKE 'wf_run%')").toArray()[0]!.n, 0, "旧索引随表删掉");
  // 重跑 (新实例): Hub 只读 3 次 pragma 一行不写, D1 不再搬
  const m = meteredSql(hub);
  f.reset();
  assert.equal(await migrateHubWorkflow(m.sql, f.d1, NOW), null);
  assert.equal(f.statements(), 0);
  assert.equal(m.rowsWritten(), 0);
  assert.equal(m.log.length, TABLES.length);
});

test("D1 出错: Hub 旧表留着, 记失败标记, 6 小时内不重试, 过了再搬成功并清标记; 存储照样从 D1 读写", async () => {
  const hub = oldHub();
  const f = fakeD1();
  const real = f.d1.batch.bind(f.d1) as (s: D1PreparedStatement[]) => Promise<D1Result[]>;
  let broken = true;
  let tries = 0;
  const moving = (s: D1PreparedStatement[]) => s.some((x) => /INSERT OR REPLACE/.test((x as unknown as { _q: string })._q));
  // 建表的那一批放过, 搬数据的批次报错
  const batch = (s: D1PreparedStatement[]) => (moving(s) && (tries++, broken) ? Promise.reject(new Error("D1 挂了")) : real(s));
  const d1 = { prepare: f.d1.prepare.bind(f.d1), batch } as unknown as D1Database;
  const d = new WorkflowD1(d1, hub);
  const wf = new WfStore(d);
  assert.equal(await wf.get("o/r#7@1"), null, "迁移失败不拦读, 从 D1 读 (还是空的)");
  assert.equal(d.migrated, null);
  for (const t of TABLES) assert.ok(columnsOf(hub, t).size > 0, `${t} 留着`);
  const mark = () => hub.exec("SELECT v FROM ev_meta WHERE k = ?", WF_FAIL_KEY).toArray()[0]?.v;
  const at = mark() as number;
  assert.ok(at > 0, "记了失败时间");
  assert.equal(await migrateHubWorkflow(hub, d1, at + HOUR), null);
  assert.equal(tries, 1, "6 小时内不重试");
  broken = false;
  const rep = await migrateHubWorkflow(hub, d1, at + 6 * HOUR + 1);
  assert.deepEqual(rep && [rep.flows, rep.runs, rep.wfRuns], [1, 1, 2]);
  assert.equal(mark(), undefined, "成功后清掉标记");
  for (const t of TABLES) assert.equal(columnsOf(hub, t).size, 0);
  assert.equal((await wf.get("o/r#7@1"))?.key, "o/r#7@1");
});
