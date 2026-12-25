import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOW_SOURCE_TYPE, PATH_WORKFLOW_REVIEW, WF_SIG_HEADER, WF_TS_HEADER, type CtxGrant, type CtxGrantTarget, type EventInput, type FlowGraph, type FlowItem, type MsgCardPart, type Project, type WfRun } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { hmac } from "../src/auth";
import type { Core } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { replyArchive } from "../src/ctx/grant-points";
import { eventText } from "../src/event-text";
import { ApiFail } from "../src/http";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { WorkflowD1 } from "../src/workflow/d1";
import { FLOW_ROUTES } from "../src/workflow/flow-api";
import { flowKeyword } from "../src/workflow/flow-run";
import { FlowStore } from "../src/workflow/flow-store";
import { handleWorkflowHook } from "../src/workflow/hook";
import { WfStore } from "../src/workflow/store";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { meteredSql } from "./metered";

// 工作流数据只进插件自己的 D1 (#1440): 用户工作流与评审两条路径上, Hub 库一条语句都不碰 flow / flow_run / wf_run, 评审路径 Hub 写 0 行; 顺带量出 D1 每次操作的读写行数 (CF 评审用)
const OLD_TABLES = /\b(flow|flow_run|wf_run)\b/i;
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const tick = () => new Promise((r) => setTimeout(r, 20));
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];
const node = (id: string, type: string, values: Record<string, unknown> = {}) => ({ id, type, x: 0, y: 0, values });
const edge = (from: string, pin: string, to: string) => ({ id: `${from}.${pin}-${to}`, from: { node: from, pin }, to: { node: to, pin: "in" } });
type Row = { op: string; statements: number; read: number; written: number };

// 每次操作前清零, 操作后记一行
function meter(f: ReturnType<typeof fakeD1>) {
  const rows: Row[] = [];
  return {
    rows,
    async op<T>(op: string, fn: () => Promise<T>): Promise<T> {
      f.reset();
      const out = await fn();
      rows.push({ op, statements: f.statements(), read: f.read(), written: f.written() });
      return out;
    },
  };
}

const hubTables = (sql: SqlStorage) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE name IN ('flow', 'flow_run', 'wf_run')").toArray();

function flowSetup() {
  const m = meteredSql();
  const f = fakeD1();
  const t = chatCore([ISSUER, PEER], m.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const flows = new FlowStore(new WorkflowD1(f.d1, m.sql));
  const sent: { text: string }[] = [];
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string; text: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId ?? "p_new", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, flows, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  const fromInput = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, fixed) => fromInput(input, origin, fixed ?? ROUTE_ROOM);
  t.core.pipeline.onSaved = (ev) => {
    ctx.onSaved(ev);
    void flowKeyword(t.core, ev);
  };
  const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, projectId: string) => {
    const target: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId };
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const req = (method: string, path: string, body?: unknown) =>
    call(t.core, FLOW_ROUTES, memberWho(ISSUER), method, path, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  const say = async (from: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1 });
    await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
  };
  const reply = async (i: number, text: string) => {
    assert.equal(await ctx.bridged("gw", `m${i}`, md(text), true), true);
    await ctx.bridgeEnd("gw", `m${i}`);
    await tick();
  };
  const fromFlow = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 100).filter((e) => e.source?.type === FLOW_SOURCE_TYPE);
  return { m, f, t, flows, sent, grant, req, say, reply, fromFlow };
}

test("用户工作流全路径: 建, 关键词触发, 两步 Agent 落定, 跑完, 等我确认后停止; Hub 不碰旧表, 数据都在 D1", async () => {
  const s = flowSetup();
  const d = meter(s.f);
  const a = await s.grant("调研", "pa");
  const b = await s.grant("开发", "pb");
  const made = await d.op("建工作流 (POST)", () => s.req("POST", "/api/v1/flows", { name: "日报", channel: G1 }));
  const id = (made.body.flow as FlowItem).id;
  const graph: FlowGraph = {
    nodes: [node("trigger", "wf.trigger", { mode: "keyword", keyword: "开工" }), node("a", "wf.agent", { agent: a, prompt: "调研: {{触发}}" }), node("b", "wf.agent", { agent: b, prompt: "{{输入}}" }), node("p", "wf.post", { text: "总结: {{输入}}" })],
    edges: [edge("trigger", "then", "a"), edge("a", "then", "b"), edge("b", "then", "p")],
  };
  assert.equal((await d.op("保存工作流 (PUT 图)", () => s.req("PUT", `/api/v1/flows/${id}`, { graph }))).status, 200);
  await d.op("列本群工作流 (1 个)", () => s.req("GET", `/api/v1/flows?channel=${G1}`));
  await d.op("群消息不含关键词 (缓存未命中)", () => s.say(PEER, "今天天气不错"));
  await d.op("群消息不含关键词 (缓存命中)", () => s.say(PEER, "还是不错"));
  s.f.reset();
  await s.say(PEER, "开工: 修登录");
  await s.reply(1, "要改三处");
  await s.reply(2, "改好了");
  d.rows.push({ op: "一次运行: 关键词触发 + 2 个 Agent 步骤 + 发群", statements: s.f.statements(), read: s.f.read(), written: s.f.written() });
  assert.equal(eventText(s.fromFlow().at(-1)!), "总结: 改好了");
  const run = (await s.flows.runs(id, 1))[0]!;
  assert.deepEqual([run.state, run.steps.map((x) => x.state)], ["done", ["done", "done", "done"]]);
  await d.op("别的桥接回合落定 (不是工作流在等)", () => s.reply(1, "迟到的"));

  const conf = await s.req("POST", "/api/v1/flows", { name: "二号", channel: G1 });
  const id2 = (conf.body.flow as FlowItem).id;
  await s.req("PUT", `/api/v1/flows/${id2}`, { graph: { nodes: [node("trigger", "wf.trigger"), node("c", "wf.confirm"), node("p", "wf.post", { text: "放行了" })], edges: [edge("trigger", "then", "c"), edge("c", "then", "p")] } });
  const started = await s.req("POST", `/api/v1/flows/${id2}/run`, {});
  const r2 = started.body.run as { id: string; state: string };
  assert.equal(r2.state, "waiting");
  assert.equal((await s.req("POST", `/api/v1/flows/${id2}/run`, {})).status, 409, "同一工作流同时只跑一次");
  assert.equal((await d.op("停在确认时点停止", () => s.req("POST", `/api/v1/flow-runs/${r2.id}/stop`))).status, 200);
  assert.equal((await s.flows.run(r2.id))?.state, "stopped");

  const touched = s.m.log.filter((x) => OLD_TABLES.test(x.q));
  assert.deepEqual(touched, [], "Hub 上没有一条语句碰 flow / flow_run / wf_run");
  assert.deepEqual(hubTables(s.m.base), [], "Hub 库里没有这三张表");
  const inD1 = (t: string) => (s.f.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  assert.deepEqual([inD1("aioa_flow"), inD1("aioa_flow_run")], [2, 2]);
  console.table(d.rows);
});

test("并发: 同一工作流两次起跑只进一条开着的运行 (insert 一条语句判)", async () => {
  const f = fakeD1();
  const store = new FlowStore(new WorkflowD1(f.d1));
  const run = (id: string) => ({ id, flow: "fl_1", name: "x", channel: G1, trigger: { mode: "manual" as const, text: "", by: ISSUER }, state: "running" as const, steps: [], loops: {}, at: 1 });
  const got = await Promise.all([store.insert(run("fr_a")), store.insert(run("fr_b"))]);
  assert.deepEqual(got.sort(), [false, true]);
  assert.equal(await store.insert(run("fr_a")), false, "同 id 不再写");
  await store.put({ ...run("fr_a"), state: "done" });
  await store.put({ ...run("fr_b"), state: "done" });
  assert.equal(await store.insert(run("fr_c")), true, "上一次落定后能再跑");
});

// 评审路径 (#769) 的装配同 workflow-review.test.ts
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const SECRET = "wf_secret";
const NOW = 1_800_000_000_000;
const GW = "gw1";
const ACC = "acc1";
const REVIEWER = "ctx_rev";
const AUTHOR = "ctx_author";
const sha = (n: number) => `${n}`.repeat(40).slice(0, 40);
const grantOf = (id: string, uid: string, target: CtxGrant["target"]): CtxGrant => ({ id, name: id, uid, kind: "cloud-user", scope: { kind: "room", channel: G1 }, perms: ["read"], triggers: [], prefix: "hxc", created: 1, expires: NOW * 2, target }) as CtxGrant;

test("评审路径: 开评审, 重复, 需改回滚, 再一次通过; Hub 写 0 行, 不碰旧表", async () => {
  const m = meteredSql();
  const f = fakeD1();
  const d = meter(f);
  const grants: Record<string, CtxGrant> = { [REVIEWER]: grantOf(REVIEWER, "u_rev", { gateway: GW, agentId: "bot", accountId: ACC }), [AUTHOR]: grantOf(AUTHOR, "u_dev", { gateway: "gw2", agentId: "dev", accountId: "acc2", projectId: "p_dev" }) };
  let project = 0;
  const sent: unknown[] = [];
  const send = { plugin: "cloud", run: async (x: { projectId?: string; accountId?: string }) => (sent.push(x), { accountId: x.accountId, projectId: x.projectId ?? `p${++project}` }) };
  const core = {
    env: { WORKFLOW_HOOK_SECRET: SECRET },
    workflow: new WfStore(new WorkflowD1(f.d1, m.sql)),
    prompts: DEFAULT_BOOK,
    pipeline: { fromInput: async () => undefined },
    ctx: { store: { grant: (id: string) => grants[id] ?? null } },
    l2a: { aspects: (p: string) => (p === "agent.session.send" ? [send] : []) },
  } as unknown as Core;
  const handoff = (n: number) => ({ pr: { repo: "o/r", number: 770, sha: sha(n), url: "u", title: "t", body: "b", author: "hx" }, diff: "d", diffTruncated: false, files: [], issues: [], shots: [], gates: { ui: false, billing: false, newFiles: [] }, reviewer: REVIEWER, alert: "100011", authorSession: AUTHOR });
  const post = async (body: unknown) => {
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(NOW / 1000));
    const headers = { [WF_TS_HEADER]: ts, [WF_SIG_HEADER]: `sha256=${await hmac(SECRET, `${ts}.${raw}`)}` };
    const res = await handleWorkflowHook(core, new Request(`https://aioa.test${PATH_WORKFLOW_REVIEW}`, { method: "POST", body: raw, headers }), NOW);
    return (await res.json()) as { duplicate?: boolean; run?: WfRun };
  };
  const reply = (run: WfRun, text: string) => replyArchive(core, { uid: "u_rev", gateway: GW, accountId: ACC, projectId: run.session.projectId, text, status: "done" });
  const first = await d.op("开评审 (hook, 新开对话)", () => post(handoff(1)));
  assert.equal((await d.op("同一 sha 再来 (duplicate)", () => post(handoff(1)))).duplicate, true);
  await d.op("网关普通回复 (不是评审对话)", () => replyArchive(core, { uid: "u_rev", gateway: GW, accountId: ACC, projectId: "p_other", text: "x", status: "done" }));
  await d.op("评审落定: 需改 (切段 + 回滚 + 记去向)", () => reply(first.run!, "## 代码评审\n少了单测\n结论: 需改"));
  const second = await post(handoff(2));
  await d.op("评审落定: 通过", () => reply(second.run!, "## 代码评审\n没问题\n结论: 通过"));
  const rows = f.db.prepare("SELECT key, verdict, state FROM aioa_wf_run ORDER BY key").all() as { verdict: string; state: string }[];
  assert.deepEqual(rows.map((r) => [r.verdict, r.state]), [["需改", "settled"], ["通过", "settled"]]);
  assert.equal(sent.length, 3, "开两次对话 + 一次回滚");
  assert.equal(m.rowsWritten(), 0, "评审路径 Hub 写 0 行");
  assert.deepEqual(m.log.filter((x) => OLD_TABLES.test(x.q)), [], "Hub 上没有一条语句碰旧表");
  assert.deepEqual(hubTables(m.base), []);
  console.table(d.rows);
});
