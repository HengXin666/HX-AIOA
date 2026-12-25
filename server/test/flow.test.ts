import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOW_SOURCE_TYPE, ctxMention, flowConfirmOf, flowNext, flowSpec, judgeExit, parseFlowGraph, renderFlowText, type CtxGrantTarget, type EventInput, type FlowGraph, type FlowItem, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { eventText } from "../src/event-text";
import { FLOW_ROUTES } from "../src/workflow/flow-api";
import { flowKeyword } from "../src/workflow/flow-run";
import { WorkflowD1 } from "../src/workflow/d1";
import { FlowStore } from "../src/workflow/flow-store";
import { fakeD1 } from "./d1-fake";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// 用户工作流 (#819) 的验收: 只有创建者改, 群成员可看, 群外看不到; A → B → 发到群 依次 @ 并把 A 的回复带给 B; 判断分支与回线上限; 关键词触发; 停止与等我确认
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const OUT = "u_out";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];

function setup() {
  const t = chatCore([ISSUER, PEER, OUT]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const flows = new FlowStore(new WorkflowD1(fakeD1().d1));
  const sent: { projectId?: string; accountId?: string; text: string }[] = [];
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string; accountId?: string; text: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId ?? "p_new", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, flows, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  // 测试的 Core 没有路由规则: 没给固定路由的 (工作流发的) 也按群消息推
  const fromInput = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, fixed) => fromInput(input, origin, fixed ?? ROUTE_ROOM);
  t.core.pipeline.onSaved = (ev) => {
    ctx.onSaved(ev);
    void flowKeyword(t.core, ev);
  };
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
  const req = async (who: Principal, method: string, path: string, body?: unknown) => {
    try {
      return await call(t.core, FLOW_ROUTES, who, method, path, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  const say = async (from: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1 });
    await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
  };
  const group = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 100);
  const fromFlow = () => group().filter((e) => e.source?.type === FLOW_SOURCE_TYPE);
  // 网关回了第 i 条转发 (m<i>) 并落定这一回合
  const reply = async (i: number, text: string) => {
    assert.equal(await ctx.bridged("gw", `m${i}`, md(text), true), true);
    await ctx.bridgeEnd("gw", `m${i}`);
    await tick();
  };
  const make = async (graph: FlowGraph, name = "日报") => {
    const made = await req(memberWho(ISSUER), "POST", "/api/v1/flows", { name, channel: G1 });
    assert.equal(made.status, 200);
    const id = (made.body.flow as FlowItem).id;
    assert.equal((await req(memberWho(ISSUER), "PUT", `/api/v1/flows/${id}`, { graph })).status, 200);
    return id;
  };
  const runOf = async (flow: string) => (await flows.runs(flow, 1))[0]!;
  return { ...t, ctx, flows, sent, grant, req, say, group, fromFlow, reply, make, runOf };
}

const node = (id: string, type: string, values: Record<string, unknown> = {}, x = 0) => ({ id, type, x, y: 0, values });
const edge = (from: string, pin: string, to: string) => ({ id: `${from}.${pin}-${to}`, from: { node: from, pin }, to: { node: to, pin: "in" } });

test("协议: 图在边界解析, 判断取最后出现的词, 模板换变量, 一个出口连几条走第一条", () => {
  const ok = { nodes: [node("t", "wf.trigger"), node("a", "wf.agent"), node("b", "wf.post")], edges: [edge("t", "then", "a"), edge("t", "then", "b")] };
  const g = parseFlowGraph({ ...ok, comments: [1], nodes: ok.nodes.map((n) => ({ ...n, junk: 1 })) });
  assert.ok(typeof g !== "string");
  assert.deepEqual(Object.keys(g.nodes[0]!).sort(), ["id", "type", "values", "x", "y"], "不认的字段丢掉");
  assert.equal(flowNext(g, "t", "then")?.id, "a", "本期不做并行: 走第一条");
  assert.equal(flowNext(g, "a", "then"), null);
  assert.match(String(parseFlowGraph({ nodes: [node("a", "wf.agent")], edges: [] })), /只有一个触发/);
  assert.match(String(parseFlowGraph({ nodes: [node("t", "wf.trigger"), node("x", "wf.nope")], edges: [] })), /认得的 type/);
  assert.match(String(parseFlowGraph({ nodes: ok.nodes, edges: [edge("a", "then", "t")] })), /从出口连到进线/, "触发没有进线");
  assert.match(String(parseFlowGraph({ nodes: ok.nodes, edges: [edge("a", "pass", "b")] })), /从出口连到进线/, "Agent 节点没有 pass 出口");
  const j = flowSpec({ type: "wf.judge", values: { maxLoops: 99 } });
  assert.ok(j.kind === "judge");
  assert.equal(j.maxLoops, 10, "回线上限封顶");
  assert.equal(judgeExit(j, "结论: 通过"), "pass");
  assert.equal(judgeExit(j, "原先需改, 现在通过"), "pass");
  assert.equal(judgeExit(j, "通过了两处, 还有一处需改"), "changes");
  assert.equal(judgeExit(j, "看不出"), "other");
  assert.equal(renderFlowText("{{触发}} / {{输入}} / {{输入}}", { input: "A", trigger: "T" }), "T / A / A");
  assert.deepEqual(flowSpec({ type: "wf.agent" }), { kind: "agent", agent: "", prompt: "{{输入}}", session: "resume" }, "缺的参数取默认");
});

test("工作流存取: 群成员能建能看, 只有创建者改, 群外的人看不到; 图不对 400", async () => {
  const t = setup();
  const made = await t.req(memberWho(ISSUER), "POST", "/api/v1/flows", { name: "日报", channel: G1 });
  const flow = made.body.flow as FlowItem;
  assert.equal(flow.owner, ISSUER);
  assert.equal(flow.graph.nodes.length, 1, "新建只有一个手动触发");
  assert.equal(flow.trigger, "manual");
  const mine = (await t.req(memberWho(PEER), "GET", `/api/v1/flows?channel=${G1}`)).body.flows as FlowItem[];
  assert.deepEqual(mine.map((f) => [f.name, f.canEdit]), [["日报", false]], "群成员看得到, 不能改");
  assert.equal((await t.req(memberWho(PEER), "GET", `/api/v1/flows/${flow.id}`)).status, 200);
  assert.equal((await t.req(memberWho(PEER), "PUT", `/api/v1/flows/${flow.id}`, { name: "改名" })).status, 403, "别人改不了");
  assert.equal((await t.req(memberWho(PEER), "DELETE", `/api/v1/flows/${flow.id}`)).status, 403, "别人删不了");
  assert.equal((await t.req(memberWho(PEER), "POST", `/api/v1/flows/${flow.id}/run`, {})).status, 403, "别人跑不了");
  assert.equal((await t.req(memberWho(OUT), "GET", `/api/v1/flows/${flow.id}`)).status, 404, "群外的人按不存在答");
  assert.equal((await t.req(memberWho(OUT), "GET", `/api/v1/flows?channel=${G1}`)).status, 403);
  assert.equal((await t.req(memberWho(OUT), "POST", "/api/v1/flows", { name: "x", channel: G1 })).status, 400, "不在的群建不了");
  assert.equal((await t.req(memberWho(ISSUER), "PUT", `/api/v1/flows/${flow.id}`, { graph: { nodes: [], edges: [] } })).status, 400, "没有触发的图不收");
  assert.equal((await t.req(memberWho(ISSUER), "PUT", `/api/v1/flows/${flow.id}`, { name: "晨报", enabled: false })).status, 200);
  assert.deepEqual(((await t.req(memberWho(ISSUER), "GET", "/api/v1/flows")).body.flows as FlowItem[]).map((f) => [f.name, f.enabled, f.canEdit]), [["晨报", false, true]], "设置里列我建的全部");
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${flow.id}/run`, {})).status, 409, "关着不能跑");
  assert.equal((await t.req(memberWho(ISSUER), "DELETE", `/api/v1/flows/${flow.id}`)).status, 200);
  assert.equal((await t.req(memberWho(ISSUER), "GET", `/api/v1/flows/${flow.id}`)).status, 404);
});

test("运行: 手动跑 A → B → 发到群, 群里依次 @A (带提示词), @B ({{输入}} 换成 A 的回复), 最后一条总结; 运行记录逐步落定", async () => {
  const t = setup();
  const a = await t.grant("调研", "pa");
  const b = await t.grant("开发", "pb");
  const id = await t.make({
    nodes: [node("trigger", "wf.trigger", { mode: "manual" }), node("a", "wf.agent", { agent: a, prompt: "调研: {{触发}}" }), node("b", "wf.agent", { agent: b, prompt: "按调研开发:\n{{输入}}", session: "fresh" }), node("p", "wf.post", { text: "总结: {{输入}}" })],
    edges: [edge("trigger", "then", "a"), edge("a", "then", "b"), edge("b", "then", "p")],
  });
  const started = await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id}/run`, { text: "加暗色主题" });
  assert.equal(started.status, 200);
  await tick();
  const first = t.fromFlow();
  assert.equal(first.length, 1, "群里一条 @A");
  assert.equal(eventText(first[0]!), "@调研 调研: 加暗色主题");
  assert.equal(first[0]!.source.name, "工作流 日报", "以工作流的身份");
  assert.deepEqual(first[0]!.mentions, [ctxMention(a)]);
  assert.equal(t.sent.length, 1, "转给了 A");
  assert.match(t.sent[0]!.text, /调研: 加暗色主题/);
  assert.equal(t.sent[0]!.projectId, "pa", "接着它在本群的对话");
  assert.equal((await t.runOf(id)).state, "running");
  await t.reply(1, "要改三处样式");
  const second = t.fromFlow();
  assert.equal(second.length, 2, "A 落定后 @B");
  assert.equal(eventText(second[1]!), "@开发 按调研开发:\n要改三处样式");
  assert.equal(t.sent[1]!.projectId, undefined, "新开对话: 只给账号");
  assert.equal(t.sent[1]!.accountId, "acc");
  await t.reply(2, "改好了, PR #9");
  const last = t.fromFlow();
  assert.equal(eventText(last[last.length - 1]!), "总结: 改好了, PR #9", "最后一条总结");
  const run = await t.runOf(id);
  assert.equal(run.state, "done");
  assert.deepEqual(run.steps.map((s) => [s.node, s.state]), [["a", "done"], ["b", "done"], ["p", "done"]]);
  assert.equal(run.steps[0]!.output, "要改三处样式");
  await t.ctx.bridgeEnd("gw", "m2");
  assert.equal(t.fromFlow().length, last.length, "同一回合再落定不会再推进");
});

test("判断: 需改回线到 A, 超过上限停下并在群里说明; 通过走通过", async () => {
  const t = setup();
  const a = await t.grant("开发", "pa");
  const graph = {
    nodes: [node("trigger", "wf.trigger"), node("a", "wf.agent", { agent: a, prompt: "{{输入}}" }), node("j", "wf.judge", { maxLoops: 1 }), node("ok", "wf.post", { text: "过了" })],
    edges: [edge("trigger", "then", "a"), edge("a", "then", "j"), edge("j", "pass", "ok"), edge("j", "changes", "a")],
  };
  const id = await t.make(graph);
  await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id}/run`, { text: "做" });
  await tick();
  await t.reply(1, "结论: 需改");
  assert.equal(t.fromFlow().length, 2, "需改回到 A 再 @ 一次");
  await t.reply(2, "还是需改");
  const run = await t.runOf(id);
  assert.equal(run.state, "failed");
  assert.match(run.note ?? "", /回线 1 次, 到上限/);
  assert.match(eventText(t.fromFlow().at(-1)!), /^运行停下: .*到上限停下$/, "群里说明为什么停");

  const id2 = await t.make(graph, "二号");
  await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id2}/run`, {});
  await tick();
  await t.reply(3, "不需改了, 通过");
  assert.equal(eventText(t.fromFlow().at(-1)!), "过了", "最后出现的是 通过");
  assert.equal((await t.runOf(id2)).state, "done");
});

test("关键词触发, 等我确认停住后继续, 停止后迟到的回合不再推进", async () => {
  const t = setup();
  const a = await t.grant("开发", "pa");
  const id = await t.make({
    nodes: [node("trigger", "wf.trigger", { mode: "keyword", keyword: "开工" }), node("c", "wf.confirm", { text: "看一眼" }), node("a", "wf.agent", { agent: a, prompt: "{{触发}}" })],
    edges: [edge("trigger", "then", "c"), edge("c", "then", "a")],
  });
  await t.say(PEER, "今天天气不错");
  assert.equal((await t.flows.runs(id, 5)).length, 0, "没说关键词不触发");
  await t.say(PEER, "开工: 修登录");
  const run = await t.runOf(id);
  assert.equal(run.state, "waiting", "停在等我确认");
  assert.equal(run.trigger.by, PEER);
  const card = t.fromFlow().at(-1)!;
  assert.match(eventText(card), /^等 u_in 确认: 看一眼。点这张卡上的 继续 或 停止/);
  const asked = flowConfirmOf(card.kind === "event" ? card.data.flow : null);
  assert.deepEqual(asked && [asked.run, asked.node, asked.confirm.state, asked.confirm.owner], [run.id, "c", "waiting", ISSUER], "群里是一张带按钮的确认卡, 记着运行与能点的人");
  await t.say(PEER, "开工 再来");
  assert.equal((await t.flows.runs(id, 5)).length, 1, "同一工作流同时只跑一次");
  assert.equal((await t.req(memberWho(PEER), "POST", `/api/v1/flow-runs/${run.id}/continue`)).status, 403, "只有创建者点继续");
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flow-runs/${run.id}/continue`)).status, 200);
  await tick();
  const cards = t.group().filter((e) => e.id === card.id);
  assert.equal(cards.length, 1, "卡同 id 重发, 群里只留一张");
  const done = flowConfirmOf(cards[0]!.kind === "event" ? cards[0]!.data.flow : null);
  assert.deepEqual(done && [done.confirm.state, done.confirm.by], ["continued", ISSUER], "点了继续, 卡换成已继续");
  assert.equal(eventText(t.fromFlow().at(-1)!), "@开发 开工: 修登录");
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flow-runs/${run.id}/stop`)).status, 200);
  assert.equal((await t.runOf(id)).state, "stopped");
  const n = t.fromFlow().length;
  await t.reply(1, "做完了");
  assert.equal(t.fromFlow().length, n, "停止后迟到的回合不推进");
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flow-runs/${run.id}/stop`)).status, 409, "落定的不能再停");
});

test("等我确认停住时点停止: 卡换成已停止; 切点可放宽谁能放行, 可改关键词怎么匹配", async () => {
  const t = setup();
  const graph = { nodes: [node("trigger", "wf.trigger", { mode: "keyword", keyword: "开工" }), node("c", "wf.confirm"), node("p", "wf.post", { text: "放行了" })], edges: [edge("trigger", "then", "c"), edge("c", "then", "p")] };
  const id = await t.make(graph);
  await t.say(PEER, "开工");
  const run = await t.runOf(id);
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flow-runs/${run.id}/stop`)).status, 200);
  const card = t.fromFlow().find((e) => e.kind === "event" && flowConfirmOf(e.data.flow));
  const c = flowConfirmOf(card?.kind === "event" ? card.data.flow : null);
  assert.equal(c?.confirm.state, "stopped");
  assert.match(eventText(card!), /^u_in 停止了这次运行/);
  // 插件切面: 群里谁都能放行; 正文以 "go" 开头也算触发
  const aspects: Record<string, unknown[]> = {
    "workflow.confirm.answer": [{ plugin: "x", run: async () => ({ allowed: true }) }],
    "workflow.trigger.match": [{ plugin: "x", run: async (x: { text: string }, next: () => Promise<{ hit: boolean }>) => (x.text.startsWith("go") ? { hit: true } : next()) }],
  };
  const base = (t.core as unknown as { l2a: { aspects: (p: string) => unknown[] } }).l2a.aspects;
  Object.assign(t.core, { l2a: { aspects: (p: string) => aspects[p] ?? base(p) } });
  await t.say(PEER, "go 修登录");
  const run2 = await t.runOf(id);
  assert.notEqual(run2.id, run.id, "切面改了匹配, 关键词以外也触发");
  assert.equal((await t.req(memberWho(PEER), "POST", `/api/v1/flow-runs/${run2.id}/continue`)).status, 200, "切面放宽后群成员也能点继续");
  await tick();
  assert.equal(eventText(t.fromFlow().at(-1)!), "放行了");
});

test("节点库种类经切点下发: core 除触发外每种一项, 插件可删减", async () => {
  const t = setup();
  const id = await t.make({ nodes: [node("trigger", "wf.trigger")], edges: [] });
  const kinds = (await t.req(memberWho(ISSUER), "GET", `/api/v1/flows/${id}`)).body.kinds as { type: string }[];
  assert.deepEqual(kinds.map((k) => k.type), ["wf.agent", "wf.judge", "wf.post", "wf.confirm"]);
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "workflow.node.kinds" ? [{ plugin: "x", run: async (x: { kinds: { type: string }[] }, next: (y: unknown) => Promise<unknown>) => next({ ...x, kinds: x.kinds.filter((k) => k.type !== "wf.judge") }) }] : []) } });
  const fewer = (await t.req(memberWho(ISSUER), "GET", `/api/v1/flows/${id}`)).body.kinds as { type: string }[];
  assert.deepEqual(fewer.map((k) => k.type), ["wf.agent", "wf.post", "wf.confirm"]);
});

test("起跑前检查: 没连节点, Agent 没选或不在本群都 409", async () => {
  const t = setup();
  const id = await t.make({ nodes: [node("trigger", "wf.trigger")], edges: [] });
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id}/run`, {})).status, 409);
  const id2 = await t.make({ nodes: [node("trigger", "wf.trigger"), node("a", "wf.agent", { agent: "" })], edges: [edge("trigger", "then", "a")] }, "二号");
  assert.match(String((await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id2}/run`, {})).body.error), /没选 Agent/);
  const id3 = await t.make({ nodes: [node("trigger", "wf.trigger"), node("a", "wf.agent", { agent: "ctx_nope" })], edges: [edge("trigger", "then", "a")] }, "三号");
  assert.equal((await t.req(memberWho(ISSUER), "POST", `/api/v1/flows/${id3}/run`, {})).status, 409);
  assert.equal((await t.flows.runs(id3, 5)).length, 0, "检查不过不记运行");
});
