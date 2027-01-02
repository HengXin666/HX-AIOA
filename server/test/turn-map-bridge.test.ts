import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { CLOUD_ASK_WAITING, turnRunView, type CloudMessage, type MsgCard, type MsgCardStep } from "@hx-aioa/protocol";
import { normalizeMessage } from "../src/cloud-agent/render";
import { RUN_PUSH_GAP_MS, runDelta, turnRunNow, turnSteps } from "../src/cloud-agent/turn-run-map";
import { at, cardOf, setup } from "./bridge-turn-rig";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// 服务端产出回合过程 (#2444 续, 设计 v5 turn 第 6 节第 3 项): 盯梢把网关工具调用映射成带 id 的步骤 (原地改), 待办工具输入成计划, 等输入成等批准, 落定收尾;
// 过程随这一轮的动态一起改卡, 进行中零行写。网关原始消息与每次唤醒后的卡见样例 protocol/fixtures/msg-card/run-bridge.json (UPDATE_FIXTURES=1 重写)
const FX = new URL("../../protocol/fixtures/msg-card/run-bridge.json", import.meta.url);
const T0 = 1_798_000_000_000;
type Raw = Record<string, unknown>;
const tool = (dispatchId: string, name: string, status: string, more: Raw = {}): Raw => ({ dispatchId, name, status, ...more });
const TODO = (id: string, s: [string, string, string]): Raw => tool(id, "TodoWrite", "completed", { input: { todos: [{ content: "读 BotArk 事件接口", status: s[0] }, { content: "对照协议字段", status: s[1] }, { content: "写缺口表", status: s[2] }] } });
const USER: Raw = { id: "m1", role: "user", text: "转发", createdAt: 1 };
const R1: Raw = { id: "r1", role: "assistant", text: "收到, 先看事件接口。", createdAt: 2, toolCalls: [TODO("t1", ["in_progress", "pending", "pending"])] };
// 每次唤醒时网关会话里这一回合的样子 (r2 是一条长回复, 十几个工具都在它里面)
const WAKES: { name: string; msgs: Raw[] }[] = [
  { name: "running", msgs: [USER, R1, { id: "r2", role: "assistant", text: "", createdAt: 3, jobStatus: "running", toolCalls: [tool("d1", "WebFetch", "completed", { url: "https://botark.test/API.md", detail: "GET /api/v1/events SSE" }), tool("d2", "Bash", "running", { command: "rg -n toolCalls src" }), { name: "legacy_tool", status: "running" }] }] },
  { name: "ask", msgs: [USER, R1, { id: "r2", role: "assistant", text: "", createdAt: 3, jobStatus: "waiting_for_input", toolCalls: [tool("d1", "WebFetch", "completed", { url: "https://botark.test/API.md" }), tool("d2", "Bash", "completed", { command: "rg -n toolCalls src" }), TODO("t2", ["completed", "in_progress", "pending"])] }] },
  { name: "resumed", msgs: [USER, R1, { id: "r2", role: "assistant", text: "", createdAt: 3, jobStatus: "running", toolCalls: [tool("d1", "WebFetch", "completed", { url: "https://botark.test/API.md" }), tool("d2", "Bash", "completed", { command: "rg -n toolCalls src" }), TODO("t2", ["completed", "completed", "in_progress"]), tool("d3", "Write", "running", { summary: "gap.xlsx" })] }] },
  { name: "replied", msgs: [USER, R1, { id: "r2", role: "assistant", text: "缺口表写好了。", createdAt: 3, toolCalls: [tool("d1", "WebFetch", "completed", { url: "https://botark.test/API.md" }), tool("d2", "Bash", "completed", { command: "rg -n toolCalls src" }), tool("d3", "Write", "completed", { summary: "gap.xlsx" }), { name: "legacy_tool", status: "completed" }, TODO("t2", ["completed", "completed", "completed"])] }, { id: "u2", role: "user", text: "下一句", createdAt: 4 }] },
];
const page = (msgs: Raw[]): CloudMessage[] => msgs.map((m) => normalizeMessage(m));
const ids = (c: MsgCard): string[] => c.parts.flatMap((p) => (p.type === "steps" ? p.steps.map((s) => s.id ?? s.name) : []));
const stepOf = (c: MsgCard, id: string): MsgCardStep | undefined => c.parts.flatMap((p) => (p.type === "steps" ? p.steps : [])).find((s) => s.id === id);

test("turnRunNow: 本回合带 id 的工具成步骤 (没 id 的不推), 最后一次待办输入成计划, 等输入成等批准; 认不出转发时从游标起", () => {
  const r = turnRunNow(page(WAKES[0]!.msgs), "hark_m1", "r1");
  assert.deepEqual(r.steps.map((s) => [s.id, s.status, s.kind]), [["t1", "done", "plan"], ["d1", "done", "browse"], ["d2", "running", "run"]]);
  assert.deepEqual(stepOf({ state: "going", parts: [{ type: "steps", steps: r.steps }] }, "d1")?.detail, ["GET /api/v1/events SSE"]);
  assert.deepEqual(r.plan, { src: "todo", items: [{ text: "读 BotArk 事件接口", state: "now" }, { text: "对照协议字段", state: "todo" }, { text: "写缺口表", state: "todo" }] });
  assert.equal(r.ask, null);
  assert.deepEqual(turnRunNow(page(WAKES[1]!.msgs), "m1", "r1").ask, { title: CLOUD_ASK_WAITING });
  const asks = page([USER, { id: "r9", role: "assistant", text: "", createdAt: 5, jobStatus: "waiting_for_input", asks: [{ id: "a1", prompt: "连接 GitHub (只读)", domain: "github.com", status: "pending" }] }]);
  assert.deepEqual(turnRunNow(asks, "nope", "m1").ask, { title: "连接 GitHub (只读)", id: "a1", why: "github.com" });
  assert.deepEqual(turnRunNow(page([USER, { id: "r5", role: "assistant", text: "好", createdAt: 2 }]), "m1", "r5"), { steps: [], plan: null, ask: null });
});

test("runDelta: 没变或 2 秒内不推 (不记, 下一轮再推, 落定那轮不等); 计划没了不清; 等批准没了且推过才清", () => {
  const r = turnRunNow(page(WAKES[0]!.msgs), "m1", "r1");
  const first = runDelta(undefined, r, T0)!;
  assert.deepEqual(Object.keys(first.run), ["steps", "plan"]);
  assert.equal(runDelta(first.mark, r, T0 + 60_000), null, "没变");
  const ask = turnRunNow(page(WAKES[1]!.msgs), "m1", "r1");
  assert.equal(runDelta(first.mark, ask, T0 + RUN_PUSH_GAP_MS - 1), null, "2 秒内");
  assert.ok(runDelta(first.mark, ask, T0 + 1, true), "接着就落定的那轮不等");
  const asked = runDelta(first.mark, ask, T0 + RUN_PUSH_GAP_MS)!;
  assert.deepEqual(asked.run.ask, { title: CLOUD_ASK_WAITING, at: T0 + RUN_PUSH_GAP_MS });
  const gone = runDelta(asked.mark, { steps: ask.steps, plan: null, ask: null }, T0 + 10_000)!;
  assert.deepEqual(gone.run, { steps: ask.steps, ask: null }, "计划不带 (不清), 等批准清掉");
  assert.equal("ask" in runDelta(gone.mark, { ...ask, ask: null, steps: [] }, T0 + 20_000)!.run, false, "卡上没有等批准时不再发清");
});

test("盯梢一回合: 每次唤醒随动态推步骤 / 计划 / 等批准 (一轮一次改卡, 进行中零行写), 写完的回复按 id 原地合并不重复, 落定收尾; 样例 run-bridge.json", async () => {
  const msgs: CloudMessage[] = [];
  const t = setup(memSql(), msgs);
  const hark = await t.grant();
  await t.say(hark, "@Hark 核一下 BotArk 的事件接口");
  msgs.push(...page([USER, R1]));
  await at(T0, () => t.hook());
  const doing: unknown[] = [];
  const real = t.ctx.bridgeDoing.bind(t.ctx);
  t.ctx.bridgeDoing = (...a: Parameters<typeof real>) => (doing.push(a[3] ?? null), real(...a));
  const w = meterWrites(t.sql);
  const snaps: { name: string; card: MsgCard; view: ReturnType<typeof turnRunView> }[] = [];
  for (const [i, x] of WAKES.entries()) {
    msgs.splice(0, msgs.length, ...page(x.msgs));
    const now = T0 + (i + 1) * 61_000;
    if (x.name === "replied") assert.deepEqual(w.by, {}, "落定前进行中零行写 (按表)");
    await at(now, () => t.fire(now));
    const card = cardOf(t.cards(hark)[0]);
    snaps.push({ name: x.name, card, view: turnRunView(card) });
  }
  const [running, ask, resumed, replied] = snaps.map((s) => s.card);
  assert.deepEqual(ids(running!), ["t1", "d1", "d2"], "首段的待办工具已带 id, 进行中的 d1 d2 接上; 没 id 的不推");
  assert.equal(stepOf(running!, "d2")?.status, "running");
  assert.equal(running!.plan?.items[0]?.state, "now");
  assert.equal(running!.face?.live, "正在执行 Bash");
  assert.equal(ask!.ask?.title, CLOUD_ASK_WAITING);
  assert.equal(stepOf(ask!, "d2")?.status, "done", "同 id 原地改");
  assert.ok(stepOf(ask!, "d2")?.end, "收尾时刻");
  assert.equal(ask!.plan?.items[1]?.state, "now");
  assert.equal(resumed!.ask, undefined, "不再等输入就清掉");
  assert.deepEqual(ids(resumed!), ["t1", "d1", "d2", "t2", "d3"]);
  assert.equal(replied!.state, "done");
  assert.deepEqual(ids(replied!), ["t1", "d1", "d2", "t2", "d3", "legacy_tool"], "写完的回复整段接上: 带 id 的原地合并, 没 id 的接在后面");
  assert.ok(replied!.parts.every((p) => p.type !== "steps" || p.steps.every((s) => s.status !== "running")));
  assert.deepEqual(replied!.plan?.items.map((x) => x.state), ["done", "done", "done"]);
  assert.ok(w.total() > 0, "落定落库");
  assert.equal(doing.filter((x) => x !== null).length, 4, "三轮进行中各一次 (过程随动态一起推), 落定前一次带上最后的计划");
  // 令牌 id 每次随机: 样例里换成固定名, 按它算的色条去掉
  const fx = JSON.parse(JSON.stringify({ wakes: WAKES, cards: snaps }, (k, v: unknown) => (k === "series" ? undefined : v)).replaceAll(hark, "ctx_run_hark"));
  if (process.env.UPDATE_FIXTURES) writeFileSync(FX, `${JSON.stringify(fx, null, 2)}\n`);
  assert.deepEqual(JSON.parse(readFileSync(FX, "utf8")), fx);
});

test("切点 agent.turn.steps: 插件能就着 core 的结果改映射 (这里把计划去掉, 等批准写上谁能批); 没有切面时就是 turnRunNow", async () => {
  const list = page(WAKES[1]!.msgs);
  const x = { uid: "u_in", gateway: "gw", mid: "m1", cur: "r1", list };
  assert.deepEqual(await turnSteps({} as never, x), turnRunNow(list, "m1", "r1"));
  const aspect = { id: "test.no-plan", run: async (y: typeof x, next: (v: typeof x) => Promise<ReturnType<typeof turnRunNow>>) => {
    const r = await next(y);
    return { ...r, plan: null, ask: r.ask && { ...r.ask, who: "恒心" } };
  } };
  const core = { l2a: { aspects: (p: string) => (p === "agent.turn.steps" ? [aspect] : []) } } as never;
  const r = await turnSteps(core, x);
  assert.equal(r.plan, null);
  assert.deepEqual(r.ask, { title: CLOUD_ASK_WAITING, who: "恒心" });
  assert.equal(r.steps.length, 4);
});
