import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { TURN_ASK_TEXT, TURN_CONV_TITLE, TURN_DETAIL_CHARS, TURN_DETAIL_LINES, cloudAskOf, normalizeMessage, parseMsgCard, toolPlan, toolStep, turnApply, turnCarry, turnRunView, turnStepLines, turnVerbOf, type MsgCard, type MsgCardPart, type MsgCardStep, type TurnHead, type TurnStep } from "@hx-aioa/protocol";
import { postTurn } from "../src/ctx/send";
import { G, setup } from "./topic-core";

// 回合过程 (设计 v5 turn 第 6 节 PR1-2): 步骤按 id 增改, 计划与等批准, 工具名动词表, 显示模型 turnRunView, 网关归一多留的字段;
// 两端样例 protocol/fixtures/msg-card/run.json 由这里生成并核对 (UPDATE_FIXTURES=1 重写)
const FX = new URL("../../protocol/fixtures/msg-card/run.json", import.meta.url);
const T0 = 1_798_000_000_000;
const HEAD: TurnHead = { title: "核一下 BotArk 的事件接口, 出一张回合卡字段缺口表", who: "ctx:ctx_run_hark", at: T0, src: 3301 };
const md = (text: string): MsgCardPart => ({ type: "markdown", text });
const st = (id: string, name: string, status: MsgCardStep["status"], summary?: string, more: Partial<MsgCardStep> = {}): MsgCardStep => ({ id, name, status, ...(summary ? { summary } : {}), ...more });
const steps = (...s: MsgCardStep[]): TurnStep => ({ op: "steps", steps: s });
// 接着一张卡往下走时时间从它最近一次变动接着算
const lastAt = (c: MsgCard | null): number => (c ? Math.max(c.face?.upd ?? 0, c.face?.liveAt ?? 0, c.face?.at ?? 0) : T0);
const run = (list: TurnStep[], from: MsgCard | null = null): MsgCard => list.reduce<MsgCard | null>((c, s, i) => turnApply(c, s, HEAD, lastAt(from) + (i + 1) * 15_000), from)!;
const PLAN = (now: number, added = false): TurnStep => ({
  op: "plan",
  plan: {
    src: "todo",
    items: [
      { text: "读 BotArk 事件接口文档", state: now > 0 ? "done" : "now" },
      { text: "对照协议 MsgCard 字段", state: now > 1 ? "done" : now === 1 ? "now" : "todo" },
      ...(added ? [{ text: "顺便对一下 Mmai", state: now > 2 ? ("done" as const) : now === 2 ? ("now" as const) : ("todo" as const), added: true }] : []),
      { text: "写缺口表 xlsx", state: now > 3 ? "done" : now === 3 ? "now" : "todo" },
    ],
  },
});
const BASE: TurnStep[] = [
  { op: "append", parts: [md("收到, 先看 BotArk 的事件接口, 再对协议字段。")] },
  PLAN(0),
  steps(st("d1", "web_search", "done", "BotArk message_delta tools", { detail: ["botark · deploy/API.md", "botark · issue #212 webhook 只给工具个数"] })),
  steps(st("d2", "WebFetch", "done", "botark/deploy/API.md", { detail: ["GET /api/v1/events SSE: snapshot, message_delta, activity, approvals"] })),
  PLAN(1),
  steps(st("d3", "Read", "done", "protocol/src/v1/chat-ext.ts"), st("d4", "Read", "done", "protocol/src/v1/cloud-agent-msg.ts"), st("d5", "Read", "done", "server/src/cloud-agent/render.ts")),
  steps(st("d6", "Bash", "running", "rg -n toolCalls src/main/hark")),
];

function scenarios(): { name: string; card: MsgCard }[] {
  const queued = run([{ op: "live", text: "排队中 第 1" }]);
  const going = run(BASE);
  const asking = run([...BASE, steps(st("d6", "Bash", "done", "rg -n toolCalls src/main/hark", { detail: ["harkClient.ts:741 toolCalls?: Array<{ dispatchId, name, status, detail, steps }>"] })), { op: "ask", ask: { id: "ask-1", title: "连接 GitHub (只读)", who: "恒心", why: "要读 botark 私有仓库的源码" } }]);
  const insert = run([{ op: "ask", ask: null }, { op: "insert", seq: 3310, by: "林", uid: "u_lin", text: "顺便把 Mmai 也对一下", at: T0 + 150_000 }, PLAN(2, true), steps(st("d7", "web_fetch", "running", "Mmai 网关文档"))], asking);
  const done = run([steps(st("d7", "web_fetch", "done", "Mmai 网关文档")), PLAN(3, true), steps(st("d8", "python3", "done", "python3 gap_table.py", { detail: ["写出 回合卡字段对照.xlsx (14 行)"] })), PLAN(4, true), { op: "append", parts: [md("缺口表做好了: BotArk 的 REST 消息只给工具个数, 没有 dispatchId 与 detail; asks 只在 SSE 快照里。详见附件。"), { type: "media", media: [{ kind: "file", name: "回合卡字段对照.xlsx", id: "x1", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 18_432 }] }] }, { op: "settle", state: "done", cause: "idle2m" }], insert);
  const error = run([{ op: "settle", state: "error", note: "网关断开, 后面的内容没取到" }], going);
  const split = run([steps(st("d9", "edit_file", "running", "docs/design/turn.md"))], run([{ op: "append", parts: [md("接上一条, 继续写设计稿。")] }], turnCarry({ ...going, srcs: ["m1", "m2"] })));
  const dispatch = run([{ op: "append", parts: [md("拆成两个子任务并行做。")] }, steps(st("c1", "dispatch_agent", "done", "收集 #6976 的回合卡截图", { kind: "agent", detail: ["截了 3 张: 工作中, 已完成, 出错"] }), st("c1a", "screenshot", "done", "issue #6976", { parent: "c1" }), st("c2", "dispatch_agent", "running", "核 Mmai 的回调字段", { kind: "agent" }))]);
  const legacy = run([{ op: "append", parts: [{ type: "steps", steps: [{ name: "generate_image", status: "done", summary: "1 张对比图" }, { name: "mcp__weird_tool", status: "error", summary: "超时" }] }, md("老卡: 步骤没有 id 与种类, 照工具名认。")] }, { op: "settle", state: "done" }]);
  return [{ name: "queued", card: queued }, { name: "going", card: going }, { name: "ask", card: asking }, { name: "insert", card: insert }, { name: "done", card: done }, { name: "error", card: error }, { name: "split", card: split }, { name: "dispatch", card: dispatch }, { name: "legacy", card: legacy }];
}

test("样例 run.json: 各状态的卡与显示模型和生成的一致, 卡经 parseMsgCard 原样", () => {
  const now = scenarios().map((s) => ({ ...s, view: turnRunView(s.card) }));
  if (process.env.UPDATE_FIXTURES) writeFileSync(FX, `${JSON.stringify(now, null, 2)}\n`);
  const fx = JSON.parse(readFileSync(FX, "utf8")) as typeof now;
  assert.deepEqual(fx, JSON.parse(JSON.stringify(now)));
  for (const s of fx) assert.deepEqual(parseMsgCard(s.card), s.card, s.name);
});

test("显示模型: 排队 / 工作中露最近 4 行 / 等批准只给一句加看对话 / 补充进摘要 / 完成收起 / 出错全露", () => {
  const v = Object.fromEntries(scenarios().map((s) => [s.name, turnRunView(s.card)]));
  assert.equal(v.queued!.phase, "queued");
  assert.equal(v.queued!.status, "排队中");
  assert.equal(v.going!.phase, "going");
  assert.deepEqual(v.going!.lines.map((l) => `${l.verb} ${l.obj}`), ["搜索了 BotArk message_delta tools", "打开了 botark/deploy/API.md", "读取了 3 个文件", "运行了 rg -n toolCalls src/main/hark"]);
  assert.equal(v.going!.live, "正在执行 rg -n toolCalls src/main/hark");
  assert.equal(v.going!.plan!.label, "1/3 项完成");
  assert.deepEqual(v.ask!.ask, { title: "连接 GitHub (只读)", who: "恒心", why: "要读 botark 私有仓库的源码", text: TURN_ASK_TEXT, action: TURN_CONV_TITLE });
  assert.equal(v.ask!.status, "等你批准");
  assert.equal(v.ask!.tone, "warning");
  assert.equal(v.insert!.ask, null);
  assert.equal(v.insert!.hidden, 1);
  assert.equal(v.insert!.plan!.items[2]!.added, true);
  assert.equal(v.done!.collapsed, true);
  assert.equal(v.done!.status, "已停下 · 安静 2 分钟", "落定带原因 (#2422), 与卡头 turnStateText 同一句");
  assert.equal(v.legacy!.status, "已停下", "没有原因的老卡只写已停下");
  assert.equal(v.done!.summary, "已处理 8 步 · 4/4 项 · 用时 4 分 45 秒 · 含 林 的补充");
  assert.equal(v.error!.phase, "error");
  assert.equal(v.error!.hidden, 0);
  assert.equal(v.error!.lines.at(-1)!.tail, "失败");
  assert.equal(v.error!.plan!.items.find((x) => x.state === "err")!.text, "对照协议 MsgCard 字段");
  assert.equal(v.split!.live, "正在修改 docs/design/turn.md");
  assert.equal(v.dispatch!.plan!.src, "dispatch");
  assert.equal(v.dispatch!.plan!.label, "1/2 项完成");
  assert.ok(v.dispatch!.lines[1]!.sub, "子任务里的子步骤标 sub");
  assert.deepEqual(v.legacy!.lines.map((l) => `${l.verb} ${l.obj}${l.tail ? ` ${l.tail}` : ""}`), ["生成了 1 张对比图", "调用了 mcp__weird_tool 失败"]);
});

test("turnApply: steps 按 id 原地改 (保留 at, 记 upd 与 end), 没见过的接在后面; append 带 id 的不重复; 同值 plan / ask 不记 upd", () => {
  const a = run([steps(st("s1", "Bash", "running", "pnpm test"))]);
  const b = turnApply(a, steps(st("s1", "Bash", "done", "pnpm test"), st("s2", "Read", "done", "a.ts")), HEAD, T0 + 99_000);
  const list = b.parts.flatMap((p) => (p.type === "steps" ? p.steps : []));
  assert.deepEqual(list.map((s) => [s.id, s.status]), [["s1", "done"], ["s2", "done"]]);
  assert.equal(list[0]!.at, T0 + 15_000);
  assert.equal(list[0]!.upd, T0 + 99_000);
  assert.equal(list[0]!.end, T0 + 99_000);
  const c = turnApply(b, { op: "append", parts: [{ type: "steps", steps: [st("s1", "Bash", "done", "pnpm test"), st("s3", "Grep", "done", "toolCalls")] }] }, HEAD, T0 + 120_000);
  assert.deepEqual(c.parts.flatMap((p) => (p.type === "steps" ? p.steps.map((s) => s.id) : [])), ["s1", "s2", "s3"]);
  const p1 = turnApply(c, PLAN(1), HEAD, T0 + 130_000);
  const p2 = turnApply(p1, PLAN(1), HEAD, T0 + 140_000);
  assert.equal(p2.face!.upd, T0 + 130_000, "同一份计划不算改动");
  const cleared = turnApply(turnApply(p2, { op: "ask", ask: { title: "连 GitHub" } }, HEAD, T0 + 150_000), { op: "plan", plan: null }, HEAD, T0 + 160_000);
  assert.equal(cleared.plan, undefined);
  assert.equal(cleared.ask!.title, "连 GitHub");
  assert.equal(turnApply(cleared, { op: "settle", state: "done" }, HEAD, T0 + 170_000).ask, undefined, "落定清掉等批准");
});

test("turnApply 落定: running 的步骤收成 done / error, 出错时计划里正在做的那项打叉", () => {
  const going = run(BASE);
  const done = turnApply(going, { op: "settle", state: "done" }, HEAD, T0 + 500_000);
  assert.ok(done.parts.every((p) => p.type !== "steps" || p.steps.every((s) => s.status === "done")));
  const err = turnApply(going, { op: "settle", state: "error" }, HEAD, T0 + 500_000);
  const last = err.parts.flatMap((p) => (p.type === "steps" ? p.steps : [])).at(-1)!;
  assert.deepEqual([last.status, last.end], ["error", T0 + 500_000]);
  assert.deepEqual(err.plan!.items.map((x) => x.state), ["done", "err", "todo"]);
});

test("parseMsgCard: 过程字段校验, 认不出的种类丢掉, 细节限 8 行 × 160 字, 没有 title 的 ask 丢掉", () => {
  const long = "长".repeat(300);
  const c = parseMsgCard({ state: "going", parts: [{ type: "steps", steps: [{ name: "x", status: "running", id: "a", kind: "nope", detail: Array(12).fill(long), parent: "p", end: -1 }] }], plan: { items: [{ text: "一", state: "bad" }, { nope: 1 }], src: "zzz" }, ask: { who: "恒心" } });
  assert.ok(typeof c !== "string");
  const s = (c.parts[0] as { steps: MsgCardStep[] }).steps[0]!;
  assert.deepEqual([s.id, s.kind, s.parent, s.end, s.detail!.length, s.detail![0]!.length], ["a", undefined, "p", undefined, TURN_DETAIL_LINES, TURN_DETAIL_CHARS]);
  assert.deepEqual(c.plan, { items: [{ text: "一", state: "todo" }], src: "todo" });
  assert.equal(c.ask, undefined);
});

test("动词表: 常见工具名认对种类, 驼峰与前缀规整, 子任务一律 agent, 连着的读文件并成一行", () => {
  const kinds = ["Read", "read_file", "WebSearch", "Grep", "web_fetch", "browse", "Bash", "python3", "Edit", "apply_patch", "generate_image", "Task", "TodoWrite", "update_plan", "request_user_input", "mcp__weird_tool"].map((n) => turnVerbOf(n).kind);
  assert.deepEqual(kinds, ["read", "read", "search", "search", "browse", "browse", "run", "run", "edit", "edit", "image", "agent", "plan", "plan", "ask", "other"]);
  assert.equal(turnVerbOf("browse", true).kind, "agent");
  const lines = turnStepLines([st("a", "Read", "done", "a.ts"), st("b", "Read", "done", "b.ts"), st("c", "Read", "running", "c.ts")]);
  assert.deepEqual(lines.map((l) => [l.obj, l.n, l.detail]), [["2 个文件", 2, ["a.ts", "b.ts"]], ["c.ts", 1, []]]);
  assert.equal(lines[0]!.id, undefined);
});

test("网关归一: 工具多留 id / detail / 子任务 / 所属 / 待办输入, 映射成步骤与计划; asks 与等输入给出等批准", () => {
  const m = normalizeMessage({
    id: "m1", role: "assistant", text: "做事中", createdAt: 1, jobStatus: "waiting_for_input",
    toolCalls: [
      { dispatchId: "d-1", name: "TodoWrite", status: "completed", input: JSON.stringify({ todos: [{ content: "读文档", status: "completed" }, { content: "写表", status: "in_progress" }, { content: "发群", status: "pending" }] }) },
      { dispatchId: "d-2", name: "dispatch", status: "running", isChildAgent: true, handle: "截图子任务", steps: [{ text: "打开 #6976" }, "截了 3 张"] },
      { dispatchId: "d-3", name: "browse", status: "done", url: "https://example.com/a", parentDispatchId: "d-2", detail: "第一行\n第二行" },
    ],
  });
  const tools = m.blocks.filter((b) => b.type === "tool");
  assert.deepEqual(tools.map((b) => b.type === "tool" && [b.id, b.child ?? false, b.parent ?? ""]), [["d-1", false, ""], ["d-2", true, ""], ["d-3", false, "d-2"]]);
  const sub = tools[1]!;
  assert.ok(sub.type === "tool");
  assert.deepEqual(toolStep(sub), { name: "dispatch", status: "running", summary: "截图子任务", id: "d-2", kind: "agent", detail: ["打开 #6976", "截了 3 张"] });
  const browse = tools[2]!;
  assert.ok(browse.type === "tool" && browse.url === "https://example.com/a" && browse.detail!.length === 2);
  assert.deepEqual(toolPlan([m]), { src: "todo", items: [{ text: "读文档", state: "done" }, { text: "写表", state: "now" }, { text: "发群", state: "todo" }] });
  assert.deepEqual(cloudAskOf(m), { title: "等待输入" });
  const asked = normalizeMessage({ id: "m2", text: "x", asks: [{ id: "a1", prompt: "连接 GitHub", domain: "github.com", status: "pending" }, { id: "a0", prompt: "旧的", status: "approved" }] });
  assert.deepEqual(asked.asks, [{ id: "a1", title: "连接 GitHub", domain: "github.com" }]);
  assert.deepEqual(cloudAskOf(asked), { title: "连接 GitHub", id: "a1", why: "github.com" });
  assert.deepEqual(normalizeMessage({ id: "m3", text: "老消息", toolCalls: [{ name: "x", status: "done", summary: "s" }] }).blocks[1], { type: "tool", name: "x", status: "done", summary: "s" }, "老消息不多出字段");
});

test("postTurn: 过程更新只改最后一张进行中的卡; 没有卡或已落定时不开张", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  const grant = t.ctx.store.grant(g.id)!;
  const head = { title: "回合", who: "助手" };
  assert.equal(await postTurn(t.core, grant, G, "turn-r", steps(st("a", "Bash", "running", "ls")), head), false, "没有卡不开张");
  assert.equal(await postTurn(t.core, grant, G, "turn-r", { op: "append", parts: [md("开始")] }, head), true);
  assert.equal(await postTurn(t.core, grant, G, "turn-r", steps(st("a", "Bash", "running", "ls")), head), true);
  assert.equal(await postTurn(t.core, grant, G, "turn-r", { op: "ask", ask: { title: "连 GitHub", who: "恒心" } }, head), true);
  assert.equal(await postTurn(t.core, grant, G, "turn-r", { op: "settle", state: "done" }, head), true);
  const card = t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 50).find((e) => !!e.data.card)!.data.card as MsgCard;
  assert.deepEqual(card.parts.flatMap((p) => (p.type === "steps" ? p.steps.map((s) => [s.id, s.status]) : [])), [["a", "done"]]);
  assert.equal(card.ask, undefined);
  assert.equal(await postTurn(t.core, grant, G, "turn-r", { op: "plan", plan: { src: "todo", items: [{ text: "x", state: "todo" }] } }, head), false, "落定后不改");
});
